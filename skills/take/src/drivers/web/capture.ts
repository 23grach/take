import fs from 'node:fs';
import path from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import type { Clock } from './clock.ts';
import { realtimeClock } from './clock.ts';
import { downloadsDone, giveUpDownloads } from './browser.ts';
import { freezeEmbeddedFrames, inEveryOrigin } from './embedded-frames.ts';
import { stepMedia, watchMedia, type Played } from './media.ts';
import { acrossReload } from './new-document.ts';
import { reportTimerErrors } from './page-errors.ts';
import { stopIfGaveUp } from './page-watch.ts';
import type { Box, CAPTURE_FORMAT } from './events.ts';
import { clipToViewport } from './focus.ts';
import { stepPictures, watchPictures } from './pictures.ts';
import { withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';
import { hasSafariWindow, photograph, UPRIGHT } from './safari-window.ts';
import { smoothScrollsWithTime, type GlidingWindow } from './smooth-scroll.ts';
import type { SoundCatcher } from './sound.ts';
import { streamsWithTime } from './streams.ts';
import type { Appearance } from '../../take/format.ts';

export type Mode = 'studio' | 'live';

export interface CaptureInfo {
  version: typeof CAPTURE_FORMAT;
  mode: Mode;
  fps: number;
  size: [number, number];
  frames: string[];
  renderSeconds: number;
  images: number;
  visibleWindow?: true;
  theme?: string;
  appearance?: Appearance;
  shows?: Box;
}

export interface Recorder {
  clock: Clock;
  warmup(ms: number): Promise<void>;
  finish(): Promise<Omit<CaptureInfo, 'version' | 'size' | 'renderSeconds'>>;
  resize(viewport: [number, number]): Promise<void>;
  crop?(region: Box, width: number): Promise<void>;
  videos?: [number, Box[]][];
  saved?(f: number): Promise<void>;
}

const QUALITY = 92;
export const frameFile = (i: number) => `frames/f${String(i).padStart(5, '0')}.jpg`;

export function quickTimerYield(): boolean {
  type Embedder = { setTimeout: (task: () => void, ms?: number) => () => void };
  const clock = (globalThis as { __pwClock?: { controller?: { _embedder?: Embedder; __takeQuick?: true } } }).__pwClock?.controller;
  if (!clock?._embedder?.setTimeout) return false;
  if (clock.__takeQuick) return true;
  const embedder = clock._embedder;
  const original = embedder.setTimeout.bind(embedder);
  const queue: (() => void)[] = [];
  const channel = new MessageChannel();
  channel.port1.onmessage = () => queue.shift()?.();
  embedder.setTimeout = (task, ms) => {
    if (ms) return original(task, ms);
    let cancelled = false;
    queue.push(() => cancelled || task());
    channel.port2.postMessage(0);
    return () => void (cancelled = true);
  };
  clock.__takeQuick = true;
  return true;
}

export function dateMovesAsPicturesLoad(): boolean {
  const w = globalThis as { __pwClock?: { controller?: { now(): number; _now?: { time: number }; __takeLoads?: true } } };
  const clock = w.__pwClock?.controller;
  if (!clock?._now) return false;
  if (clock.__takeLoads) return true;
  clock.__takeLoads = true;
  for (const type of ['load', 'error', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough'])
    document.addEventListener(type, () => {
      if (clock.now()) clock._now!.time++;
    }, true);
  return true;
}

const pageState = new WeakMap<Page, { media: boolean; unthrottled: boolean; viewTransition: boolean }>();

export class NeedsFrameLimit extends Error {
  constructor(why: string) {
    super(`${why}, which the fast studio browser can't draw; recording again at the screen's usual pace`);
  }
}

function watchViewTransitions(): void {
  const w = globalThis as unknown as { __takeViewTransition?: () => void; __takeWatchesTransitions?: true };
  if (w.__takeWatchesTransitions || typeof Document === 'undefined') return;
  w.__takeWatchesTransitions = true;
  const proto = Document.prototype;
  const start = proto.startViewTransition as typeof proto.startViewTransition | undefined;
  if (start)
    proto.startViewTransition = function (this: Document, ...a: Parameters<typeof start>) {
      w.__takeViewTransition?.();
      return start.apply(this, a);
    };
  for (const type of ['pageswap', 'pagereveal']) addEventListener(type, (e) => (e as Event & { viewTransition?: unknown }).viewTransition && w.__takeViewTransition?.());
}

const LONGEST_PAUSE_MS = 1000;
const STALL_MS = 15_000;

export async function picture<T>(page: Page, shot: Promise<T>): Promise<T> {
  shot.catch(() => {});
  checkDrawing(page);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((r) => (timer = setTimeout(() => r('late'), STALL_MS)));
  const got = await Promise.race([shot, late]).finally(() => clearTimeout(timer));
  if (got !== 'late') return got as T;
  if (pageState.get(page)?.unthrottled) throw new NeedsFrameLimit(`the page stopped drawing (no picture for ${STALL_MS / 1000} s)`);
  throw new Error(`the page stopped drawing: no picture came back for ${STALL_MS / 1000} s`);
}

function checkDrawing(page: Page): void {
  const state = pageState.get(page);
  if (state?.unthrottled && state.viewTransition) throw new NeedsFrameLimit('the page started a view transition');
}

function idleWithTime(): void {
  const w = globalThis as unknown as { __takeIdle?: true } & Window;
  if (w.__takeIdle) return;
  w.__takeIdle = true;
  w.requestIdleCallback = (cb, opts) =>
    w.setTimeout(() => {
      let left = 50;
      cb({ didTimeout: false, timeRemaining: () => Math.max(0, left--) });
    }, Math.min(16, opts?.timeout ?? 16));
  w.cancelIdleCallback = (id) => w.clearTimeout(id);
}

const FAKE_FRAME_GRID_MS = 16;

export async function alignFrameGrid(page: Page): Promise<void> {
  const now = await acrossReload(page, () => page.evaluate(() => performance.now()));
  const lead = (FAKE_FRAME_GRID_MS - (now % FAKE_FRAME_GRID_MS)) % FAKE_FRAME_GRID_MS;
  if (lead) await runClock(page, lead);
}

export const runClock = (page: Page, ms: number) => acrossReload(page, () => page.clock.runFor(ms)).finally(() => stopIfGaveUp(page));

function advance(ms: number, startNew: boolean, roots: (Document | ShadowRoot)[]): void {
  const onTime = (a: Animation) => !!a.timeline && !('axis' in a.timeline);
  for (const a of roots.flatMap((root) => root.getAnimations())) {
    const seen = a as Animation & { __take?: boolean };
    if (seen.__take && onTime(a)) a.currentTime = Number(a.currentTime ?? 0) + ms;
    if (!startNew || seen.__take) continue;
    seen.__take = true;
    if (onTime(a) && a.currentTime !== null && Number(a.currentTime) < 0) a.currentTime = 0;
  }
  if (!ms) return;
  for (const root of roots) for (const glide of ((root as Document).defaultView as GlidingWindow | null | undefined)?.__takeGlides?.values() ?? []) glide(ms);
  for (const svg of roots.flatMap((root) => [...root.querySelectorAll('svg')])) {
    if (svg.ownerSVGElement || svg.animationsPaused() || !svg.querySelector('animate, animateTransform, animateMotion, set')) continue;
    svg.setCurrentTime(svg.getCurrentTime() + ms / 1000);
  }
}

const advanceAll = withHelpers(([ms, startNew]: [number, boolean]) => advance(ms, startNew, rootsIn(document)), advance, rootsIn);

export const stepAnimations = (page: Page, ms: number, startNew: boolean) =>
  acrossReload(page, () => inEveryOrigin(page, (frame) => frame.evaluate(advanceAll, [ms, startNew] as [number, boolean])));

const frozen = new WeakMap<Page, CDPSession>();

export const pageSession = async (page: Page) => frozen.get(page) ?? (await page.context().newCDPSession(page));

export async function freezePage(page: Page, unthrottled = false): Promise<CDPSession> {
  const now = Math.floor(Date.now() / 1000) * 1000;
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.context().addInitScript(quickTimerYield);
  await page.context().addInitScript(reportTimerErrors);
  const seen = { media: false, unthrottled, viewTransition: false };
  pageState.set(page, seen);
  await page.context().exposeBinding('__takeMediaPlays', () => void (seen.media = true));
  await page.context().addInitScript(watchMedia);
  if (unthrottled) {
    await page.context().exposeBinding('__takeViewTransition', () => void (seen.viewTransition = true));
    await page.context().addInitScript(watchViewTransitions);
  }
  await page.evaluate(quickTimerYield);
  await page.context().addInitScript(dateMovesAsPicturesLoad);
  for (const keepsTime of [idleWithTime, smoothScrollsWithTime]) {
    await page.context().addInitScript(keepsTime);
    await page.evaluate(keepsTime);
  }
  await page.context().addInitScript(streamsWithTime, LONGEST_PAUSE_MS);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 0 });
  frozen.set(page, cdp);
  freezeEmbeddedFrames(page, cdp);
  await watchPictures(page, cdp);
  return cdp;
}

const stepPlaying = (page: Page, ms: number) => (pageState.get(page)?.media ? stepMedia(page, ms) : { boxes: [], played: [] as Played[] });

export async function studio(
  page: Page,
  dir: string,
  cdp: CDPSession,
  viewport: [number, number],
  scale: number,
  { mobile = false, fps = 60, sound }: { mobile?: boolean; fps?: number; sound?: SoundCatcher } = {},
): Promise<Recorder> {
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  const safari = hasSafariWindow(page);
  let [width, height] = viewport;
  const draw = (deviceScaleFactor: number) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile, ...(mobile ? { screenOrientation: UPRIGHT } : {}) });
  if (!safari) await draw(scale);
  let frame = 0;
  let clip: (Box & { scale: number }) | undefined;
  const shoot = async (): Promise<Buffer> => {
    if (safari) return photograph(page, { type: 'jpeg', quality: QUALITY });
    const scrolled = clip && (await cdp.send('Page.getLayoutMetrics')).cssVisualViewport;
    const onPage = clip && scrolled && { ...clip, x: clip.x + scrolled.pageX, y: clip.y + scrolled.pageY };
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: QUALITY, ...(onPage ? { clip: onPage } : {}) });
    return Buffer.from(data, 'base64');
  };
  const dt = 1000 / fps;
  const videos: [number, Box[]][] = [];
  const writes: Promise<void>[] = [];
  let writeError: Error | undefined;
  const clock: Clock = {
    fps,
    get frame() {
      return frame;
    },
    async tick() {
      if (writeError) throw writeError;
      await stepAnimations(page, dt, false);
      const ms = Math.round((frame + 1) * dt) - Math.round(frame * dt);
      await runClock(page, ms);
      const [{ boxes, played }, pictures] = await Promise.all([stepPlaying(page, ms), stepPictures(page, dt)]);
      const areas = [...boxes, ...pictures];
      await sound?.moved(played, true, ms);
      if (JSON.stringify(videos.at(-1)?.[1] ?? []) !== JSON.stringify(areas)) videos.push([frame, areas]);
      const until = Date.now() + 3000;
      while (!(await downloadsDone(page))) {
        if (Date.now() >= until) {
          await giveUpDownloads(page);
          break;
        }
        await new Promise((r) => setTimeout(r, 15));
      }
      const jpeg = await acrossReload(page, () => picture(page, shoot()));
      await stepAnimations(page, 0, true);
      writes[frame] = fs.promises.writeFile(path.join(dir, frameFile(frame)), jpeg).catch((e: Error) => void (writeError ??= e));
      frame++;
    },
  };
  return {
    clock,
    async warmup(ms: number) {
      for (let t = 0; t < ms; t += dt) {
        await stepAnimations(page, dt, true);
        await runClock(page, Math.round(dt));
        checkDrawing(page);
        const [{ played }] = await Promise.all([stepPlaying(page, Math.round(dt)), stepPictures(page, dt)]);
        await sound?.moved(played, false, Math.round(dt));
      }
    },
    async finish() {
      await Promise.all(writes);
      if (writeError) throw writeError;
      const shows = clip && { x: clip.x, y: clip.y, width: clip.width, height: clip.height };
      return { mode: 'studio', fps, frames: Array.from({ length: frame }, (_, i) => frameFile(i)), images: frame, ...(shows ? { shows } : {}) };
    },
    async resize(viewport) {
      [width, height] = viewport;
      await page.setViewportSize({ width, height });
      await draw(scale);
    },
    async crop(region, size) {
      await draw(size / region.width);
      clip = { ...clipToViewport(region, [width, height]), scale: 1 };
    },
    saved: (f) => writes[f],
    videos,
  };
}

