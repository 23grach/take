import type { Point } from './geometry.ts';
import { elementAt, parentOf } from './page-function.ts';

export interface Taken {
  kind: 'page' | 'inside' | 'nothing' | 'frame';
  el: Element | null;
  snap?: [string, string];
}

export interface Ask {
  at: Point;
  by: Point;
  finger: boolean;
  pastFrames?: boolean;
}

export function windowOwner(): Element {
  return getComputedStyle(document.documentElement).overflow === 'visible' ? document.body : document.documentElement;
}

export function roomToScroll(el: Element, [dx, dy]: Point): number {
  const down = Math.abs(dy) >= Math.abs(dx);
  const [at, whole, shown] = down ? [el.scrollTop, el.scrollHeight, el === (document.scrollingElement ?? document.documentElement) ? innerHeight : el.clientHeight] : [el.scrollLeft, el.scrollWidth, el.clientWidth];
  const first = !down && getComputedStyle(el).direction === 'rtl' ? shown - whole : 0;
  return (down ? dy : dx) > 0 ? first + whole - shown - at : at - first;
}

export function takesScroll({ at: [x, y], by, finger, pastFrames }: Ask): Taken {
  const root = document.scrollingElement ?? document.documentElement;
  const down = Math.abs(by[1]) >= Math.abs(by[0]);
  const forbidden = down ? /none|pan-x/ : /none|pan-y/;
  const overflow = (el: Element) => getComputedStyle(el)[down ? 'overflowY' : 'overflowX'];
  const owner = windowOwner();
  for (let el = elementAt(x, y); el && el !== root; el = parentOf(el)) {
    if (el.localName === 'iframe' && !pastFrames) return { kind: 'frame', el };
    const style = getComputedStyle(el);
    if (finger && forbidden.test(style.touchAction)) return { kind: 'inside', el: null };
    if (el === owner || !/auto|scroll/.test(overflow(el))) continue;
    if (roomToScroll(el, by) >= 1) return { kind: 'inside', el };
    const scrolls = down ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth;
    if (scrolls && style[down ? 'overscrollBehaviorY' : 'overscrollBehaviorX'] !== 'auto') return { kind: 'inside', el: null };
  }
  if (/hidden|clip/.test(overflow(owner)) || document.body.hasAttribute('data-take-off')) return { kind: 'inside', el: null };
  return roomToScroll(root, by) >= 1 ? { kind: 'page', el: root } : { kind: 'nothing', el: null };
}

export const SCROLL_HELPERS = [elementAt, parentOf, windowOwner, roomToScroll];
