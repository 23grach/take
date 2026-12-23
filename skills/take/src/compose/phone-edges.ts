import { frames } from '../drivers/web/pacing.ts';
import { PHONE } from '../take/phone-geometry.ts';

export interface Strip {
  color: string;
  opacity: number;
}

const channels = (color: string) => color.match(/\d+/g)!.map(Number);

function mix(from: string, to: string, t: number): string {
  const [a, b] = [channels(from), channels(to)];
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;
}

export function stripAt(changes: readonly [number, string | null][], f: number): Strip | null {
  const i = changes.findLastIndex(([frame]) => frame <= f);
  if (i < 0) return null;
  const [frame, color] = changes[i];
  const before = changes[i - 1]?.[1] ?? null;
  const t = Math.min(1, (f - frame + 1) / frames(PHONE.edgeFade));
  if (color) return { color: before ? mix(before, color, t) : color, opacity: 1 };
  return before && t < 1 ? { color: before, opacity: 1 - t } : null;
}

export function blendStrips(from: Strip | null, to: Strip | null, t: number): Strip | null {
  if (t <= 0) return from;
  const [a, b] = [(from?.opacity ?? 0) * (1 - t), (to?.opacity ?? 0) * t];
  if (!(a + b)) return null;
  return { color: mix(from?.color ?? to!.color, to?.color ?? from!.color, b / (a + b)), opacity: a + b };
}
