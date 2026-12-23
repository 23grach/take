import type { Page } from 'playwright';
import type { Appearance, Take, Target } from '../../take/format.ts';
import type { Caret, caretReader } from './caret.ts';
import type { Clock } from './clock.ts';
import { sameCursor, type Cursor, type cursorReader } from './cursor.ts';
import type { Event, EventLog, StepLog } from './events.ts';
import { round, type Point, type Span } from './geometry.ts';
import { PACING, frames } from './pacing.ts';
import { measurePhoneCaret } from './phone-caret.ts';
import { fieldInFocus, type Silent } from './phone-field.ts';
import { followEdges, followFold, followHistory, followKeyboard, followTop, keyboardSettled, phoneShown, type PhoneTrack } from './phone-follow.ts';
import { coversThePage, outsideThePage } from './native-windows.ts';
import { brokenPage, isLoading, stopIfGaveUp, watchOf } from './page-watch.ts';
import { describe } from './targets.ts';
import { TakeError } from './take-error.ts';
import { followWindow, type WindowTrack } from './window-follow.ts';

export interface PerformState {
  page: Page;
  take: Take;
  clock: Clock;
  unfilmed?: Clock;
  watch: boolean;
  phone?: PhoneTrack;
  window?: WindowTrack;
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
  caretNow: ReturnType<typeof caretReader>;
  urls: [number, string][];
  appearances: [number, Appearance][];
  eventsBefore: number;
  emptySince?: number;
  eventLog: EventLog;
  onFrame?: (log: EventLog) => void;
}

export async function tick(s: PerformState) {
  const { page, clock, phone, watch, cursors, carets } = s;
  s.path[clock.frame] = [round(s.pointer[0]), round(s.pointer[1])];
  if (watch) {
    const [shape, typing] = phone ? ['default' as const, null] : await Promise.all([s.cursorAt(s.pointer).catch((): Cursor => cursors.at(-1)?.[1] ?? 'default'), s.caretNow()]);
    if (!sameCursor(cursors.at(-1)?.[1], shape)) cursors.push([clock.frame, shape]);
    if (phone) {
      const lastScroll = s.events.findLast((e) => e.type === 'scroll')?.frame ?? -Infinity;
      const swiping = lastScroll >= clock.frame - 3;
      await followKeyboard(phone, page, clock.frame, swiping);
      await followFold(phone, page, clock.frame, { touching: s.touching, swiping });
    }
    const caret = phone ? await measurePhoneCaret(page).catch(() => null) : typing;
    if (!carets.length || JSON.stringify(carets.at(-1)![1]) !== JSON.stringify(caret)) carets.push([clock.frame, caret]);
  }
  await clock.tick();
  if (phone && watch) await Promise.all([followTop(phone, page, clock.frame - 1), followEdges(phone, page, clock.frame - 1), followHistory(phone, clock.frame - 1)]);
  if (s.window) await followWindow(s.window, page, clock.frame - 1, s.events);
  if (s.urls.at(-1)![1] !== page.url()) s.urls.push([clock.frame - 1, page.url()]);
  s.eventLog.frames = clock.frame;
  s.onFrame?.(s.eventLog);
  stopIfGaveUp(page);
  stopIfOutside(s);
  if (clock.frame % EMPTY_CHECK === 0) await stopIfEmpty(s);
}

const EMPTY_CHECK = 10;
const EMPTY_FRAMES = 180;

export function stopIfOutside({ page, take, current, events, eventsBefore }: PerformState) {
  const step = take.steps[current];
  const acting = events.length > eventsBefore;
  const native = watchOf(page).native.find((n) => coversThePage(n, step, take.target.device));
  if (native) throw new TakeError(current, outsideThePage(native, acting ? step : undefined, take.target.device));
}

async function stopIfEmpty(s: PerformState) {
  const broken = await brokenPage(s.page);
  if (!broken || isLoading(s.page)) return void (s.emptySince = undefined);
  s.emptySince ??= s.clock.frame;
  if (s.clock.frame - s.emptySince >= EMPTY_FRAMES) throw new TakeError(s.current, broken);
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

const KEYBOARD_DOWN: Record<Silent, string> = {
  readonly: 'the field in focus is read-only',
  inputmode: `the field in focus asks for no keyboard (inputmode="none"): tap the page's own keys instead`,
  picker: "a date or time field opens Apple's picker, which Take doesn't draw: have the page open with the date already set",
  untapped: 'the page moved the focus there by itself, and Safari keeps the keyboard down until the field is tapped: give the step a "target", or tap the field first',
};

async function keyboardDown(s: PerformState, t: Target | undefined): Promise<string> {
  const field = await fieldInFocus(s.page).catch(() => null);
  if (field?.silent) return KEYBOARD_DOWN[field.silent];
  return t ? `${describe(t)} doesn't take text` : 'no text field has focus';
}

async function keyboardIsUp(s: PerformState, phone: PhoneTrack): Promise<boolean> {
  const field = await fieldInFocus(s.page).catch(() => null);
  return field?.silent === null && (!s.watch || keyboardSettled(phone, field, s.clock.frame));
}

export async function keyboardUp(s: PerformState, phone: PhoneTrack, t: Target | undefined) {
  const give = s.clock.frame + limit(s, PACING.find);
  while (!(await keyboardIsUp(s, phone))) {
    if (s.clock.frame >= give) throw new TakeError(s.current, `the keyboard didn't come up: ${await keyboardDown(s, t)}; on a phone, typing goes into the focused text field`);
    await idle(s);
  }
}
