import type { CDPSession, Page } from 'playwright';
import { PHONE, type Appearance, type Take, type Target } from '../../take/format.ts';
import { measureCaret, type Caret } from './caret.ts';
import type { Clock } from './clock.ts';
import { sameCursor, type Cursor, type cursorReader } from './cursor.ts';
import type { Event, EventLog, KeyboardUp, PageTop, StepLog } from './events.ts';
import { fits, round, type Point, type Span } from './geometry.ts';
import { pageChin } from './page-chin.ts';
import { pageTop } from './page-top.ts';
import { PACING, ease, frames } from './pacing.ts';
import { describe } from './targets.ts';
import { KEYBOARD_SLIDE, nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight, type SafariBar } from '../../compose/phone.ts';
import { resizeSafariWindow, safariUnitsSettled } from './safari-window.ts';
import { TakeError } from './take-error.ts';

export interface PerformState {
  page: Page;
  take: Take;
  clock: Clock;
  unfilmed?: Clock;
  watch: boolean;
  phone: boolean;
  glass?: CDPSession;
  viewport: [number, number];
  speed: number;
  pointer: Point;
  touching: boolean;
  current: number;
  waited: number;
  keyboardDisagrees: number;
  reachLift: number | null;
  scrolledForField: number;
  innerHeight: number;
  path: Point[];
  events: Event[];
  steps: StepLog[];
  marks: Record<string, number>;
  cursors: [number, Cursor][];
  cursorAt: ReturnType<typeof cursorReader>;
  carets: [number, Caret | null][];
  keyboard: [number, KeyboardUp | null][];
  tops: [number, PageTop][];
  chins: [number, string | null][];
  bar: SafariBar;
  folds: [number, number][];
  urls: [number, string][];
  appearances: [number, Appearance][];
  pageErrors: string[];
  eventLog: EventLog;
  onFrame?: (log: EventLog) => void;
}

const KEYBOARD_DEBOUNCE = 2;
const ABOVE_KEYBOARD = PHONE.keyboard.top - PHONE.pageTop;

interface FocusedField {
  span: Span;
  previous: boolean;
  next: boolean;
}

export function focusedField(): FocusedField | null {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el) return null;
  const notText = ['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden'];
  const takesText = (e: Element) =>
    e instanceof HTMLElement && ((e.isContentEditable && !e.parentElement?.isContentEditable) || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !notText.includes((e as HTMLInputElement).type)));
  if (!takesText(el)) return null;
  const stop = (e: Element) => (takesText(e) || e.tagName === 'SELECT') && !(e as HTMLInputElement).disabled && !(e as HTMLInputElement).readOnly && e.getClientRects().length > 0;
  const stops: Element[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll('*')) {
      if (stop(e)) stops.push(e);
      if (e.shadowRoot) walk(e.shadowRoot);
    }
  };
  walk(document);
  const i = stops.indexOf(el);
  const r = el.getBoundingClientRect();
  return { span: [r.top, r.bottom], previous: i !== 0, next: i !== stops.length - 1 };
}

export function keyboardLift(field: Span): number {
  return Math.round(Math.min(ABOVE_KEYBOARD, Math.max(0, field[1] + PHONE.keyboard.clearance - ABOVE_KEYBOARD)));
}

interface FieldRoom {
  centre: number;
  up: number;
  down: number;
  bottom: number;
}

function fieldRoom(): FieldRoom | null {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const root = document.scrollingElement!;
  let [up, down, pinned] = [0, 0, false];
  for (let e = el.parentElement; e && e !== root && e !== document.body && !pinned; e = e.parentElement) {
    const style = getComputedStyle(e);
    pinned = style.position === 'fixed';
    if (!/(auto|scroll|overlay)/.test(style.overflowY) || e.scrollHeight <= e.clientHeight) continue;
    up += e.scrollTop;
    down += e.scrollHeight - e.clientHeight - e.scrollTop;
  }
  if (!pinned) [up, down] = [up + root.scrollTop, down + root.scrollHeight - root.clientHeight - root.scrollTop];
  return { centre: (r.top + r.bottom) / 2, up, down: Math.max(0, down), bottom: root.scrollHeight - root.scrollTop };
}

