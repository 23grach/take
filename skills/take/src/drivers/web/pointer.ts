import type { Step } from '../../take/format.ts';
import { round, type Point } from './geometry.ts';
import { PACING, clickGaps, dragMs, frames, spring, travelMs } from './pacing.ts';
import { tick, wait, type PerformState } from './perform-state.ts';
import { onGlass } from './safari-window.ts';

export async function moveTo(s: PerformState, to: () => Promise<Point>, { drag = false, atLeast = 0 } = {}): Promise<void> {
  const from = s.pointer;
  let dest = await to();
  const dist = Math.hypot(dest[0] - from[0], dest[1] - from[1]);
  const n = Math.max(atLeast, frames(s.quick ? PACING.quick.travel : drag ? dragMs(dist) : travelMs(dist)));
  const arc = drag ? PACING.drag.arc : PACING.arc;
  const f0 = s.clock.frame;
  for (;;) {
    const k = Math.min(n, s.clock.frame - f0 + 1);
    const p = spring(k / n);
    const [dx, dy] = [dest[0] - from[0], dest[1] - from[1]];
    const bend = Math.sin(Math.PI * p) * arc;
    s.pointer = [from[0] + dx * p - dy * bend, from[1] + dy * p + dx * bend];
    if (!s.phone) await s.page.mouse.move(...s.pointer);
    else if (s.touching) await touch(s, 'touchMove');
    if (k === n) return;
    await tick(s);
    dest = await to();
  }
}

export const contact = (s: PerformState, type: 'down' | 'up') =>
  s.events.push({ frame: s.clock.frame, type, x: round(s.pointer[0]), y: round(s.pointer[1]) });

async function touch(s: PerformState, type: 'touchStart' | 'touchMove' | 'touchEnd') {
  const [x, y] = onGlass(s.page, s.pointer);
  await s.phone!.glass.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
}

type Button = 'left' | 'right';

export async function press(s: PerformState, clickCount = 1, button: Button = 'left') {
  contact(s, 'down');
  if (!s.phone) return s.page.mouse.down({ clickCount, button });
  await touch(s, 'touchStart');
  s.touching = true;
}

export async function release(s: PerformState, clickCount = 1, button: Button = 'left') {
  contact(s, 'up');
  if (!s.phone) return s.page.mouse.up({ clickCount, button });
  s.touching = false;
  await touch(s, 'touchEnd');
}

const pressFor = (s: PerformState, clicks: number) => (s.phone ? PACING.tap : clicks > 1 ? PACING.multiClickPress : PACING.press);

export async function holding<T>(s: PerformState, keys: string[] | undefined, what: string, act: () => Promise<T>): Promise<T> {
  if (!keys) return act();
  s.events.push({ frame: s.clock.frame, type: 'key', key: [...keys, what].join('+') });
  for (const key of keys) await s.page.keyboard.down(key);
  try {
    return await act();
  } finally {
    for (const key of keys) await s.page.keyboard.up(key);
  }
}

export type Clicking = Pick<Extract<Step, { do: 'click' }>, 'clicks' | 'hold' | 'button' | 'with'>;

export async function clickHere(s: PerformState, { clicks = 1, hold, button, with: keys }: Clicking, left?: () => number) {
  const gaps = clickGaps(clicks, left?.());
  await holding(s, keys, 'click', async () => {
    for (let n = 1; n <= clicks; n++) {
      if (n > 1) await wait(s, gaps[n - 2]);
      await press(s, n, button);
      await wait(s, hold ?? pressFor(s, clicks));
      await release(s, n, button);
    }
  });
  await tick(s);
}

export async function followPath(s: PerformState, points: Point[]): Promise<void> {
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = lengths[lengths.length - 1];
  if (total < 1) return;
  const n = frames(dragMs(total));
  const f0 = s.clock.frame;
  const at = (dist: number): Point => {
    let i = 1;
    while (i < lengths.length - 1 && lengths[i] < dist) i++;
    const span = lengths[i] - lengths[i - 1] || 1;
    const t = Math.min(1, (dist - lengths[i - 1]) / span);
    const [a, b] = [points[i - 1], points[i]];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  for (;;) {
    const k = Math.min(n, s.clock.frame - f0 + 1);
    s.pointer = at(total * spring(k / n));
    if (!s.phone) await s.page.mouse.move(...s.pointer);
    else if (s.touching) await touch(s, 'touchMove');
    if (k === n) return;
    await tick(s);
  }
}

export async function clickAt(s: PerformState, point: Point, how: Clicking, left?: () => number): Promise<undefined> {
  await moveTo(s, async () => point);
  await wait(s, PACING.settle);
  await clickHere(s, how, left);
  return undefined;
}
