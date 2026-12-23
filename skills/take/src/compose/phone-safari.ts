import type { EventLog } from '../drivers/web/events.ts';

export function safariAt(log: EventLog, f: number, loop: number): number {
  const foldAt = (g: number) => log.folds?.findLast(([frame]) => frame <= g)?.[1] ?? 0;
  const end = foldAt(Math.min(f, log.frames - 1));
  return end + (foldAt(0) - end) * loop;
}

export function safariUnfolds(log: EventLog, f: number): boolean {
  return log.folds?.findLast(([frame, fold]) => frame <= f && (fold === 0 || fold === 1))?.[1] === 1;
}

export function safariHistoryAt(log: EventLog, f: number, loop: number): number {
  const litAt = (g: number) => Number(log.backs?.findLast(([frame]) => frame <= g)?.[1] ?? false);
  const end = litAt(Math.min(f, log.frames - 1));
  return end + (litAt(0) - end) * loop;
}
