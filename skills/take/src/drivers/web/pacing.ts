import { PHONE } from '../../take/phone-geometry.ts';
import type { Box } from './events.ts';
export const PACING = {
  fps: 60,
  gap: 450,
  start: [0.62, 0.72] as [number, number],
  travel: { base: 200, perDoubling: 150, unit: 50, min: 300, max: 1000 },
  arc: 0.06,
  aim: { right: 0.22, down: 0.3, maxRight: 16, maxDown: 12 },
  stiffness: 7,
  settle: 140,
  still: { pxPerFrame: 0.1, longest: 2000 },
  press: 90,
  tap: 120,
  multiClickPress: 60,
  multiClickGap: 70,
  repeat: 130,
  drag: { slower: 1.6, arc: 0.02, grip: 160 },
  scroll: { base: 300, perPx: 0.6, min: 400, max: 1400 },
  swipe: { lift: 0.35, reach: 0.45, slower: 1.3 },
  quick: { gap: 140, travel: 120, cps: 60 },
  fittedTyping: { min: 5, max: 40 },
  keyReach: { near: 0.6, perDoubling: 0.45 },
  find: 8000,
  optional: 4000,
  unanswered: { page: 30_000, embedded: 10_000, script: 45_000 },
};

export const frames = (ms: number) => Math.max(1, Math.round((ms * PACING.fps) / 1000));

export const KEYBOARD_SLIDE = frames(PHONE.keyboard.slide);

export function travelMs(distance: number): number {
  const t = PACING.travel;
  return Math.min(t.max, Math.max(t.min, t.base + t.perDoubling * Math.log2(1 + distance / t.unit)));
}

export const dragMs = (distance: number) => travelMs(distance) * PACING.drag.slower;

export function scrollMs(distance: number): number {
  const s = PACING.scroll;
  return Math.min(s.max, Math.max(s.min, s.base + s.perPx * Math.abs(distance)));
}

export const swipeProgress = (t: number, lift = PACING.swipe.lift) =>
  t < lift ? (t * t) / lift : 1 - (1 - lift) * (1 - (t - lift) / (1 - lift)) ** 2;

export const ease = (t: number) => t * t * t * (10 - 15 * t + 6 * t * t);

export const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function spring(t: number, stiffness = PACING.stiffness): number {
  const settled = (x: number) => 1 - (1 + x) * Math.exp(-x);
  return settled(stiffness * t) / settled(stiffness);
}

const KEY_ROWS: [string, number][][] = [
  [['1234567890', -0.5]],
  [['qwertyuiop', 0], ['йцукенгшщзх', 0]],
  [['asdfghjkl', 0.5], ['фывапролджэ', 0]],
  [['zxcvbnm', 1.5], ['ячсмитьбю', 1]],
];
const SPACE: [number, number] = [4.5, 4];

const KEYS = new Map<string, [number, number]>(KEY_ROWS.flatMap((layouts, row) => layouts.flatMap(([keys, offset]) => [...keys].map((k, i): [string, [number, number]] => [k, [i + offset, row]]))));
KEYS.set(' ', SPACE);

function keyReach(from: string, to: string): number | undefined {
  const [a, b] = [KEYS.get(from.toLowerCase()), KEYS.get(to.toLowerCase())];
  return a && b && Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function typingSchedule(text: string, cps: number, fps = PACING.fps): number[] {
  const chars = [...text];
  if (chars.length <= 1) return chars.map(() => 0);
  let seed = 2166136261;
  for (const ch of text + cps) seed = Math.imul(seed ^ ch.codePointAt(0)!, 16777619);
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const weights = chars.slice(1).map((ch, i) => {
    const prev = chars[i];
    let w = 1;
    if (/[.,!?;:]/.test(prev)) w *= 1.6;
    else if (prev === ' ') w *= 1.35;
    if (ch === ' ') w *= 0.85;
    else if (ch !== ch.toLowerCase()) w *= 1.3;
    else if (/[0-9#@$%&*()_+=\-[\]{}<>/\\|]/.test(ch)) w *= 1.2;
    const reach = keyReach(prev, ch);
    if (reach !== undefined) w *= PACING.keyReach.near + PACING.keyReach.perDoubling * Math.log2(1 + reach);
    return w * (0.85 + 0.3 * random());
  });
  const total = ((chars.length - 1) * fps) / cps;
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = [0];
  let t = 0;
  for (const w of weights) {
    t += (w / sum) * total;
    out.push(Math.max(out[out.length - 1] + 1, Math.round(t)));
  }
  return out;
}

export function startPoint([vw, vh]: [number, number], focus?: Box): [number, number] {
  const { x, y, width, height } = focus ?? { x: 0, y: 0, width: vw, height: vh };
  return [Math.round(x + width * PACING.start[0]), Math.round(y + height * PACING.start[1])];
}

export function clickGaps(clicks: number, ms?: number): number[] {
  const n = clicks - 1;
  const fast: number[] = Array.from({ length: Math.max(0, n) }, () => PACING.multiClickGap);
  if (ms === undefined || clicks <= 3) return fast;
  const spare = ms - clicks * PACING.multiClickPress - n * PACING.multiClickGap;
  if (spare <= 0) return fast;
  const weights = fast.map((_, i) => ((n - i) / n) ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => PACING.multiClickGap + (spare * w) / total);
}
