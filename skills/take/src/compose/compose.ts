import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from '../browser-binary.ts';
import { frameFile, type CaptureInfo } from '../drivers/web/capture.ts';
import type { EventLog, PageTop } from '../drivers/web/events.ts';
import { DEFAULTS, phonePage, type Appearance } from '../take/format.ts';
import { stageHtml, themeFor, type Theme } from './stage.ts';
import { stageLayout } from './stage-layout.ts';
import type { PhoneTheme } from './phone.ts';
import { fingerAt } from './phone-finger.ts';
import { keyboardAt } from './phone-keyboard.ts';
import { chinAt, safariAt } from './phone-safari.ts';
import { bandAt, nextInk, pageTops, type Ink } from './phone-status-band.ts';
import { ease, KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import { cursorArt } from './cursor-art.ts';
import { phoneStageHtml } from './phone-stage.ts';
import { addSound, readSound } from './sound.ts';
import { loadTheme } from './themes.ts';
import { encoder, pageAppearance } from './ffmpeg.ts';
import { addressAt, caretOnFrame, darknessAt, footageAt, loopProgress, overlayAt, stageCursors, totalFrames } from './timeline.ts';

interface ComposeOptions {
  capture: string;
  out: string;
  theme?: string;
  appearance?: Appearance;
  address?: string;
  range?: [number, number];
  follow?: Follow;
  workers?: number;
}

interface Progress {
  log: EventLog;
  frames: number;
  ended: boolean;
}

interface Follow {
  wait(frames: number): Promise<Progress>;
}

export function following() {
  let now: Progress | null = null;
  let error: unknown;
  let waiting: { frames: number; resolve: (p: Progress) => void; reject: (e: unknown) => void }[] = [];
  const settle = () => {
    waiting = waiting.filter((w) => {
      if (error !== undefined) return w.reject(error), false;
      if (now && (now.ended || now.frames >= w.frames)) return w.resolve(now), false;
      return true;
    });
  };
  const follow: Follow = {
    wait: (frames) => new Promise((resolve, reject) => {
      waiting.push({ frames, resolve, reject });
      settle();
    }),
  };
  return {
    follow,
    frame(log: EventLog, frames: number) {
      now = { log, frames, ended: false };
      settle();
    },
    end(log: EventLog) {
      now = { log, frames: log.frames, ended: true };
      settle();
    },
    fail(e: unknown) {
      error = e ?? new Error('the recording failed');
      settle();
    },
  };
}

export interface ComposeResult {
  file: string;
  size: [number, number];
  frames: number;
  seconds: number;
  renderSeconds: number;
}

const HOST = 'http://take.local/';

export function composeWorkers(frames: number, cpus = os.availableParallelism(), memory = os.totalmem()): number {
  return Math.max(1, Math.min(4, Math.floor(cpus / 2), Math.floor(memory / 3 / 2 ** 30), Math.ceil(frames / 120)));
}

export async function compose({ capture, out, theme: themeName = DEFAULTS.theme, appearance, address, range, follow, workers: asked }: ComposeOptions): Promise<ComposeResult> {
  const { theme: base, dir: ownDir } = loadTheme(themeName);
  const t0 = performance.now();
  const workers = asked ?? (follow ? Math.min(2, composeWorkers(Infinity)) : undefined);
  const launches = follow ? Array.from({ length: workers! }, () => launchBrowser({ args: ARGS })) : [];

  let source: Source;
  let start: Appearance;
  try {
    source = await readCapture(capture, follow);
    start = appearance ?? pageAppearance(path.join(capture, source.info.frames[0] ?? frameFile(0)));
  } catch (e) {
    await Promise.allSettled(launches.map((b) => b.then((b) => b.close())));
    throw e;
  }
  const { log, info } = source;
  let { recorded, ended } = source;
  const theme = themeFor(base, start);
  const stage = stageLayout(log, theme, themeName);
  if (stage.phone && log.viewport[1] !== phonePage(stage.safari)[1])
    throw new Error(`${capture} was recorded for ${stage.safari ? 'the plain phone look' : "the phone look with Safari's bars"}; record it again with the "${themeName}" theme`);
  const themeDir = stage.phone ? stage.phoneDir : ownDir;
  const shown = address ?? log.address;
  const art = cursorArt(theme, themeDir);
  const bare = stage.focus && { size: stage.focus.light.size, shows: info.shows ?? { x: 0, y: 0, width: log.viewport[0], height: log.viewport[1] } };
  const html = stage.phone
    ? phoneStageHtml(theme, stage.phone, themeDir, stage.box, log.viewport, shown, stage.safari)
    : log.appearances && base.dark
      ? stageHtml(base, shown, stage.box, art, themeDir, themeFor(base, 'dark'), bare)
      : stageHtml(theme, shown, stage.box, art, themeDir, undefined, bare);
  const first = range?.[0] ?? 0;
  const lookAhead = stage.phone ? Math.max(stage.phone.finger.lead, KEYBOARD_SLIDE) : 0;
  const ready = async (f: number): Promise<boolean> => {
    while (!ended && recorded <= f + lookAhead) ({ frames: recorded, ended } = await follow!.wait(f + lookAhead + 1));
    while (info.frames.length < recorded) info.frames.push(frameFile(info.frames.length));
    return f <= (range ? range[1] : totalFrames(log, theme) - 1);
  };

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const part = `${out}.part`;
  const mixed = `${out}.sound.part`;
  const browsers: Browser[] = [];
  const ffmpeg = encoder(part, info.fps);
  let frames = 0;
  try {
    const opening = follow ? launches : Array.from({ length: workers ?? composeWorkers(range ? range[1] - range[0] + 1 : totalFrames(log, theme)) }, () => launchBrowser({ args: ARGS }));
    const pages = await openStagePages(opening, browsers, { html, size: stage.size, scale: stage.scale, themeDir, capture });
    const queues: Promise<unknown>[] = pages.map(() => Promise.resolve());
    const onEvery = (fn: (page: Page) => Promise<unknown>) => pages.forEach((page, i) => (queues[i] = queues[i].then(() => fn(page))));
    const frame = { log, theme, info: info as CaptureInfo, shown };
    const stateAt = !stage.phone ? desktopStates(frame, start, art, onEvery) : stage.safari ? phoneStates(frame, stage.phone, appearance, pages[0]) : plainPhoneStates(frame, stage.phone, appearance);
    const draw = (f: number): Promise<Buffer> => {
      const state = stateAt(f);
      const i = (f - first) % pages.length;
      const jpeg = queues[i].then(async () => {
        await pages[i].evaluate((s) => (window as unknown as { render: (s: unknown) => Promise<void> }).render(s), await state);
        return pages[i].screenshot({ type: 'jpeg', quality: 95 });
      });
      queues[i] = jpeg.catch(() => {});
      return jpeg;
    };
    const ahead: Promise<Buffer>[] = [];
    const send = async (): Promise<boolean> => {
      const jpeg = await ahead.shift()!;
      if (ffmpeg.failed()) return false;
      if (!ffmpeg.stdin.write(jpeg)) await Promise.race([new Promise((r) => ffmpeg.stdin.once('drain', r)), ffmpeg.done]);
      frames++;
      return true;
    };
    let going = true;
    for (let f = first; going && (await ready(f)); f++) {
      ahead.push(draw(f));
      if (ahead.length >= 2 * pages.length) going = await send();
    }
    while (going && ahead.length) going = await send();
    ffmpeg.stdin.end();
    await ffmpeg.done;
    const sound = readSound(capture);
    const seconds = frames / info.fps;
    const loopFrom = log.loop === 'crossfade-to-start' && log.frames - first < frames ? (log.frames - first) / info.fps : undefined;
    if (sound && (await addSound(part, mixed, sound, capture, { seconds, offset: first / info.fps, fadeFrom: loopFrom }))) {
      replaceKeepingPrevious(mixed, out);
      fs.rmSync(part);
    } else replaceKeepingPrevious(part, out);
  } catch (e) {
    ffmpeg.stdin.destroy();
    ffmpeg.kill('SIGKILL');
    fs.rmSync(part, { force: true });
    fs.rmSync(mixed, { force: true });
    throw e;
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
    await Promise.allSettled(launches.map((b) => b.then((b) => b.close())));
  }
  return { file: out, size: stage.output, frames, seconds: frames / info.fps, renderSeconds: +((performance.now() - t0) / 1000).toFixed(2) };
}

interface Source {
  log: EventLog;
  info: Pick<CaptureInfo, 'fps' | 'frames' | 'shows'>;
  recorded: number;
  ended: boolean;
}

async function readCapture(capture: string, follow?: Follow): Promise<Source> {
  if (follow) {
    const { log, frames, ended } = await follow.wait(1);
    return { log, recorded: frames, ended, info: { fps: log.fps, frames: [], ...(log.focus ? { shows: log.focus } : {}) } };
  }
  const info = JSON.parse(fs.readFileSync(path.join(capture, 'capture.json'), 'utf8'));
  const log: EventLog = JSON.parse(fs.readFileSync(path.join(capture, 'events.json'), 'utf8'));
  log.device ??= 'desktop';
  if (recordedByOlderTake(log)) throw new Error(`${capture} was recorded by an older version of Take. Record it again: take record <take.json>`);
  return { log, info, recorded: 0, ended: true };
}

const recordedByOlderTake = (log: EventLog) =>
  !log.cursors || !log.carets || log.address === undefined || !log.loop || (log.device === 'phone' && log.viewport[1] === phonePage()[1] && (!log.tops || !log.folds));

async function openStagePages(launches: Promise<Browser>[], browsers: Browser[], { html, size: [W, H], scale, themeDir, capture }: { html: string; size: [number, number]; scale: number; themeDir: string; capture: string }): Promise<Page[]> {
  const started = await Promise.allSettled(
    launches.map(async (launch) => {
      const browser = await launch;
      browsers.push(browser);
      const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: scale });
      await page.route(`${HOST}**`, (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
        const [root, rel] = url.pathname.startsWith('/theme/') ? [themeDir, url.pathname.slice(7)] : [capture, url.pathname.slice(1)];
        const file = path.join(root, decodeURIComponent(rel));
        if (!file.startsWith(root) || !fs.existsSync(file)) return route.fulfill({ status: 404 });
        return route.fulfill({ path: file });
      });
      await page.goto(HOST);
      await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.querySelectorAll('img.cursor')].map((i) => (i as HTMLImageElement).decode())]));
      await page.evaluate(() => (window as unknown as { setup: () => void }).setup());
      return page;
    }),
  );
  const failed = started.find((r) => r.status === 'rejected');
  if (failed) throw failed.reason;
  return started.map((r) => (r as PromiseFulfilledResult<Page>).value);
}

