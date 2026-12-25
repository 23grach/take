import type { Frame, Page } from 'playwright-core';
import type { Box } from './events.ts';
import { watchOf } from './page-watch.ts';
import { openedFrames } from './targets.ts';

const SEEK_MS = 3000;
const ANSWER_MS = 500;
export const SPARE_SECONDS = 0.5;

export interface Played {
  id: string;
  at: number;
  from: number;
  to: number;
  rate: number;
  volume: number;
  src?: string;
}

interface PageMedia {
  __takeMedia?: (ms: number) => Promise<{ shown: Box[]; played: Played[] }>;
  __takeMediaStopWaiting?: () => number;
}

export function watchMedia(spare: number): void {
  type Held = HTMLMediaElement & {
    __take?: {
      id: string;
      time: number;
      rate: number;
      set?: number;
      since?: { page: number; media?: number };
      sent?: string;
      ended?: boolean;
      seeked?: () => void;
      waited?: boolean;
      rates?: number;
      missed?: number;
    };
  };
  const w = globalThis as unknown as PageMedia & { __takeMediaPlays: () => void };
  if (w.__takeMedia) return;
  const media = new Set<Held>();
  const token = Math.random().toString(36).slice(2, 8);
  const now = (el: Held) => {
    const s = el.__take;
    return s?.set !== undefined && Math.abs(el.currentTime - s.set) < 0.05 ? s.time : el.currentTime;
  };
  const loaded = ({ buffered, duration }: Held, t: number) => Array.from({ length: buffered.length }, (_, i) => buffered.start(i) <= t && Math.min(t + spare, duration) <= buffered.end(i)).some(Boolean);
  const setRate = (el: Held, rate: number) => {
    if (el.playbackRate === rate) return;
    el.__take!.rates = (el.__take!.rates ?? 0) + 1;
    el.playbackRate = rate;
  };
  const freeze = (el: Held) => {
    const s = el.__take!;
    if (el.playbackRate === 0) return;
    s.time = now(el);
    s.rate = el.playbackRate;
    setRate(el, 0);
    s.set = el.currentTime;
  };
  const started = (el: Held) => {
    if (!el.__take) {
      const s: NonNullable<Held['__take']> = (el.__take = { id: `${token}-${media.size}`, time: el.currentTime, rate: el.playbackRate || 1 });
      media.add(el);
      w.__takeMediaPlays();
      const moved = () => s.since && (s.since.media = undefined);
      el.addEventListener('seeking', moved);
      el.addEventListener('emptied', moved);
      el.addEventListener('seeked', () => s.seeked?.());
    }
    if (el.__take.ended) {
      el.__take.ended = false;
      el.__take.set = undefined;
    }
    el.__take.since ??= { page: Date.now(), media: now(el) };
    freeze(el);
  };
  const hidden = (e: Event) => {
    const el = e.target as Held;
    const s = el?.__take;
    if (!s) return;
    const mine =
      e.type === 'ratechange' ? !!s.rates && s.rates-- > 0
      : e.type === 'playing' ? s.waited && !(s.waited = false)
      : !!s.seeked;
    if (e.type === 'waiting' && s.seeked) s.waited = true;
    if (e.type === 'seeked') s.seeked?.();
    if (mine) e.stopImmediatePropagation();
  };
  for (const type of ['seeking', 'waiting', 'seeked', 'playing', 'ratechange']) addEventListener(type, hidden, true);
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (this: Held) {
    if (this.paused || this.__take?.ended) started(this);
    return play.call(this);
  };
  document.addEventListener('play', (e) => e.target instanceof HTMLMediaElement && started(e.target as Held), true);

  w.__takeMedia = (ms) => {
    const end = Date.now();
    const moving: Promise<unknown>[] = [];
    const shown: Box[] = [];
    const played: Played[] = [];
    for (const v of media) {
      const s = v.__take!;
      if (v.paused || v.ended || s.ended || v.readyState < 1) continue;
      freeze(v);
      const at = s.since ? Math.min(s.since.page, end) : end - ms;
      const from = s.since?.media ?? now(v);
      s.since = undefined;
      let to = from + ((end - at) / 1000) * s.rate;
      let t = to;
      const d = v.duration;
      if (Number.isFinite(d) && d > 0) {
        if (v.loop) t %= d;
        else to = t = Math.min(t, d);
      }
      if (s.missed && (s.missed > 1 || !loaded(v, t))) continue;
      s.time = t;
      const src = v.currentSrc || v.src;
      played.push({ id: s.id, at, from, to, rate: s.rate, volume: v.muted ? 0 : v.volume, ...(src !== s.sent ? { src } : {}) });
      s.sent = src;
      if (!v.loop && t >= d) {
        s.ended = true;
        setRate(v, s.rate);
        v.currentTime = d;
        continue;
      }
      if (!(v instanceof HTMLVideoElement)) continue;
      const r = v.getBoundingClientRect();
      const style = getComputedStyle(v);
      const onScreen = r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && style.visibility !== 'hidden' && Number(style.opacity) > 0;
      if (!onScreen) continue;
      shown.push({ x: r.x, y: r.y, width: r.width, height: r.height });
      if (Math.abs(v.currentTime - t) < 1e-4) continue;
      const f = v as HTMLVideoElement & { __takeShown?: number; __takeFrameLen?: number };
      const start = f.__takeShown;
      if (start !== undefined && f.__takeFrameLen && t >= start && t < start + f.__takeFrameLen - 1e-4) continue;
      v.requestVideoFrameCallback((_, meta) => {
        const gap = f.__takeShown === undefined ? 0 : meta.mediaTime - f.__takeShown;
        if (gap > 1e-3 && gap < 0.1) f.__takeFrameLen = Math.min(f.__takeFrameLen ?? Infinity, gap);
        f.__takeShown = meta.mediaTime;
      });
      moving.push(new Promise<void>((done) => (s.seeked = () => {
        s.seeked = undefined;
        done();
      })));
      v.currentTime = t;
      s.set = v.currentTime;
    }
    return Promise.all(moving).then(() => ({ shown, played }));
  };
  w.__takeMediaStopWaiting = () => {
    const late = [...media].filter((v) => v.__take!.seeked);
    for (const { __take: s } of late) {
      s!.missed = (s!.missed ?? 0) + 1;
      s!.seeked!();
    }
    return late.length;
  };
}

