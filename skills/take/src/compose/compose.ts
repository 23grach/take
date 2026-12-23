import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from 'playwright';
import { launchBrowser } from '../browser-binary.ts';
import { frameFile, type CaptureInfo } from '../drivers/web/capture.ts';
import type { EventLog, PageTop } from '../drivers/web/events.ts';
import { readCaptureFiles } from '../drivers/web/record.ts';
import { safariHost, safariNotSecure } from '../take/address.ts';
import { DEFAULTS, type Appearance } from '../take/format.ts';
import { barLook, stageHtml, themeFor, type Theme } from './stage.ts';
import { barColors } from './bar-colors.ts';
import { stageLayout } from './stage-layout.ts';
import type { PhoneTheme } from './phone.ts';
import { fingerAt } from './phone-finger.ts';
import { keyboardAt } from './phone-keyboard.ts';
import { blendStrips, stripAt } from './phone-edges.ts';
import { safariAt, safariHistoryAt, safariUnfolds } from './phone-safari.ts';
import { bandAt, everyFrame, nextInk, type Ink } from './phone-status-band.ts';
import { ease, KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import type { EdgeColor, EdgeSide } from '../drivers/web/page-edges.ts';
import { safariInnerHeight } from '../drivers/web/safari-bar.ts';
import { cursorArt } from './cursor-art.ts';
import { phoneStageHtml } from './phone-stage.ts';
import { addSound, readSound } from './sound.ts';
import { loadTheme } from './themes.ts';
import { encoder, pageAppearance } from './ffmpeg.ts';
import { addressAt, darknessAt, footageAt, historyAt, loopProgress, overlayAt, phoneCaretAt, stageCursors, totalFrames, urlAt } from './timeline.ts';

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

function repeats(capture: string, frames: string[]) {
  let read = 0;
  let last: Buffer | undefined;
  return (upTo: number) => {
    for (; read < frames.length && read <= upTo; read++) {
      const picture = fs.readFileSync(path.join(capture, frames[read]));
      if (last?.equals(picture)) frames[read] = frames[read - 1];
      else last = picture;
    }
  };
}

function heldUntilUsed<T>(work: Promise<T>): Promise<T> {
  work.catch(() => {});
  return work;
}

function awaitsKey(log: EventLog, f: number): boolean {
  const since = log.keyboard?.findLast(([at]) => at <= f);
  if (!since?.[1]) return false;
  const known = [...log.keyboard!.filter(([, up]) => !up).map(([at]) => at), ...log.events.filter((e) => e.type === 'key').map((e) => e.frame)];
  return !known.some((at) => at > f);
}

export function composeWorkers(frames: number, cpus = os.availableParallelism(), memory = os.totalmem()): number {
  return Math.max(1, Math.min(4, Math.floor(cpus / 2), Math.floor(memory / 3 / 2 ** 30), Math.ceil(frames / 120)));
}

export async function compose({ capture, out, theme: themeName = DEFAULTS.theme, appearance, address, range, follow, workers: asked }: ComposeOptions): Promise<ComposeResult> {
  const t0 = performance.now();
  const workers = asked ?? (follow ? Math.min(2, composeWorkers(Infinity)) : undefined);
  const launches = follow ? Array.from({ length: workers! }, () => launchBrowser({ args: ARGS })) : [];
  for (const launch of launches) launch.catch(() => {});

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
  const { theme: base, dir: ownDir } = loadTheme(themeName, log.resolution);
  let { recorded, ended } = source;
  const theme = themeFor(base, start);
  const stage = stageLayout(log, theme, themeName);
  const themeDir = stage.phone ? stage.phoneDir : ownDir;
  const shown = address ?? log.address;
  const art = cursorArt(theme, themeDir);
  const bare = stage.focus && { size: stage.size, shows: info.shows ?? { x: 0, y: 0, width: log.viewport[0], height: log.viewport[1] } };
  const html = stage.phone
    ? phoneStageHtml(theme, stage.phone, stage.glass, themeDir, stage.box, log.viewport, shown, stage.frame === 'safari')
    : log.appearances && base.dark
      ? stageHtml(base, shown, stage.box, art, themeDir, { dark: themeFor(base, 'dark') }, bare)
      : stageHtml(theme, shown, stage.box, art, themeDir, { start }, bare);
  const first = range?.[0] ?? 0;
  const lookAhead = stage.phone ? Math.max(stage.phone.finger.lead, KEYBOARD_SLIDE) : 0;
  const nameRepeats = repeats(capture, info.frames);
  const ready = async (f: number): Promise<boolean> => {
    while (!ended && (recorded <= f + lookAhead || awaitsKey(log, f + lookAhead))) ({ frames: recorded, ended } = await follow!.wait(Math.max(recorded, f + lookAhead) + 1));
    while (info.frames.length < recorded) info.frames.push(frameFile(info.frames.length));
    nameRepeats(f + lookAhead);
    return f <= (range ? range[1] : totalFrames(log, theme) - 1);
  };

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const part = `${out}.part`;
  const mixed = `${out}.sound.part`;
  const browsers: Browser[] = [];
  const ffmpeg = encoder(part, info.fps, stage.output);
  let frames = 0;
  try {
    const opening = follow ? launches : Array.from({ length: workers ?? composeWorkers(range ? range[1] - range[0] + 1 : totalFrames(log, theme)) }, () => launchBrowser({ args: ARGS }));
    const pages = await openStagePages(opening, browsers, { html, size: stage.size, scale: stage.scale, themeDir, capture });
    const queues: Promise<unknown>[] = pages.map(() => Promise.resolve());
    const onEvery = (fn: (page: Page) => Promise<unknown>) => pages.forEach((page, i) => (queues[i] = heldUntilUsed(queues[i].then(() => fn(page)))));
    const frame = { log, theme, info: info as CaptureInfo, shown };
    const stateAt = !stage.phone ? desktopStates(frame, base, start, art, onEvery, pages[0]) : stage.frame === 'safari' ? phoneStates(frame, stage.phone, appearance, pages[0]) : plainPhoneStates(frame, stage.phone, appearance);
    let turn = 0;
    const paint = (state: unknown): Promise<Buffer> => {
      const i = turn++ % pages.length;
      const jpeg = queues[i].then(async () => {
        await pages[i].evaluate((s) => (window as unknown as { render: (s: unknown) => Promise<void> }).render(s), state);
        return pages[i].screenshot({ type: 'jpeg', quality: 95 });
      });
      queues[i] = jpeg.catch(() => {});
      return jpeg;
    };
    let last: Promise<{ look: string; jpeg: Promise<Buffer> } | undefined> = Promise.resolve(undefined);
    const draw = (f: number): Promise<Buffer> => {
      const [before, now] = [last, heldUntilUsed(Promise.resolve(stateAt(f)))];
      const drawn = heldUntilUsed((async () => {
        const [painted, state] = [await before, await now];
        const look = JSON.stringify(state);
        return painted?.look === look ? painted : { look, jpeg: heldUntilUsed(paint(state)) };
      })());
      last = drawn;
      return heldUntilUsed(drawn.then(({ jpeg }) => jpeg));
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

interface Stills {
  log: EventLog;
  dir: string;
  pictures: string[];
  at: number[];
  themeName: string;
  appearance?: Appearance;
}

export interface PhoneView {
  width: number;
  height: number;
  left: number;
  top: number;
  k: number;
}

export async function phoneStills({ log, dir, pictures, at, themeName, appearance }: Stills): Promise<{ view: PhoneView; stills: { jpeg: Buffer; lift: number }[] }> {
  const start = appearance ?? pageAppearance(path.join(dir, pictures[0]));
  const theme = themeFor(loadTheme(themeName, log.resolution).theme, start);
  const stage = stageLayout(log, theme, themeName);
  if (!stage.phone) throw new Error('only a phone take has phone pictures');
  const { phone, box, size, scale, phoneDir: themeDir } = stage;
  const safari = stage.frame === 'safari';
  const html = phoneStageHtml(theme, phone, stage.glass, themeDir, box, log.viewport, log.address, safari);
  const browsers: Browser[] = [];
  try {
    const [page] = await openStagePages([launchBrowser({ args: ARGS })], browsers, { html, size, scale, themeDir, capture: dir });
    const source: FrameSource = { log, theme, info: { frames: pictures } as CaptureInfo, shown: log.address };
    const stateAt = safari ? phoneStates(source, phone, appearance, page) : plainPhoneStates(source, phone, appearance);
    const stills: { jpeg: Buffer; lift: number }[] = [];
    for (const f of at) {
      const state = await stateAt(f);
      await page.evaluate((s) => (window as unknown as { render: (s: unknown) => Promise<void> }).render(s), state);
      stills.push({ jpeg: await page.screenshot({ type: 'jpeg', quality: 90, clip: { x: box.left, y: box.top, width: box.width, height: box.height } }), lift: state.lift });
    }
    return { view: { width: box.width, height: box.height, left: box.contentLeft - box.left, top: box.contentTop - box.top, k: box.k }, stills };
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
  }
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
  const { info, log } = readCaptureFiles(capture);
  return { log, info, recorded: 0, ended: true };
}

async function openStagePages(launches: Promise<Browser>[], browsers: Browser[], { html, size: [W, H], scale, themeDir, capture }: { html: string; size: [number, number]; scale: number; themeDir: string; capture: string }): Promise<Page[]> {
  const started = await Promise.allSettled(
    launches.map(async (launch) => {
      const browser = await launch;
      browsers.push(browser);
      const page = await browser.newPage({ viewport: { width: Math.ceil(W), height: Math.ceil(H) }, deviceScaleFactor: scale });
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

function desktopStates({ log, theme, info, shown }: FrameSource, base: Theme, start: Appearance, art: ReturnType<typeof cursorArt>, onEvery: (fn: (page: Page) => Promise<unknown>) => void, measure: Page) {
  const { cursors: arts, keyOf } = stageCursors(log, art);
  const staged = new Set(Object.keys(art));
  const scenes: Appearance[] = !theme.window || log.focus ? [] : log.appearances && base.dark ? ['light', 'dark'] : [start];
  const colorOf = barColors(log, info, measure);
  return async (f: number) => {
    const { shapes, ...overlay } = overlayAt(log, theme, f);
    const cursors = new Map<string, number>();
    for (const [shape, share] of shapes) {
      const key = keyOf(shape);
      if (key) cursors.set(key, (cursors.get(key) ?? 0) + share);
    }
    for (const key of cursors.keys())
      if (!staged.has(key)) {
        staged.add(key);
        const { src, hotspot } = arts[key];
        onEvery((page) => page.evaluate((c) => (window as unknown as { addCursor: (c: unknown) => Promise<void> }).addCursor(c), { key, src, hotspot }));
      }
    const page = scenes.length ? await colorOf(f, loopProgress(log, theme, f)) : null;
    return {
      footage: footageAt(info, log, theme, f),
      overlay: { ...overlay, cursors: [...cursors] },
      bars: scenes.map((seen) => barLook(base, seen, page)),
      address: addressAt(log, theme, shown, f),
      history: historyAt(log, theme, f),
      dark: darknessAt(log, theme, start, f),
      at: [...cursors.keys()].some((key) => 'spin' in arts[key]) ? f : 0,
    };
  };
}

function phoneStates({ log, theme, info, shown }: FrameSource, look: PhoneTheme, appearance: Appearance | undefined, measure: Page) {
  let tops: PageTop[] = [];
  let colors: string[] = [];
  const bandOf = (g: number) => {
    if (tops.length < log.frames) [tops, colors] = [everyFrame(log.tops!, log.frames), everyFrame(log.edges!, log.frames).map((edges) => edges.page)];
    const { pieces } = bandAt(tops, colors, g);
    return { pieces: pieces.map((p) => ('frame' in p ? { top: p.top, height: p.height, row: p.row, src: info.frames[p.frame] } : p)) };
  };
  const strips: Record<EdgeSide, [number, string | null][]> = { top: [], bottom: [] };
  const seen = async (side: EdgeSide, frame: number, edge: EdgeColor) => {
    if (edge === null || typeof edge === 'string') return edge;
    const last = strips[side].at(-1);
    const before = log.edges!.findLast(([at]) => at < frame)?.[1][side];
    if (last && JSON.stringify(before) === JSON.stringify(edge)) return last[1];
    const y = side === 'top' ? SAMPLED_FROM_EDGE : safariInnerHeight(safariAt(log, frame, 0)) - SAMPLED_FROM_EDGE;
    const color = await measure.evaluate(([src, y]) => (window as unknown as { edgeColor: (src: string, y: number) => Promise<string | null> }).edgeColor(src, y), [info.frames[frame], y] as const);
    return color ?? edge.sampled;
  };
  let read = 0;
  const stripsUpTo = async (g: number) => {
    for (; read < log.edges!.length && log.edges![read][0] <= g; read++) {
      const [frame, edges] = log.edges![read];
      for (const side of ['top', 'bottom'] as const) {
        const color = await seen(side, frame, edges[side]);
        if (!strips[side].length || strips[side].at(-1)![1] !== color) strips[side].push([frame, color]);
      }
    }
  };
  const inks: Ink[] = [];
  let measured = Promise.resolve();
  const inkUpTo = (g: number) => (measured = measured.then(async () => {
    while (inks.length <= g) {
      const n = inks.length;
      await stripsUpTo(n);
      const luma = await measure.evaluate(([band, cap]) => (window as unknown as { luma: (band: unknown, cap: unknown) => Promise<number> }).luma(band, cap), [bandOf(n), stripAt(strips.top, n)] as const);
      inks.push(nextInk(inks.at(-1), luma, look.ink));
    }
  }));
  return async (f: number) => {
    const g = Math.min(f, log.frames - 1);
    await inkUpTo(g);
    const loop = loopProgress(log, theme, f);
    const keyboard = keyboardAt(log, look.keyboard, f, loop);
    const footage = footageAt(info, log, theme, f);
    const url = urlAt(log, theme, f), address = safariHost(addressAt(log, theme, shown, f)) || safariHost(new URL(url).hostname);
    return {
      footage: { ...footage, band: bandOf(g), fade: footage.fade && { ...footage.fade, band: bandOf(0) } },
      caret: phoneCaretAt(log, theme, look, appearance ?? 'light', f),
      finger: fingerAt(log, look.finger, f),
      dark: ease(inks[g].amount + (inks[0].amount - inks[g].amount) * loop),
      tone: appearance === 'dark' ? 1 : 0,
      lift: keyboard.lift,
      bar: safariAt(log, f, loop),
      unfolds: safariUnfolds(log, g),
      back: safariHistoryAt(log, f, loop),
      cap: blendStrips(stripAt(strips.top, g), stripAt(strips.top, 0), loop),
      chin: blendStrips(stripAt(strips.bottom, g), stripAt(strips.bottom, 0), loop),
      keyboard,
      address,
      insecure: safariNotSecure(address, url),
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
      caret: phoneCaretAt(log, theme, look, appearance ?? 'light', f),
      finger: fingerAt(log, look.finger, f),
      dark: 0,
      tone: appearance === 'dark' ? 1 : 0,
      lift: keyboard.lift,
      bar: 0,
      cap: null,
      chin: null,
      keyboard,
      address: '',
    };
  };
}

const SAMPLED_FROM_EDGE = 5;

const ARGS = ['--force-color-profile=srgb', '--hide-scrollbars'];

export const previousOf = (video: string) => video.replace(/(\.mp4)?$/i, '.previous.mp4');

function replaceKeepingPrevious(fresh: string, video: string) {
  if (fs.existsSync(video)) fs.renameSync(video, previousOf(video));
  fs.renameSync(fresh, video);
}
