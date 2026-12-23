import type { JSHandle } from 'playwright-core';
import { insideOf, pointIn, wholePage, type Within } from './embedded-frames.ts';
import type { Edges, Point } from './geometry.ts';
import { ease, frames } from './pacing.ts';
import { withHelpers } from './page-function.ts';
import { tick, type PerformState } from './perform-state.ts';
import { rootsIn } from './roots.ts';
import { SCROLL_HELPERS, takesScroll, type Ask, type Taken } from './scroll-owner.ts';

const askWho = withHelpers(takesScroll, ...SCROLL_HELPERS);

export interface Scroller {
  taken: JSHandle<Taken>;
  kind: Taken['kind'];
  moves: boolean;
  ask: Ask;
}

async function scrollerIn(where: Within, at: Point, way: Omit<Ask, 'at'>): Promise<Scroller> {
  const ask = { ...way, at: pointIn(where, at) };
  const taken = await where.frame.evaluateHandle(askWho, ask);
  const [kind, moves] = await taken.evaluate((t) => [t.kind, !!t.el] as const);
  if (kind !== 'frame') return { taken, kind, moves, ask };
  const embed = await insideOf(await taken.evaluateHandle(({ el }) => el), where);
  const inside = embed && (await scrollerIn(embed, at, way));
  return inside && inside.kind !== 'nothing' ? { ...inside, kind: 'inside' } : scrollerIn(where, at, { ...way, pastFrames: true });
}

export const scrollerAt = (s: PerformState, at: Point, by: Point) => scrollerIn(wholePage(s.page), at, { by, finger: !!s.phone });

const stillTakes = withHelpers((t: Taken, ask: Ask) => takesScroll(ask).el === t.el, takesScroll, ...SCROLL_HELPERS);

export const takes = ({ taken, moves, ask }: Scroller) => (moves ? taken.evaluate(stillTakes, ask).catch(() => true) : Promise.resolve(true));

export const push = ({ taken }: Scroller, by: Point) =>
  taken.evaluate(({ kind, el }, [left, top]) => (kind === 'inside' ? el : window)?.scrollBy({ left, top, behavior: 'instant' }), by).catch(() => {});

export const positionOf = ({ taken }: Scroller): Promise<Point | undefined> =>
  taken.evaluate(({ kind, el }): Point | undefined => (kind === 'page' ? [scrollX, scrollY] : el ? [el.scrollLeft, el.scrollTop] : undefined)).catch(() => undefined);

const SNAP_MS = 350;
export const SNAP_FRAMES = frames(SNAP_MS);

export const pauseSnapping = ({ taken }: Scroller): Promise<boolean> =>
  taken
    .evaluate((t) => {
      if (!(t.el instanceof HTMLElement) || getComputedStyle(t.el).scrollSnapType === 'none') return false;
      t.snap = [t.el.style.getPropertyValue('scroll-snap-type'), t.el.style.getPropertyPriority('scroll-snap-type')];
      t.el.style.setProperty('scroll-snap-type', 'none', 'important');
      return true;
    })
    .catch(() => false);

function snapFrom(t: Taken): [Point, Point] {
  const el = t.el as HTMLElement;
  const free: Point = [el.scrollLeft, el.scrollTop];
  const land = () => el.scrollTo({ left: free[0], top: free[1], behavior: 'instant' });
  el.style.setProperty('scroll-snap-type', ...t.snap!);
  land();
  const snapped: Point = [el.scrollLeft, el.scrollTop];
  el.style.setProperty('scroll-snap-type', 'none', 'important');
  land();
  return [free, snapped];
}

export async function glideToSnap(s: PerformState, { taken }: Scroller) {
  const [free, snapped] = await taken.evaluate(snapFrom).catch(() => [[0, 0], [0, 0]] as [Point, Point]);
  const way: Point = [snapped[0] - free[0], snapped[1] - free[1]];
  const f0 = s.clock.frame;
  for (let k = 1; way[0] || way[1]; k = Math.min(SNAP_FRAMES, s.clock.frame - f0 + 1)) {
    const p = ease(k / SNAP_FRAMES);
    await taken.evaluate(({ el }, [left, top]) => el!.scrollTo({ left, top, behavior: 'instant' }), [free[0] + way[0] * p, free[1] + way[1] * p] as Point).catch(() => {});
    await tick(s);
    if (k === SNAP_FRAMES) break;
  }
  await taken.evaluate((t) => (t.el as HTMLElement).style.setProperty('scroll-snap-type', ...t.snap!)).catch(() => {});
}

export interface Place {
  view: Edges;
  at: Point;
}

function nearestScroller({ by, near: [x, y], view: [left, top, right, bottom] }: { by: Point; near: Point; view: Edges }): Place | null {
  const down = Math.abs(by[1]) >= Math.abs(by[0]);
  const places = rootsIn(document)
    .filter((root) => root === document || root instanceof ShadowRoot)
    .flatMap((root) => [...root.querySelectorAll('*')])
    .filter((el) => el.checkVisibility({ visibilityProperty: true }) && (down ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth) && /auto|scroll/.test(getComputedStyle(el)[down ? 'overflowY' : 'overflowX']))
    .map((el) => {
      const r = el.getBoundingClientRect();
      const view: Edges = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)];
      const at: Point = [Math.min(view[2] - 8, Math.max(view[0] + 8, x)), Math.min(view[3] - 8, Math.max(view[1] + 8, y))];
      return { el, view, at, far: Math.hypot(at[0] - x, at[1] - y) };
    })
    .filter(({ view }) => view[2] - view[0] > 24 && view[3] - view[1] > 24)
    .sort((a, b) => a.far - b.far);
  const place = places.find(({ el, at }) => takesScroll({ at, by, finger: false }).el === el);
  return place ? { view: place.view, at: place.at } : null;
}

const findNearest = withHelpers(nearestScroller, rootsIn, takesScroll, ...SCROLL_HELPERS);

export const placeToScroll = (s: PerformState, by: Point, near: Point, view: Edges) => s.page.evaluate(findNearest, { by, near, view }).catch(() => null);
