import type { PageTop } from '../drivers/web/events.ts';
import { PHONE, phonePage } from '../take/phone-geometry.ts';

export function everyFrame<T>(changes: readonly [number, T][], count: number): T[] {
  const values: T[] = [];
  for (let f = 0, i = 0; f < count; f++) {
    while (i + 1 < changes.length && changes[i + 1][0] <= f) i++;
    values.push(changes[i][1]);
  }
  return values;
}

type Rows = { top: number; height: number };
type BandPiece = Rows & ({ color: string } | { frame: number; row: number } | { file: string; row: number });
interface Band {
  pieces: BandPiece[];
}

function furthest(f: number, rows: (g: number) => number | undefined, all: number): number | undefined {
  let [best, most] = [undefined as number | undefined, -Infinity];
  for (let g = f - 1; g >= 0 && most < all; g--) {
    const end = rows(g);
    if (end !== undefined && end > most) [best, most] = [g, end];
  }
  return best;
}

export function bandAt(tops: readonly PageTop[], colors: readonly string[], f: number, filmedAbove?: string | null): Band {
  const [height, pageHeight] = [PHONE.pageTop, phonePage()[1]];
  const [now, color] = [tops[f], colors[f]];
  const pieces: BandPiece[] = [];
  const add = (piece: BandPiece) => {
    const last = pieces.at(-1);
    if (last && 'color' in last && 'color' in piece) last.height += piece.height;
    else pieces.push(piece);
  };
  const above = Math.min(height, Math.max(0, height - now.scrollY));
  if (above > 0) add({ top: 0, height: above, color });
  if (filmedAbove && above < height) return { pieces: [...pieces, { top: above, height: height - above, file: filmedAbove, row: above }] };
  const from = now.content - height;
  const filmed = (g: number): [number, number] => [tops[g].content + tops[g].depth - from, tops[g].content + pageHeight - from];
  const shows = (g: number, y: number) => {
    const [lo, hi] = filmed(g);
    return lo <= y && y < hi && tops[g].page === now.page && colors[g] === color;
  };
  for (let y = above; y < height;) {
    const g = furthest(f, (g) => (shows(g, y) ? filmed(g)[1] : undefined), height);
    const end = g === undefined ? Math.min(height, Math.floor(y) + 1) : Math.min(height, filmed(g)[1]);
    add(g === undefined ? { top: y, height: end - y, color } : { top: y, height: end - y, frame: g, row: from + y - tops[g].content });
    y = end;
  }
  return { pieces };
}

export interface InkRule {
  toDark: number;
  toLight: number;
  fade: number;
}

export interface Ink {
  dark: boolean;
  amount: number;
}

export function nextInk(ink: Ink | undefined, luma: number, rule: InkRule): Ink {
  const dark = !ink ? luma < (rule.toDark + rule.toLight) / 2 : ink.dark ? luma <= rule.toLight : luma < rule.toDark;
  if (!ink) return { dark, amount: dark ? 1 : 0 };
  const step = 1 / Math.max(1, rule.fade);
  return { dark, amount: dark ? Math.min(1, ink.amount + step) : Math.max(0, ink.amount - step) };
}
