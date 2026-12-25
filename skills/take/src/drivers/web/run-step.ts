import { DEFAULTS, type Condition, type Step } from '../../take/format.ts';
import { botCheck, botCheckMessage } from './bot-check.ts';
import { addNote, type StepLog } from './events.ts';
import type { Clock } from './clock.ts';
import type { Point } from './geometry.ts';
import { PACING, frames, typingSchedule } from './pacing.ts';
import { frameInFocus } from './embedded-frames.ts';
import { fieldInFocus } from './phone-field.ts';
import { idle, keyboardUp, tick, wait, type PerformState } from './perform-state.ts';
import { elementAt, focusedElement, withHelpers } from './page-function.ts';
import { clickAt, holding, moveTo } from './pointer.ts';
import { selectText } from './select.ts';
import { noteCover, park } from './surface.ts';
import { scrollToSee } from './bring-into-view.ts';
import { boxOf, click, drag, find, travel } from './reach-target.ts';
import { onScreen, scroll } from './scroll.ts';
import { describe, describeCondition, holds } from './targets.ts';
import { nearMisses } from './near-misses.ts';
import { watchWheel } from './wheel-watch.ts';
import { TakeError } from './take-error.ts';

export function asPressed(key: string): string {
  const parts = key.split('+');
  const last = parts.at(-1)!;
  if (parts.length > 1 && /^[A-Z]$/.test(last) && !parts.slice(0, -1).includes('Shift')) parts[parts.length - 1] = last.toLowerCase();
  return parts.join('+');
}

const nothingToWaitFor = (c: Condition) =>
  'hidden' in c
    ? `${describe(c.hidden)} wasn't on the page when the wait for it to go began, so nothing was waited for: check its name, or wait for what shows instead`
    : `${'text' in c ? `text "${c.text}"` : describe(c.visible)} was on the page before this happened, so nothing was waited for: name something only this brings`;

async function until(s: PerformState, c: Condition, { timeout = DEFAULTS.timeout, held, unfilmed }: { timeout?: number; held: boolean; unfilmed?: Clock }, log: StepLog) {
  const clock = unfilmed ?? s.clock;
  const give = clock.frame + frames(timeout);
  let waited = false;
  while (!(await holds(s.page, c))) {
    if (clock.frame >= give) {
      const sign = await botCheck(s.page);
      const what = `waited ${timeout / 1000} s${unfilmed ? ', off camera,' : ''} for ${describeCondition(c)}`;
      const meant = 'visible' in c ? c.visible : 'text' in c ? c : undefined;
      const other = sign || !meant ? '' : await nearMisses(s.page, meant);
      throw new TakeError(s.current, sign ? botCheckMessage(what, sign) : `${what}${other || '. If the app needs longer, give the step a longer "timeout", in milliseconds'}`);
    }
    waited = true;
    await (unfilmed ? unfilmed.tick(true) : idle(s));
  }
  if (held && !waited) addNote(log, nothingToWaitFor(c));
}

const afterTheText = withHelpers(() => {
  const field = focusedElement();
  if (!field || getSelection()?.toString()) return;
  if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length);
  else getSelection()?.modify('move', 'forward', field instanceof HTMLInputElement ? 'lineboundary' : 'documentboundary');
}, focusedElement);

const listInFocus = withHelpers(() => focusedElement()?.localName === 'select', focusedElement);

async function typeText(s: PerformState, step: Extract<Step, { do: 'type' }>, log: StepLog, length: number | undefined) {
  const { page, clock } = s;
  if (step.target) {
    const loc = await find(s, step.target);
    log.target = await click(s, loc, step.target);
    await frameInFocus(page).then(({ frame }) => frame.evaluate(afterTheText)).catch(() => {});
  }
  if (s.phone) await keyboardUp(s, s.phone, step.target);
  if (step.target) await wait(s, PACING.settle);
  if ((await fieldInFocus(page).catch(() => null)) === null && !(await page.evaluate(listInFocus).catch(() => false)))
    log.note = 'no text field had focus when typing started, so the keys went to the page itself (an app may take them as shortcuts): check the picture, and click or open the field first';
  const f0 = clock.frame;
  const chars = [...step.text].length;
  let cps = s.quick ? PACING.quick.cps : step.cps;
  if (length !== undefined && chars > 1) {
    const room = Math.max(1, length - (s.clock.frame - log.start) - frames(PACING.gap));
    const { min, max } = PACING.fittedTyping;
    cps = Math.min(max, Math.max(min, ((chars - 1) * clock.fps) / room));
  }
  const at = typingSchedule(step.text, cps, clock.fps);
  for (const [i, ch] of [...step.text].entries()) {
    while (clock.frame < f0 + at[i]) await tick(s);
    s.events.push({ frame: clock.frame, type: 'key', key: ch });
    await page.keyboard.type(ch);
  }
  await tick(s);
}

