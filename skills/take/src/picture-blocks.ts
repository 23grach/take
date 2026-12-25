import { rawPictures } from './media-tools.ts';

const PICTURE_SIZE = { w: 320, h: 200 };
const BLOCK = 8;
const CHANGED = 12;

interface Block {
  shade: number;
  spread: number;
}

export function blocksOf(picture: string | Buffer): Block[] {
  const { w, h } = PICTURE_SIZE;
  const grey = rawPictures(picture, `scale=${w}:${h}:flags=area,format=gray`);
  const out: Block[] = [];
  for (let by = 0; by < h; by += BLOCK)
    for (let bx = 0; bx < w; bx += BLOCK) {
      let [lo, hi, sum] = [255, 0, 0];
      for (let y = by; y < by + BLOCK; y++)
        for (let x = bx; x < bx + BLOCK; x++) {
          const v = grey[y * w + x];
          [lo, hi, sum] = [Math.min(lo, v), Math.max(hi, v), sum + v];
        }
      out.push({ shade: sum / BLOCK ** 2, spread: hi - lo });
    }
  return out;
}

export const blockChanged = (was: Block, is: Block) => Math.abs(was.shade - is.shade) > CHANGED || Math.abs(was.spread - is.spread) > CHANGED;

const FLAT = 32;
const FILLED = 48;
const MOSTLY = 0.75;

export function filledIn(first: Block[], now: Block[], played: Set<number>): number {
  const changed = first.map((was, i) => ({ was, is: now[i] })).filter(({ was, is }, i) => !played.has(i) && blockChanged(was, is));
  const wereEmpty = changed.filter(({ was }) => was.spread <= FLAT);
  return wereEmpty.length < MOSTLY * changed.length ? 0 : wereEmpty.filter(({ is }) => is.spread >= FILLED).length / first.length;
}

export const STILL_FILLING = 0.05;

export function blocksUnder(boxes: { x: number; y: number; width: number; height: number }[], view: { x: number; y: number; width: number; height: number }): Set<number> {
  const [cols, rows] = [PICTURE_SIZE.w / BLOCK, PICTURE_SIZE.h / BLOCK];
  const span = (from: number, size: number, start: number, whole: number, count: number) => [Math.max(0, Math.floor(((from - start) / whole) * count)), Math.min(count, Math.ceil(((from + size - start) / whole) * count))];
  const under = new Set<number>();
  for (const box of boxes) {
    const [x0, x1] = span(box.x, box.width, view.x, view.width, cols);
    const [y0, y1] = span(box.y, box.height, view.y, view.height, rows);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) under.add(y * cols + x);
  }
  return under;
}
