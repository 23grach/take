import type { Page } from 'playwright';
import type { Point } from './geometry.ts';
import { ease, frames } from './pacing.ts';
import { addPageStyle, togglePageStyle, type StyledWindow } from './page-style.ts';
import { tick, type PerformState } from './perform-state.ts';

type SwipeTaker = 'page' | 'inside' | 'nothing' | Element;

function takesSwipe([[x, y], [dx, dy]]: [Point, Point]): SwipeTaker {
  const root = document.scrollingElement ?? document.documentElement;
  const down = Math.abs(dy) >= Math.abs(dx);
  const way = down ? dy : dx;
  const forbidden = down ? /none|pan-x/ : /none|pan-y/;
  const windowOwner = getComputedStyle(document.documentElement).overflow === 'visible' ? document.body : document.documentElement;
  const overflow = (el: Element) => getComputedStyle(el)[down ? 'overflowY' : 'overflowX'];
  const room = (el: Element) => {
    const [at, whole, shown] = down ? [el.scrollTop, el.scrollHeight, el.clientHeight] : [el.scrollLeft, el.scrollWidth, el.clientWidth];
    return { scrolls: whole > shown, ahead: way > 0 ? whole - shown - at : at };
  };
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot?.elementFromPoint(x, y)) el = el.shadowRoot.elementFromPoint(x, y);
  for (; el && el !== root; el = el.assignedSlot ?? el.parentElement ?? ((el.getRootNode() as ShadowRoot).host || null)) {
    if (el.localName === 'iframe') return el;
    const style = getComputedStyle(el);
    if (forbidden.test(style.touchAction)) return 'inside';
    if (el === windowOwner || !/auto|scroll/.test(overflow(el))) continue;
    const { scrolls, ahead } = room(el);
    if (ahead >= 1 || (scrolls && style[down ? 'overscrollBehaviorY' : 'overscrollBehaviorX'] !== 'auto')) return 'inside';
  }
  if (/hidden|clip/.test(overflow(windowOwner))) return 'inside';
  return room(root).ahead >= 1 ? 'page' : 'nothing';
}

export async function movesPage(s: PerformState, at: Point, by: Point): Promise<boolean> {
  if (!s.phone?.safari) return false;
  const taker = await s.page.evaluateHandle(takesSwipe, [at, by] as [Point, Point]);
  const embed = taker.asElement();
  if (!embed) return (await taker.jsonValue()) !== 'inside';
  const [frame, box] = [await embed.contentFrame(), await embed.boundingBox()];
  if (!frame || !box) return true;
  return (await frame.evaluate(takesSwipe, [[at[0] - box.x, at[1] - box.y], by] as [Point, Point])) === 'nothing';
}

export const pushPage = (page: Page, [left, top]: Point) => page.evaluate(([left, top]) => scrollBy({ left, top, behavior: 'instant' }), [left, top] as Point).catch(() => {});

const SNAP_OFF = 'take-snap-off';
const SNAP_MS = 350;

export async function pauseSnapping(page: Page): Promise<boolean> {
  const snaps = await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType !== 'none').catch(() => false);
  if (!snaps) return false;
  await page.evaluate(addPageStyle, [SNAP_OFF, 'html { scroll-snap-type: none !important; }'] as [string, string]);
  await page.evaluate(togglePageStyle, [SNAP_OFF, true] as [string, boolean]);
  return true;
}

function snapFrom(snapOff: string): [Point, Point] {
  const paused = (window as StyledWindow).__takeStyles!.get(snapOff)!;
  const free: Point = [scrollX, scrollY];
  const land = () => scrollTo({ left: free[0], top: free[1], behavior: 'instant' });
  paused.disabled = true;
  land();
  const snapped: Point = [scrollX, scrollY];
  paused.disabled = false;
  land();
  return [free, snapped];
}

export async function glideToSnap(s: PerformState) {
  const [free, snapped] = await s.page.evaluate(snapFrom, SNAP_OFF).catch(() => [[0, 0], [0, 0]] as [Point, Point]);
  const way: Point = [snapped[0] - free[0], snapped[1] - free[1]];
  const n = frames(SNAP_MS);
  const f0 = s.clock.frame;
  for (let k = 1; way[0] || way[1]; k = Math.min(n, s.clock.frame - f0 + 1)) {
    const p = ease(k / n);
    await s.page.evaluate(([left, top]) => scrollTo({ left, top, behavior: 'instant' }), [free[0] + way[0] * p, free[1] + way[1] * p] as Point).catch(() => {});
    await tick(s);
    if (k === n) break;
  }
  await s.page.evaluate(togglePageStyle, [SNAP_OFF, false] as [string, boolean]).catch(() => {});
}
