import type { EventLog } from '../drivers/web/events.ts';
import { frames } from '../drivers/web/pacing.ts';
import { PHONE } from '../take/phone-geometry.ts';

export function chinAt(log: EventLog, f: number): { color: string; opacity: number } | null {
  const fade = frames(PHONE.chinFade);
  let [color, gone] = [null as string | null, Infinity];
  for (const [frame, next] of log.chins ?? []) {
    if (frame > f) break;
    if (!next && color) gone = frame;
    if (next) [color, gone] = [next, Infinity];
  }
  if (!color) return null;
  const opacity = 1 - (f - gone + 1) / (fade + 1);
  return opacity > 0 ? { color, opacity: Math.min(1, opacity) } : null;
}

export function safariAt(log: EventLog, f: number, loop: number): number {
  const foldAt = (g: number) => log.folds?.findLast(([frame]) => frame <= g)?.[1] ?? 0;
  const end = foldAt(Math.min(f, log.frames - 1));
  return end + (foldAt(0) - end) * loop;
}