export async function live(page: Page, dir: string, viewport: [number, number], scale: number, fps = 60): Promise<Recorder> {
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  const shots: { file: string; at: number }[] = [];
  const writes: Promise<void>[] = [];
  const save = (data: Buffer, at: number) => {
    const file = frameFile(shots.length);
    shots.push({ file, at });
    writes.push(fs.promises.writeFile(path.join(dir, file), data));
  };
  const start = async ([width, height]: [number, number]) => {
    shots.length = 0;
    save(await photograph(page, { type: 'jpeg', quality: QUALITY }), 0);
    await page.screencast.start({
      size: { width: Math.round(width * scale), height: Math.round(height * scale) },
      quality: QUALITY,
      onFrame: ({ data, timestamp }) => save(data, timestamp),
    });
  };
  await start(viewport);
  const clock = realtimeClock(fps);
  return {
    clock,
    warmup: (ms) => page.waitForTimeout(ms),
    async resize([width, height]) {
      await page.screencast.stop();
      await Promise.all(writes);
      await page.setViewportSize({ width, height });
      await start([width, height]);
    },
    async finish() {
      await page.screencast.stop();
      await Promise.all(writes);
      const startedAt = clock.startedAt ?? Date.now();
      const frames: string[] = [];
      let s = 0;
      for (let f = 0; f < clock.frame; f++) {
        const end = startedAt + ((f + 1) * 1000) / fps;
        while (s + 1 < shots.length && shots[s + 1].at <= end) s++;
        frames.push(shots[s].file);
      }
      return { mode: 'live', fps, frames, images: new Set(frames).size };
    },
  };
}