const NOTHING = { shown: [] as Box[], played: [] as Played[] };

async function within<T>(ms: number, asked: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((r) => (timer = setTimeout(r, ms, undefined)));
  return Promise.race([asked.catch(() => undefined), late]).finally(() => clearTimeout(timer));
}

async function stepIn(page: Page, frame: Frame, ms: number): Promise<typeof NOTHING> {
  const step = frame.evaluate((ms) => (globalThis as unknown as PageMedia).__takeMedia?.(ms), ms).then((r) => r ?? NOTHING, () => NOTHING);
  const inTime = await within(SEEK_MS, step);
  if (inTime) return inTime;
  const { notes } = watchOf(page);
  const stopped = await within(ANSWER_MS, frame.evaluate(() => (globalThis as unknown as PageMedia).__takeMediaStopWaiting?.()));
  const note = `a video on the page (${frame.url().slice(0, 100)}) had no next picture for ${SEEK_MS / 1000} s, as a live stream can, so Take went on without it: it stands still until more of it loads, look at that part of the picture`;
  if (stopped && !notes.includes(note)) notes.push(note);
  return (await within(ANSWER_MS, step)) ?? NOTHING;
}

export async function stepMedia(page: Page, ms: number): Promise<{ boxes: Box[]; played: Played[] }> {
  const main = page.mainFrame();
  const stepped = await Promise.all(openedFrames(page).map(async (frame) => {
    const { shown, played } = await stepIn(page, frame, ms);
    return { shown: frame === main ? shown : [], played };
  }));
  return {
    boxes: stepped.flatMap((s) => s.shown).map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) })),
    played: stepped.flatMap((s) => s.played),
  };
}
