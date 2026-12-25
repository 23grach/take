import type { ElementHandle, Frame, Locator } from 'playwright-core';
import type { Edges, Point } from './geometry.ts';
import { PACING } from './pacing.ts';
import { elementAt, holds, parentOf, withHelpers } from './page-function.ts';
import { wait, type PerformState } from './perform-state.ts';
import { onScreen, scroll } from './scroll.ts';
import { roomToScroll, takesScroll, windowOwner } from './scroll-owner.ts';
import type { Place } from './scroller.ts';

interface Ask {
  shift: Point;
  clip: Edges;
  pointer: Point;
  aim: typeof PACING.aim;
  gap: number;
  toTop: boolean;
}

interface Move extends Place {
  by: Point;
  levels: number;
  cover?: number[];
}

interface Look {
  seen: Edges;
  inside: Point;
  move?: Move;
}

const CLEAR_OF_COVER = 16;

function meet(a: Edges, b: Edges): Edges {
  return [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];
}

export function pointIn([left, top, right, bottom]: Edges, aim: typeof PACING.aim): Point {
  const [width, height] = [right - left, bottom - top];
  return [left + width / 2 + Math.min(width * aim.right, aim.maxRight), top + height / 2 + Math.min(height * aim.down, aim.maxDown)];
}

export function clicks(el: Element, hit: Element, [x, y]: Point): boolean {
  const labels = [...((el as HTMLInputElement).labels ?? [])];
  if (holds(el, hit) || labels.some((label) => holds(label, hit))) return true;
  const press = 'a[href], button, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="option"], [role="tab"]';
  const pressed = hit.closest(press);
  if (!pressed) return false;
  if (holds(pressed, el)) return true;
  const stretched = [...pressed.getClientRects()].every((r) => x < r.left || x > r.right || y < r.top || y > r.bottom);
  const card = (pressed as HTMLElement).offsetParent;
  return stretched && !!card && card !== document.body && holds(card, el);
}

function lookFor(el: Element, { shift: [sx, sy], clip, pointer, aim, gap, toTop }: Ask): Look {
  const root = document.scrollingElement ?? document.documentElement;
  const owner = windowOwner();
  const placed = (r: DOMRect): Edges => [r.left + sx, r.top + sy, r.right + sx, r.bottom + sy];
  const box = placed(el.getBoundingClientRect());
  const holders: Element[] = [];
  const clips: Element[] = [];
  let position = getComputedStyle(el).position;
  for (let p = parentOf(el); p && p !== root; p = parentOf(p)) {
    const style = getComputedStyle(p);
    const anchors = style.transform !== 'none' || style.filter !== 'none' || style.perspective !== 'none' || /paint|layout|strict|content/.test(style.contain);
    if (!anchors && (position === 'fixed' || (position === 'absolute' && style.position === 'static'))) continue;
    position = style.position;
    if (p === owner || !/auto|scroll|hidden|clip/.test(style.overflow)) continue;
    clips.unshift(p);
    if (/auto|scroll/.test(style.overflow)) holders.unshift(p);
  }
  const ownerFlow = getComputedStyle(owner);
  const pageMoves = position !== 'fixed';
  const roomy = (holder: Element | null, by: Point) => {
    if (!holder && !pageMoves) return 0;
    const flow = holder ? getComputedStyle(holder) : ownerFlow;
    if (!(holder ? /auto|scroll/ : /visible|auto|scroll/).test(by[0] ? flow.overflowX : flow.overflowY)) return 0;
    return Math.max(0, roomToScroll(holder ?? root, by));
  };
  const placeOver = (holder: Element | null, by: Point, view: Edges): Place => {
    const on = holder ?? root;
    const inView = ([x, y]: Point) => x > view[0] + 1 && x < view[2] - 1 && y > view[1] + 1 && y < view[3] - 1;
    const spread = [0.5, 0.3, 0.7, 0.15, 0.85, 0.05, 0.95];
    const points = spread.flatMap((fy) => spread.map((fx): Point => [view[0] + (view[2] - view[0]) * fx, view[1] + (view[3] - view[1]) * fy]));
    const far = ([x, y]: Point) => Math.hypot(x - pointer[0], y - pointer[1]);
    const near = [pointer, ...points].filter(inView).sort((a, b) => far(a) - far(b));
    const at = near.find(([x, y]) => takesScroll({ at: [x - sx, y - sy], by, finger: false }).el === on);
    return { view, at: at ?? near[0] ?? pointer };
  };
  const window: Edges = meet(clip, [sx, sy, sx + innerWidth, sy + innerHeight]);
  const startsApart = toTop && (el.matches('h1, h2, h3, h4, h5, h6, [role=heading]') || box[3] - box[1] > (window[3] - window[1]) / 2);
  const needed = (start: number, end: number, lo: number, hi: number, starts = false) => {
    const [size, space] = [end - start, hi - lo];
    if (starts) return start >= lo && start <= lo + space * 0.4 ? 0 : Math.round(start - lo - space * 0.12);
    const enough = size <= space ? start >= lo - 2 && end <= hi + 2 : Math.min(end, hi) - Math.max(start, lo) >= space / 2;
    return enough ? 0 : Math.round((start + end) / 2 - (lo + hi) / 2);
  };
  const levels = [null, ...holders].map((holder, i) => ({ holder, child: holders[i] ?? el }));
  let view = window;
  let move: Move | undefined;
  let hidden = 0;
  for (const { holder, child } of levels) {
    const [l, t, r, b] = child === el ? box : placed(child.getBoundingClientRect());
    const wants: Point = [needed(l, r, view[0], view[2]), needed(t, b, view[1], view[3], startsApart && child === el)];
    const can = wants.map((want, axis) => Math.sign(want) * Math.min(Math.abs(want), want ? roomy(holder, axis ? [0, want] : [want, 0]) : 0)) as Point;
    if (Math.abs(can[0]) >= 1 || Math.abs(can[1]) >= 1) {
      hidden++;
      const main: Point = Math.abs(can[1]) >= Math.abs(can[0]) ? [0, can[1]] : [can[0], 0];
      move ??= { ...placeOver(holder, main, view), by: main, levels: 0 };
    }
    if (child !== el) view = meet(view, placed(child.getBoundingClientRect()));
  }
  const seen = clips.reduce((v, c) => meet(v, placed(c.getBoundingClientRect())), meet(window, box));
  const style = getComputedStyle(el);
  const inside: Point = [box[0] + el.clientLeft + (parseFloat(style.paddingLeft) || 0), box[1] + el.clientTop + (parseFloat(style.paddingTop) || 0)];
  if (move) return { seen, inside, move: { ...move, levels: hidden } };
  if (seen[2] - seen[0] < 1 || seen[3] - seen[1] < 1) return { seen, inside };
  const [x, y] = startsApart ? [(seen[0] + seen[2]) / 2, seen[1] + 2] : pointIn(seen, aim);
  const hit = elementAt(x - sx, y - sy);
  if (!hit || clicks(el, hit, [x - sx, y - sy])) return { seen, inside };
  let cover: Element | null = hit;
  while (cover && !/fixed|sticky/.test(getComputedStyle(cover).position)) cover = parentOf(cover);
  if (!cover || holds(cover, el)) return { seen, inside };
  const over = placed(cover.getBoundingClientRect());
  const above = over[1] + over[3] < view[1] + view[3];
  const free = above ? view[3] - over[3] : over[1] - view[1];
  const dy = Math.round(above ? box[1] - over[3] - gap : box[3] - over[1] + gap);
  const clear = Math.min(box[3] - box[1], (view[3] - view[1]) * (startsApart ? 0.4 : 1));
  if (free < clear + gap || !dy) return { seen, inside };
  const sticky = getComputedStyle(cover).position === 'sticky';
  const fading: number[] = [];
  for (let e: Element | null = hit; e; e = parentOf(e)) fading.push(Number(getComputedStyle(e).opacity));
  for (const holder of [...[...holders].reverse(), null]) {
    const by: Point = [0, Math.sign(dy) * Math.min(Math.abs(dy), roomy(holder, [0, dy]))];
    if (Math.abs(by[1]) >= 1) return { seen, inside, move: { ...placeOver(holder, by, holder ? meet(window, placed(holder.getBoundingClientRect())) : window), by, levels: 1, cover: [...over, ...fading] } };
    if (sticky && holder && holds(holder, cover)) break;
  }
  return { seen, inside };
}

