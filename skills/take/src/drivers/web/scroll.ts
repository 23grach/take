import type { Edges, Point } from './geometry.ts';
import { PACING, ease, frames, scrollMs, swipeProgress } from './pacing.ts';
import { shown, tick, wait, type PerformState } from './perform-state.ts';
import { contact, moveTo } from './pointer.ts';
import { onGlass } from './safari-window.ts';
import { glideToSnap, pauseSnapping, placeToScroll, positionOf, push, scrollerAt, SNAP_FRAMES, takes, type Place, type Scroller } from './scroller.ts';

export function onScreen(s: PerformState): Edges {
  const [lo, hi] = shown(s);
  return [0, lo, s.viewport[0], hi];
}

export async function scroll(s: PerformState, by: Point, { room = 0, place }: { room?: number; place?: Place } = {}): Promise<boolean> {
  return s.phone ? swipes(s, by, room, place) : turnWheel(s, by, room, place);
}

async function turnWheel(s: PerformState, by: Point, room: number, given?: Place): Promise<boolean> {
  const f0 = s.clock.frame;
  let scroller = await scrollerAt(s, s.pointer, by);
  const place = given ?? (scroller.moves ? undefined : await placeToScroll(s, by, s.pointer, onScreen(s)));
  if (place && (place.at[0] !== s.pointer[0] || place.at[1] !== s.pointer[1])) {
    await moveTo(s, async () => place.at);
    await wait(s, PACING.settle);
    scroller = await scrollerAt(s, s.pointer, by);
  }
  return wheel(s, scroller, { at: s.pointer, by, usual: frames(scrollMs(Math.hypot(...by))), room: room - (s.clock.frame - f0), progress: ease });
}

async function swipes(s: PerformState, by: Point, room: number, given?: Place): Promise<boolean> {
  const { lift, reach } = PACING.swipe;
  const start = (view: Edges, part: Point, cross: Point): Point => {
    const along = (i: 0 | 1) => (view[i] + view[i + 2]) / 2 + (lift * part[i]) / 2;
    const beside = (i: 0 | 1) => {
      const [lo, size] = [view[i], view[i + 2] - view[i]];
      return Math.min(lo + size * 0.65, Math.max(lo + size * 0.35, cross[i]));
    };
    return [part[0] ? along(0) : beside(0), part[1] ? along(1) : beside(1)];
  };
  const sideways = Math.abs(by[0]) > Math.abs(by[1]);
  const usual: Point = sideways ? [start(onScreen(s), by, s.pointer)[0], s.pointer[1]] : start(onScreen(s), by, s.pointer);
  const under = given ? undefined : await scrollerAt(s, usual, by);
  const place = given ?? (under!.moves ? undefined : ((await placeToScroll(s, by, s.pointer, onScreen(s))) ?? undefined));
  const view = place?.view ?? onScreen(s);
  const strokes = Math.max(1, Math.ceil((lift * Math.max(Math.abs(by[0]) / (view[2] - view[0]), Math.abs(by[1]) / (view[3] - view[1]))) / reach));
  let left = by;
  let moved = false;
  const f0 = s.clock.frame;
  for (let i = strokes; i > 0; i--) {
    const part: Point = [Math.round(left[0] / i), Math.round(left[1] / i)];
    left = [left[0] - part[0], left[1] - part[1]];
    const from = start(view, part, place?.at ?? s.pointer);
    if (sideways && !place) from[1] = usual[1];
    const scroller = await scrollerAt(s, from, part);
    if (i < strokes && !scroller.moves) break;
    moved = (await swipe(s, scroller, from, part, Math.round((room - (s.clock.frame - f0)) / i))) || moved;
  }
  return moved;
}

async function swipe(s: PerformState, scroller: Scroller, start: Point, by: Point, room: number): Promise<boolean> {
  const { lift, slower } = PACING.swipe;
  const f0 = s.clock.frame;
  await moveTo(s, async () => start);
  await wait(s, PACING.settle);
  contact(s, 'down');
  let lifted = false;
  const each = (t: number, p: number) => {
    if (lifted) return;
    s.pointer = [start[0] - by[0] * p, start[1] - by[1] * p];
    if (t >= lift) {
      lifted = true;
      contact(s, 'up');
    }
  };
  return wheel(s, scroller, { at: start, by, usual: frames(scrollMs(Math.hypot(...by)) * slower), room: room - (s.clock.frame - f0), progress: swipeProgress, each });
}

function atLeastADot(total: number, due: number, done: number) {
  if (!done) return Math.round(due);
  const way = Math.sign(total);
  return way * Math.min(Math.abs(total - done), Math.max(1, Math.round(way * due)));
}

interface Turn {
  at: Point;
  by: Point;
  usual: number;
  room: number;
  progress: (t: number) => number;
  each?: (t: number, p: number) => void;
}

async function wheel(s: PerformState, scroller: Scroller, { at, by: [dx, dy], usual, room, progress, each }: Turn): Promise<boolean> {
  const byHand = !!s.phone?.safari && scroller.kind !== 'inside';
  const first = await positionOf(scroller);
  const snaps = await pauseSnapping(scroller);
  const n = Math.max(usual, snaps ? room - SNAP_FRAMES : room);
  const dots = await s.page.evaluate(() => devicePixelRatio).catch(() => 1);
  const total: Point = [Math.round(dx * dots), Math.round(dy * dots)];
  let done: Point = [0, 0];
  let waitForMove = !byHand && scroller.moves;
  const spot = onGlass(s.page, at);
  const f0 = s.clock.frame;
  for (let k = 1; ; k = Math.min(n, s.clock.frame - f0 + 1)) {
    const p = progress(k / n);
    each?.(k / n, p);
    const turned: Point = [atLeastADot(total[0], total[0] * p - done[0], done[0]), atLeastADot(total[1], total[1] * p - done[1], done[1])];
    if (turned[0] || turned[1]) {
      const step: Point = [turned[0] / dots, turned[1] / dots];
      const before = waitForMove ? await positionOf(scroller) : undefined;
      if (byHand || !(await takes(scroller))) await push(scroller, step);
      else if (s.phone) await s.phone.glass.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: spot[0], y: spot[1], deltaX: step[0], deltaY: step[1] });
      else await s.page.mouse.wheel(...step);
      if (before) waitForMove = await movedFrom(scroller, before);
      s.events.push({ frame: s.clock.frame, type: 'scroll', dx: step[0], dy: step[1] });
      done = [done[0] + turned[0], done[1] + turned[1]];
    }
    await tick(s);
    if (k === n) break;
  }
  if (snaps) await glideToSnap(s, scroller);
  const last = await positionOf(scroller);
  await scroller.taken.dispose().catch(() => {});
  return !!first && (!last || first[0] !== last[0] || first[1] !== last[1]);
}

async function movedFrom(scroller: Scroller, [left, top]: Point): Promise<boolean> {
  const until = performance.now() + 200;
  while (performance.now() < until) {
    const now = await positionOf(scroller);
    if (!now || now[0] !== left || now[1] !== top) return true;
    await new Promise((r) => setTimeout(r, 4));
  }
  return false;
}
