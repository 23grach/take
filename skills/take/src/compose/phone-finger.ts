import type { Event, EventLog } from '../drivers/web/events.ts';
import { ease, easeOut } from '../drivers/web/pacing.ts';
import { pageLiftAt } from './phone-keyboard.ts';
import type { PhoneTheme } from './phone.ts';

interface Finger {
  x: number;
  y: number;
  opacity: number;
  scale: number;
}

export function fingerAt(log: EventLog, finger: PhoneTheme['finger'], f: number): Finger | null {
  if (log.noCursor) return null;
  const { lead, lift, from, liftTo } = finger;
  const touches = log.events.filter((e): e is Extract<Event, { type: 'down' | 'up' }> => e.type === 'down' || e.type === 'up');
  let strongest: Finger | null = null;
  for (const [i, down] of touches.entries()) {
    if (down.type !== 'down') continue;
    const up = touches[i + 1]?.type === 'up' ? touches[i + 1] : undefined;
    const upFrame = up?.frame ?? Infinity;
    let c: Finger | null = null;
    if (f >= down.frame - lead && f < down.frame) {
      const q = easeOut((f - down.frame + lead + 1) / (lead + 1));
      c = { x: down.x, y: down.y, opacity: q, scale: from + (1 - from) * q };
    } else if (f >= down.frame && f < upFrame) {
      const [x, y] = log.pointer[Math.min(f, log.pointer.length - 1)];
      c = { x, y, opacity: 1, scale: 1 };
    } else if (up && f >= upFrame && f < upFrame + lift) {
      const r = (f - upFrame + 1) / lift;
      c = { x: up.x, y: up.y, opacity: 1 - ease(r), scale: 1 + (liftTo - 1) * easeOut(r) };
    }
    if (c && c.opacity > 0 && (!strongest || c.opacity > strongest.opacity)) strongest = { ...c, y: c.y - pageLiftAt(log, down.frame) };
  }
  return strongest;
}
