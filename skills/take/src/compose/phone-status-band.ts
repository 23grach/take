import type { PageTop } from '../drivers/web/events.ts';
import { PHONE, phonePage } from '../take/phone-geometry.ts';

export function pageTops(changes: readonly [number, PageTop][], count: number): PageTop[] {
  const tops: PageTop[] = [];
  for (let f = 0, i = 0; f < count; f++) {
    while (i + 1 < changes.length && changes[i + 1][0] <= f) i++;
    tops.push(changes[i][1]);
  }
  return tops;
}

type Rows = { top: number; height: number };
type BandPiece = Rows & ({ color: string } | { frame: number; row: number });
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

export function bandAt(tops: readonly PageTop[], f: number): Band {
  const [height, pageHeight] = [PHONE.pageTop, phonePage()[1]];
  const now = tops[f];
  if (now.cover) return { pieces: [{ top: 0, height, color: now.cover }] };
  const pieces: BandPiece[] = [];
  const add = (piece: BandPiece) => {
    const last = pieces.at(-1);
    if (last && 'color' in last && 'color' in piece && last.color === piece.color) last.height += piece.height;
    else pieces.push(piece);
  };
  const docTop = now.scrollY - height;
  const filmed = (g: number): [number, number] => [tops[g].scrollY + tops[g].depth - docTop, tops[g].scrollY + pageHeight - docTop];
  const shows = (g: number, y: number) => {
    const [lo, hi] = filmed(g);
    return lo <= y && y < hi && tops[g].inner === now.inner && tops[g].scrollHeight === now.scrollHeight;
  };
  const rest = tops.slice(0, f + 1).findLast((t) => t.scrollY <= 0)?.color ?? now.color;
  const above = Math.min(height, Math.max(0, -docTop));
  if (above > 0) add({ top: 0, height: above, color: rest });
  for (let y = above; y < height;) {
    const g = furthest(f, (g) => (shows(g, y) ? filmed(g)[1] : undefined), height);
    const end = g === undefined ? Math.min(height, Math.floor(y) + 1) : Math.min(height, filmed(g)[1]);
    add(g === undefined ? { top: y, height: end - y, color: now.color } : { top: y, height: end - y, frame: g, row: docTop + y - tops[g].scrollY });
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
