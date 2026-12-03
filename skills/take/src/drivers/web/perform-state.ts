import type { Page } from 'playwright';
import type { Appearance, Take, Target } from '../../take/format.ts';
import { measureCaret, type Caret } from './caret.ts';
import type { Clock } from './clock.ts';
import { sameCursor, type Cursor, type cursorReader } from './cursor.ts';
import type { Event, EventLog, StepLog } from './events.ts';
import { round, type Point, type Span } from './geometry.ts';
import { KEYBOARD_SLIDE, PACING, frames } from './pacing.ts';
import { followChin, followFold, followKeyboard, followTop, keyboardOpenedAt, phoneShown, type PhoneTrack } from './phone-follow.ts';
import { describe } from './targets.ts';
import { TakeError } from './take-error.ts';

export interface PerformState {
  page: Page;
  take: Take;
  clock: Clock;
  unfilmed?: Clock;
  watch: boolean;
  phone?: PhoneTrack;
  viewport: [number, number];
  speed: number;
  pointer: Point;
  touching: boolean;
  current: number;
  waited: number;
  path: Point[];
  events: Event[];
  steps: StepLog[];
  marks: Record<string, number>;
  cursors: [number, Cursor][];
  cursorAt: ReturnType<typeof cursorReader>;
  carets: [number, Caret | null][];
  urls: [number, string][];
  appearances: [number, Appearance][];
  pageErrors: string[];
  eventLog: EventLog;
  onFrame?: (log: EventLog) => void;
}

export async function tick(s: PerformState) {
  const { page, clock, phone, watch, cursors, carets } = s;
  s.path[clock.frame] = [round(s.pointer[0]), round(s.pointer[1])];
  if (watch) {
    const shape = phone ? 'default' : await s.cursorAt(s.pointer).catch((): Cursor => cursors.at(-1)?.[1] ?? 'default');
    if (!sameCursor(cursors.at(-1)?.[1], shape)) cursors.push([clock.frame, shape]);
    const caret = await measureCaret(page).catch(() => null);
    if (!carets.length || JSON.stringify(carets.at(-1)![1]) !== JSON.stringify(caret)) carets.push([clock.frame, caret]);
    if (phone) {
      const lastScroll = s.events.findLast((e) => e.type === 'scroll')?.frame ?? -Infinity;
      await followKeyboard(phone, page, clock.frame);
      await followFold(phone, page, clock.frame, { touching: s.touching, swiping: lastScroll >= clock.frame - 3 });
    }
  }
  await clock.tick();
  if (phone && watch) {
    await followTop(phone, page, clock.frame - 1);
    await followChin(phone, page, clock.frame - 1);
  }
  if (s.urls.at(-1)![1] !== page.url()) s.urls.push([clock.frame - 1, page.url()]);
  s.eventLog.frames = clock.frame;
  s.onFrame?.(s.eventLog);
  if (s.pageErrors.length)
    throw new TakeError(s.current, `the app threw an error: "${s.pageErrors[0]}". Take stops rather than film a broken app; fix the app, or the step that sets it off`);
}

export async function idle(s: PerformState) {
  await tick(s);
  if (s.clock.serverBusy?.() ?? true) s.waited++;
}

export async function wait(s: PerformState, ms: number) {
  const end = s.clock.frame + frames(ms);
  while (s.clock.frame < end) await tick(s);
}

export const limit = (s: PerformState, ms: number) => frames(ms * s.speed);

export const since = (s: PerformState, start: number) => s.clock.frame - start - s.waited * (1 - 1 / s.speed);

export const shown = (s: PerformState): Span => (s.phone ? phoneShown(s.phone) : [0, s.viewport[1]]);

export async function keyboardUp(s: PerformState, t: Target | undefined) {
  const give = s.clock.frame + limit(s, PACING.find);
  for (;;) {
    const opened = s.phone ? keyboardOpenedAt(s.phone) : null;
    if (opened !== null && s.clock.frame >= opened + (s.phone!.keys ? KEYBOARD_SLIDE : 0)) return;
    if (s.clock.frame >= give)
      throw new TakeError(s.current, `the keyboard didn't come up: ${t ? `${describe(t)} doesn't take text` : 'no text field has focus'}; on a phone, typing goes into the focused text field`);
    await idle(s);
  }
}