function scrollField(by: number): number {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  const root = document.scrollingElement!;
  const chain: Element[] = [];
  let pinned = false;
  for (let e = el?.parentElement; e && e !== root && e !== document.body && !pinned; e = e.parentElement) {
    const style = getComputedStyle(e);
    pinned = style.position === 'fixed';
    if (/(auto|scroll|overlay)/.test(style.overflowY) && e.scrollHeight > e.clientHeight) chain.push(e);
  }
  if (!pinned) chain.push(root);
  let moved = 0;
  for (const e of chain) {
    const before = e.scrollTop;
    e.scrollTo({ top: before + by - moved, behavior: 'instant' });
    moved += e.scrollTop - before;
  }
  return moved;
}

export async function tick(s: PerformState) {
  const { page, clock, phone, watch, cursors, carets } = s;
  s.path[clock.frame] = [round(s.pointer[0]), round(s.pointer[1])];
  if (watch) {
    const shape = phone ? 'default' : await s.cursorAt(s.pointer).catch((): Cursor => cursors.at(-1)?.[1] ?? 'default');
    if (!sameCursor(cursors.at(-1)?.[1], shape)) cursors.push([clock.frame, shape]);
    const caret = await measureCaret(page).catch(() => null);
    if (!carets.length || JSON.stringify(carets.at(-1)![1]) !== JSON.stringify(caret)) carets.push([clock.frame, caret]);
    if (phone) await followKeyboard(s);
    if (phone) await followFold(s);
  }
  await clock.tick();
  if (phone && watch) await followTop(s, clock.frame - 1);
  if (phone && watch) await followChin(s, clock.frame - 1);
  if (s.urls.at(-1)![1] !== page.url()) s.urls.push([clock.frame - 1, page.url()]);
  s.eventLog.frames = clock.frame;
  s.onFrame?.(s.eventLog);
  if (s.pageErrors.length)
    throw new TakeError(s.current, `the app threw an error: "${s.pageErrors[0]}". Take stops rather than film a broken app; fix the app, or the step that sets it off`);
}

export async function idle(s: PerformState) {
  await tick(s);
  s.waited++;
}

export async function wait(s: PerformState, ms: number) {
  const end = s.clock.frame + frames(ms);
  while (s.clock.frame < end) await tick(s);
}

export const limit = (s: PerformState, ms: number) => frames(ms * s.speed);

export const since = (s: PerformState, start: number) => s.clock.frame - start - s.waited * (1 - 1 / s.speed);

export const keyboardNow = (s: PerformState) => s.keyboard.at(-1)?.[1] ?? null;

export function shown(s: PerformState): Span {
  const vh = s.viewport[1];
  if (!s.phone) return [0, vh];
  const up = keyboardNow(s);
  return up ? [up.lift, up.lift + PHONE.keyboard.top - PHONE.pageTop] : [0, s.innerHeight];
}

async function followFold(s: PerformState) {
  const { frame } = s.clock;
  const top = s.tops.at(-1)?.[1];
  const lastScroll = s.events.findLast((e) => e.type === 'scroll')?.frame ?? -Infinity;
  const opened = keyboardNow(s) ? s.keyboard.findLast(([, up], i) => up && !s.keyboard[i - 1]?.[1])![0] : null;
  if (top && opened !== null) s.bar = frame >= opened + KEYBOARD_SLIDE ? { ...SAFARI_BAR_OPEN, scrollY: top.scrollY } : { ...s.bar, scrollY: top.scrollY, driven: false, slide: null };
  else if (top) s.bar = nextSafariBar(s.bar, { frame, scrollY: top.scrollY, scrollHeight: top.scrollHeight, touching: s.touching, swiping: lastScroll >= frame - 3 });
  const fold = Math.round(s.bar.fold * 1e4) / 1e4;
  if ((s.folds.at(-1)?.[1] ?? 0) !== fold) s.folds.push([frame, fold]);
  const height = safariInnerHeight(fold);
  if (height !== s.innerHeight) {
    s.innerHeight = height;
    await resizeSafariWindow(s.page, height).catch(() => {});
  }
  await safariUnitsSettled(s.page);
}