interface FrameSource {
  log: EventLog;
  theme: Theme;
  info: CaptureInfo;
  shown: string;
}

function desktopStates({ log, theme, info, shown }: FrameSource, start: Appearance, art: ReturnType<typeof cursorArt>, onEvery: (fn: (page: Page) => Promise<unknown>) => void) {
  const { cursors, keyOf } = stageCursors(log, art);
  const staged = new Set(Object.keys(art));
  return (f: number) => {
    const overlay = overlayAt(log, theme, f);
    const [cursor, from] = [keyOf(overlay.shape), keyOf(overlay.from)];
    for (const key of [from, cursor])
      if (key && !staged.has(key)) {
        staged.add(key);
        const { src, hotspot } = cursors[key];
        onEvery((page) => page.evaluate((c) => (window as unknown as { addCursor: (c: unknown) => Promise<void> }).addCursor(c), { key, src, hotspot }));
      }
    return { footage: footageAt(info, log, theme, f), overlay: { ...overlay, cursor, from }, address: addressAt(log, theme, shown, f), dark: darknessAt(log, theme, start, f) };
  };
}

function phoneStates({ log, theme, info, shown }: FrameSource, look: PhoneTheme, appearance: Appearance | undefined, measure: Page) {
  let tops: PageTop[] = [];
  const bandOf = (g: number) => {
    if (tops.length < log.frames) tops = pageTops(log.tops!, log.frames);
    const { pieces } = bandAt(tops, g);
    return { pieces: pieces.map((p) => ('frame' in p ? { top: p.top, height: p.height, row: p.row, src: info.frames[p.frame] } : p)) };
  };
  const inks: Ink[] = [];
  let measured = Promise.resolve();
  const inkUpTo = (g: number) => (measured = measured.then(async () => {
    while (inks.length <= g) {
      const luma = await measure.evaluate((band) => (window as unknown as { luma: (band: unknown) => Promise<number> }).luma(band), bandOf(inks.length));
      inks.push(nextInk(inks.at(-1), luma, look.ink));
    }
  }));
  return async (f: number) => {
    const g = Math.min(f, log.frames - 1);
    await inkUpTo(g);
    const loop = loopProgress(log, theme, f);
    const keyboard = keyboardAt(log, look.keyboard, f, loop);
    const footage = footageAt(info, log, theme, f);
    return {
      footage: { ...footage, band: bandOf(g), fade: footage.fade && { ...footage.fade, band: bandOf(0) } },
      caret: caretOnFrame(log, theme, f),
      finger: fingerAt(log, look.finger, f),
      dark: ease(inks[g].amount + (inks[0].amount - inks[g].amount) * loop),
      tone: appearance === 'dark' ? 1 : 0,
      lift: keyboard.lift,
      bar: safariAt(log, f, loop),
      chin: chinAt(log, f),
      keyboard,
      address: addressAt(log, theme, shown, f),
    };
  };
}

function plainPhoneStates({ log, theme, info }: FrameSource, look: PhoneTheme, appearance: Appearance | undefined) {
  const noBand = { pieces: [] };
  return (f: number) => {
    const keyboard = keyboardAt(log, look.keyboard, f, loopProgress(log, theme, f));
    const footage = footageAt(info, log, theme, f);
    return {
      footage: { ...footage, band: noBand, fade: footage.fade && { ...footage.fade, band: noBand } },
      caret: caretOnFrame(log, theme, f),
      finger: fingerAt(log, look.finger, f),
      dark: 0,
      tone: appearance === 'dark' ? 1 : 0,
      lift: keyboard.lift,
      bar: 0,
      chin: null,
      keyboard,
      address: '',
    };
  };
}

const ARGS = ['--force-color-profile=srgb', '--hide-scrollbars'];

const previousOf = (video: string) => video.replace(/(\.mp4)?$/i, '.previous.mp4');

function replaceKeepingPrevious(fresh: string, video: string) {
  if (fs.existsSync(video)) fs.renameSync(video, previousOf(video));
  fs.renameSync(fresh, video);
}