const look = withHelpers(lookFor, meet, pointIn, clicks, holds, elementAt, parentOf, windowOwner, roomToScroll, takesScroll);

export async function throughFrames<T>(s: PerformState, loc: Locator, look: (chain: ElementHandle<Element>[]) => Promise<T>): Promise<T | undefined> {
  const chain: ElementHandle<Element>[] = [];
  let el = (await loc.elementHandles())[0] as ElementHandle<Element> | undefined;
  while (el) {
    chain.unshift(el);
    const frame: Frame | null = await el.ownerFrame();
    el = !frame || frame === s.page.mainFrame() ? undefined : ((await frame.frameElement()) as ElementHandle<Element>);
  }
  try {
    return chain.length ? await look(chain) : undefined;
  } finally {
    await Promise.all(chain.map((part) => part.dispose()));
  }
}

const CENTRE: typeof PACING.aim = { right: 0, down: 0, maxRight: 0, maxDown: 0 };

export const aimOf = (s: PerformState) => (s.phone ? CENTRE : PACING.aim);

const lookAt = (s: PerformState, loc: Locator, toTop: boolean) =>
  throughFrames(s, loc, async (chain) => {
    let [clip, shift]: [Edges, Point] = [onScreen(s), [0, 0]];
    let last: Look | undefined;
    for (const part of chain) {
      last = await part.evaluate(look, { shift, clip, pointer: s.pointer, aim: aimOf(s), gap: CLEAR_OF_COVER, toTop: toTop && part === chain.at(-1) });
      if (last.move) return last;
      [clip, shift] = [last.seen, last.inside];
    }
    return last;
  });

const TRIES = 8;
const COVER_RESTS = 150;

export async function scrollToSee(s: PerformState, loc: Locator, { room = 0, toTop = false } = {}): Promise<{ seen?: Edges; moved: boolean }> {
  const f0 = s.clock.frame;
  let moved = false;
  for (let tries = 0; tries < TRIES; tries++) {
    const now = await lookAt(s, loc, toTop);
    if (!now?.move) return { seen: now?.seen, moved };
    const { by, view, at, levels, cover } = now.move;
    if (cover) {
      await wait(s, COVER_RESTS);
      if (`${(await lookAt(s, loc, toTop))?.move?.cover}` !== `${cover}`) continue;
    }
    moved = (await scroll(s, by, { room: Math.round(Math.max(0, room - (s.clock.frame - f0)) / levels), place: { view, at } })) || moved;
  }
  return { seen: (await lookAt(s, loc, toTop))?.seen, moved };
}