async function pressKey(s: PerformState, { key, times = 1 }: Extract<Step, { do: 'press' }>, left?: () => number) {
  const apart = Math.max(PACING.repeat, left ? left() / times : 0);
  for (let n = 1; n <= times; n++) {
    if (n > 1) await wait(s, apart);
    s.events.push({ frame: s.clock.frame, type: 'key', key });
    await s.page.keyboard.press(asPressed(key)).catch((e: Error) => {
      const unknown = /Unknown key: "([^"]*)"/.exec(e.message)?.[1];
      throw unknown === undefined ? e : new TakeError(s.current, `unknown key "${unknown}" in "${key}"; use the browser's key names, e.g. Meta, Control, Alt, Shift, Enter, Escape`);
    });
  }
  await tick(s);
}

const titleAt = withHelpers(([x, y]: Point) => elementAt(x, y)?.closest('[title]')?.getAttribute('title') ?? '', elementAt);

async function noteTitle(s: PerformState, log: StepLog) {
  const title = await s.page.evaluate(titleAt, s.pointer).catch(() => '');
  if (title) addNote(log, `the browser's own tooltip here ("${title.slice(0, 60)}") is not part of the page, so the video does not show it`);
}

async function scrollStep(s: PerformState, step: Extract<Step, { do: 'scroll' }>, log: StepLog, length: number | undefined) {
  const room = length === undefined ? 0 : Math.max(0, length - (s.clock.frame - log.start) - frames(PACING.gap));
  if ('by' in step) {
    const here = step.with && { place: { at: s.pointer, view: onScreen(s) } };
    const wheelUsed = await watchWheel(s.page);
    const moved = await holding(s, step.with, 'scroll', () => scroll(s, step.by, { room, ...here }));
    const used = await wheelUsed(s.pointer);
    if (!moved && !step.with && !used)
      addNote(log, s.eventLog.focus ? 'nothing scrolled: a component video keeps the page still, and no list in the component scrolls that way' : "the page didn't scroll (it may be locked, e.g. by an open menu, or be shorter than it looks)");
    return;
  }
  const loc = await find(s, step.target);
  const { seen, moved } = await scrollToSee(s, loc, { room, toTop: true });
  if (!seen || seen[2] - seen[0] < 2 || seen[3] - seen[1] < 2) throw new TakeError(s.current, `${describe(step.target)} can't be scrolled into view: nothing that holds it scrolls that far`);
  if (!moved) addNote(log, `nothing scrolled: ${describe(step.target)} is already on screen; scroll "by" a distance to move the page`);
  log.target = await boxOf(s, loc, step.target);
}

export async function runStep(s: PerformState, step: Step, log: StepLog, held: boolean) {
  const length = step.do === 'hold' || step.ms === undefined ? undefined : frames(step.ms);
  const left = length === undefined ? undefined : () => ((length - frames(PACING.gap) - (s.clock.frame - log.start)) * 1000) / s.clock.fps;
  const heldBefore = !!step.waitFor && (await holds(s.page, step.waitFor));
  switch (step.do) {
    case 'click':
      log.target = Array.isArray(step.target) ? await clickAt(s, step.target, step, left) : await click(s, await find(s, step.target), step.target, step, left);
      break;
    case 'hover':
      if (Array.isArray(step.target)) {
        const point = step.target;
        await moveTo(s, async () => point);
      } else log.target = await travel(s, await find(s, step.target), step.target);
      await noteTitle(s, log);
      break;
    case 'drag':
      log.target = await drag(s, step.from, step.to, left);
      break;
    case 'select':
      await selectText(s, step.text);
      break;
    case 'type':
      await typeText(s, step, log, length);
      break;
    case 'press':
      if (s.phone) await keyboardUp(s, s.phone, undefined);
      await pressKey(s, step, left);
      break;
    case 'scroll':
      await scrollStep(s, step, log, length);
      break;
    case 'wait':
      await until(s, step.for, { timeout: step.timeout, held, unfilmed: step.film === false ? s.unfilmed : undefined }, log);
      break;
    case 'hold':
      await park(s, step.ms);
      while (s.clock.frame - log.start < frames(step.ms)) await tick(s);
      break;
    case 'appearance':
      await s.page.emulateMedia({ colorScheme: step.to });
      s.appearances.push([s.clock.frame, step.to]);
      await tick(s);
      break;
  }
  if (step.waitFor) await until(s, step.waitFor, { timeout: step.timeout, held: heldBefore }, log);
  await noteCover(s, log);
}