async function followKeyboard(s: PerformState) {
  const { keyboard, clock } = s;
  const field = await s.page.evaluate(focusedField).catch(() => null);
  const now = keyboardNow(s);
  if (field !== null && now) {
    const arrows = { previous: field.previous, next: field.next };
    if (s.reachLift === null) {
      const opening = keyboard.at(-1)!;
      const k = clock.frame - opening[0] + 1;
      const [top, bottom] = field.span;
      if (!keyboard.at(-2)?.[1] && k <= KEYBOARD_SLIDE) opening[1] = { ...arrows, lift: await centreField(s, k) };
      else if (!fits(top, bottom - top, [now.lift, now.lift + ABOVE_KEYBOARD])) keyboard.push([clock.frame, { ...arrows, lift: keyboardLift(field.span) }]);
    }
    const last = keyboard.at(-1)!;
    if (last[1] && (last[1].previous !== arrows.previous || last[1].next !== arrows.next)) {
      if (last[0] === clock.frame) last[1] = { ...last[1], ...arrows };
      else keyboard.push([clock.frame, { ...last[1], ...arrows }]);
    }
  }
  if ((field !== null) === !!now) return void (s.keyboardDisagrees = 0);
  if (++s.keyboardDisagrees < KEYBOARD_DEBOUNCE) return;
  s.keyboardDisagrees = 0;
  s.reachLift = null;
  s.scrolledForField = 0;
  keyboard.push([clock.frame, field === null ? null : { previous: field.previous, next: field.next, lift: await centreField(s, 1) }]);
}

async function centreField(s: PerformState, k: number): Promise<number> {
  const room = await s.page.evaluate(fieldRoom).catch(() => null);
  if (!room) return 0;
  const wanted = room.centre - ABOVE_KEYBOARD / 2;
  const scrolls = Math.min(room.down, Math.max(-room.up, wanted));
  const goal = s.scrolledForField + scrolls;
  s.scrolledForField += await s.page.evaluate(scrollField, goal * ease(k / KEYBOARD_SLIDE) - s.scrolledForField).catch(() => 0);
  const tail = room.bottom - Math.max(0, scrolls) - ABOVE_KEYBOARD;
  return Math.round(Math.max(0, Math.min(wanted - scrolls, tail)));
}

async function followChin(s: PerformState, frame: number) {
  const previous = s.chins.at(-1);
  const now = await s.page.evaluate(pageChin).catch(() => previous?.[1] ?? null);
  if (!previous || now !== previous[1]) s.chins.push([frame, now]);
}

async function followTop(s: PerformState, frame: number) {
  const last = s.tops.at(-1)?.[1];
  const now = await s.page.evaluate(pageTop).catch(() => last);
  if (now && JSON.stringify(now) !== JSON.stringify(last)) s.tops.push([frame, now]);
}

export async function keyboardUp(s: PerformState, t: Target | undefined) {
  const give = s.clock.frame + limit(s, PACING.find);
  const slide = frames(PHONE.keyboard.slide);
  for (;;) {
    const opened = s.keyboard.findLast(([, up], i) => up && !s.keyboard[i - 1]?.[1]);
    if (keyboardNow(s) && opened && s.clock.frame >= opened[0] + slide) return;
    if (s.clock.frame >= give)
      throw new TakeError(s.current, `the keyboard didn't come up: ${t ? `${describe(t)} doesn't take text` : 'no text field has focus'}; on a phone, typing goes into the focused text field`);
    await idle(s);
  }
}
