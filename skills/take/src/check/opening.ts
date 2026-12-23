import { execFileSync } from 'node:child_process';
import type { Box, EventLog } from '../drivers/web/events.ts';
import { mediaTool } from '../media-tools.ts';
import type { Report } from './check.ts';

const SIZE = { w: 320, h: 200 };
const BLOCK = 8;
const FLAT = 32;
const FILLED = 48;
const CHANGED = 12;
const SHARE = 0.05;
const MOSTLY = 0.75;
const LOOKS = 8;

export function checkOpening(log: EventLog, captured: (frame: number) => string): Report['findings'][number] {
  const acted = [...log.events.filter((e) => e.type !== 'up').map((e) => e.frame), ...log.steps.filter((s) => s.do === 'hover').map((s) => s.start), ...(log.appearances ?? []).map(([f]) => f)];
  const last = Math.max(0, Math.min(log.frames, ...acted) - 1);
  const view = log.focus ?? { x: 0, y: 0, width: log.viewport[0], height: log.viewport[1] };
  const first = blocksOf(captured(0));
  const played = videoBlocks(log, last, view);
  const filled = (f: number) => {
    const now = blocksOf(captured(f));
    const changed = first.map((was, i) => ({ was, is: now[i] })).filter(({ was, is }, i) => !played.has(i) && (Math.abs(was.shade - is.shade) > CHANGED || Math.abs(was.spread - is.spread) > CHANGED));
    const wereEmpty = changed.filter(({ was }) => was.spread <= FLAT);
    return wereEmpty.length < MOSTLY * changed.length ? 0 : wereEmpty.filter(({ is }) => is.spread >= FILLED).length / first.length;
  };
  const share = filled(last);
  if (share < SHARE) return { name: 'opening', status: 'pass', detail: 'the page is already there in the first picture' };
  const looks = Array.from({ length: LOOKS }, (_, i) => Math.round(((i + 1) * last) / LOOKS));
  const by = looks.find((f) => filled(f) > share / 2)!;
  return { name: 'opening', status: 'warn', detail: `the video opens before the page is finished: parts of it are empty in the first picture and fill in by themselves around ${(by / log.fps).toFixed(1)} s. Name something only the finished page shows in "ready", then record again` };
}

interface Block {
  shade: number;
  spread: number;
}

function blocksOf(file: string): Block[] {
  const grey = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-vf', `scale=${SIZE.w}:${SIZE.h}:flags=area,format=gray`, '-f', 'rawvideo', '-']);
  const out: Block[] = [];
  for (let by = 0; by < SIZE.h; by += BLOCK)
    for (let bx = 0; bx < SIZE.w; bx += BLOCK) {
      let [lo, hi, sum] = [255, 0, 0];
      for (let y = by; y < by + BLOCK; y++)
        for (let x = bx; x < bx + BLOCK; x++) {
          const v = grey[y * SIZE.w + x];
          [lo, hi, sum] = [Math.min(lo, v), Math.max(hi, v), sum + v];
        }
      out.push({ shade: sum / BLOCK ** 2, spread: hi - lo });
    }
  return out;
}

function videoBlocks(log: EventLog, until: number, view: Box): Set<number> {
  const cols = SIZE.w / BLOCK;
  const blocks = new Set<number>();
  for (const [f, boxes] of log.videos ?? [])
    for (const b of f <= until ? boxes : []) {
      const span = (from: number, size: number, start: number, whole: number, count: number) => [Math.max(0, Math.floor(((from - start) / whole) * count)), Math.min(count, Math.ceil(((from + size - start) / whole) * count))];
      const [x0, x1] = span(b.x, b.width, view.x, view.width, cols);
      const [y0, y1] = span(b.y, b.height, view.y, view.height, SIZE.h / BLOCK);
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) blocks.add(y * cols + x);
    }
  return blocks;
}
