import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { onPage, showsNoCursor, type Take, type Target } from '../take/format.ts';
import { prepareScreen, videoBoxes } from '../drivers/web/before-filming.ts';
import { openTake } from '../drivers/web/browser.ts';
import { rehearsePage, type Rehearsal } from './rehearsal-clock.ts';
import { perform } from '../drivers/web/driver.ts';
import { noteErrors, notesBesidesErrors, watchOf } from '../drivers/web/page-watch.ts';
import { TakeError } from '../drivers/web/take-error.ts';
import { unfinishedNote, unfinishedWords } from '../drivers/web/unfinished.ts';
import { watchUninvited } from '../drivers/web/uninvited.ts';
import { cursorReader, type Cursor } from '../drivers/web/cursor.ts';
import type { Box, EventLog } from '../drivers/web/events.ts';
import { atOnce, matches } from '../drivers/web/targets.ts';
import { startPoint } from '../drivers/web/pacing.ts';
import { besideComponent, isolate, type Framing } from '../drivers/web/focus.ts';
import { elementAt, holds, parentOf, withHelpers } from '../drivers/web/page-function.ts';
import { rootsIn } from '../drivers/web/roots.ts';
import { hideCaret } from '../drivers/web/caret.ts';
import { photograph } from '../drivers/web/safari-window.ts';
import { focusLook, loadTheme } from '../compose/themes.ts';
import { describeStep, timeline, type Script } from './script.ts';
import { pageOutline } from './outline.ts';
import { stillFilling } from './still-filling.ts';
import { drawPhones, PHONE_SETTLE, type PhoneStill, type Stood } from './phone-stills.ts';

export interface ProbeShot {
  step: number;
  label: string;
  at: number;
  file: string;
  outline: string;
  shown?: string;
  pointer: [number, number];
  cursor: Cursor;
  target?: Box;
  waitedFor?: Box;
  length?: number;
  error?: string;
  note?: string;
  around?: string;
  phone?: PhoneStill;
}

export interface ProbeResult {
  ok: boolean;
  title: string;
  viewport: [number, number];
  shots: ProbeShot[];
  error?: string;
  notes?: string[];
  setup?: { done: number; skipped: number };
  seconds: number;
  script?: Script;
  visibleWindow?: true;
  phone?: true;
  noCursor?: true;
  focus?: Box;
}

const SETTLE_FRAMES = 90;

const endsSoon = withHelpers(() => rootsIn(document).some((root) => root.getAnimations().some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity)), rootsIn);

async function settle(page: Page, frames: number, advance: () => Promise<void>) {
  const moving = () => page.evaluate(endsSoon).catch(() => false);
  for (let f = 0; f < frames && (await moving()); f++) await advance();
}

const REHEARSAL_SPEED = 2;

const REHEARSAL_HOLD_MS = 500;
const SETTLE_AFTER_GROWTH_MS = 600;

export function rehearsal(take: Take): Take {
  const steps = take.steps.map((s, i) => (s.do === 'hold' && i === 0 && s.ms > REHEARSAL_HOLD_MS ? { ...s, ms: REHEARSAL_HOLD_MS } : s));
  return { ...take, steps };
}

function comesAndGoes(el: Element): boolean {
  if (el.closest('button, a, header, nav, [role=button], [role=toolbar]')) return false;
  const { x, y, width, height } = el.getBoundingClientRect();
  const seen = [0.3, 0.7].some((part) => {
    const top = elementAt(x + width * part, y + height / 2);
    return !!top && holds(el, top);
  });
  if (!seen) return false;
  for (let e: Element | null = el; e; e = parentOf(e)) if (getComputedStyle(e).position === 'fixed') return true;
  return false;
}

const messagesShowing = withHelpers(
  () =>
    rootsIn(document)
      .flatMap((root) => [...root.querySelectorAll<HTMLElement>('[role=status], [role=alert], [aria-live=polite], [aria-live=assertive]')])
      .filter((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.offsetWidth > 40 && el.offsetHeight > 10 && comesAndGoes(el))
      .map((el) => el.innerText.trim().split('\n')[0])
      .filter(Boolean),
  rootsIn,
  comesAndGoes,
  elementAt,
  parentOf,
  holds,
);

const lastsIntoTheLoop = (message: string) =>
  `"${message.slice(0, 60)}" came up during the video and still shows at the end, so the loop would fade it into the first picture. If it goes away by itself, put { "do": "wait", "for": { "hidden": { "text": ${JSON.stringify(message.slice(0, 60))} } } } before the closing hold`;

function said(e: unknown): string {
  if (e instanceof TakeError) return e.message;
  throw e;
}

async function standsAt(page: Page, target: Target): Promise<Box | undefined> {
  const { loc, total } = await matches(page, target);
  return total === 1 ? ((await atOnce(loc, (el) => el.boundingBox())) ?? undefined) : undefined;
}

function giveLengths(shots: ProbeShot[], { steps }: Script) {
  for (const shot of shots) if (shot.step) shot.length = steps[shot.step - 1]?.length;
}

export async function probe(take: Take, out: string, { headed = false, speed = REHEARSAL_SPEED } = {}): Promise<ProbeResult> {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  let opened;
  let rehearsed: Rehearsal | undefined;
  try {
    opened = await openTake({ ...take, target: { ...take.target, scale: 1 } }, { headed, prepare: async (p) => (rehearsed = await rehearsePage(p, speed)) });
  } catch (e) {
    const result: ProbeResult = { ok: false, title: take.title, viewport: take.target.viewport, shots: [], error: said(e), seconds: +((performance.now() - t0) / 1000).toFixed(1) };
    fs.writeFileSync(path.join(out, 'probe.json'), JSON.stringify(result, null, 1));
    return result;
  }
  const { browser, page, visible } = opened;
  await hideCaret(page);
  const shots: ProbeShot[] = [];
  const timing = rehearsed!;
  const clock = timing.clock();
  const cursorAt = cursorReader(page);
  const shoot = async (step: number, label: string, pointer: [number, number], extra: Partial<ProbeShot> = {}) => {
    const name = `step-${String(step).padStart(2, '0')}`;
    const file = `${name}.png`;
    const outline = `${name}.outline.yml`;
    fs.writeFileSync(path.join(out, file), await photograph(page, { type: 'png' }));
    const { whole, shown } = await pageOutline(page);
    fs.writeFileSync(path.join(out, outline), whole);
    stood.push({ frame: Math.max(0, clock.frame - 1), picture: file });
    const around = focus && { around: await page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor) };
    shots.push({ step, label, at: +(clock.frame / clock.fps).toFixed(2), file, outline, ...(shown ? { shown } : {}), pointer, cursor: await cursorAt(pointer), ...around, ...extra });
  };
  let error: string | undefined;
  let script: Script | undefined;
  let focus: Framing | undefined;
  let filmed = take;
  let notes: string[] = [];
  let setup: ProbeResult['setup'];
  let events: EventLog | undefined;
  const phone = take.target.device === 'phone';
  const stood: Stood[] = [];
  try {
    try {
      await prepareScreen(page, take, timing.clock(), timing.pause);
    } catch (e) {
      error = said(e);
    }
    const look = take.target.focus && !error ? focusLook(take.theme, take.resolution) : undefined;
    if (look) try {
      focus = await isolate(page, take.target.focus!, take.target.viewport, look, async ([width, height]) => {
        await page.setViewportSize({ width, height });
        await timing.pause(SETTLE_AFTER_GROWTH_MS);
      });
      filmed = onPage(take, focus.viewport);
    } catch (e) {
      error = said(e);
    }
    if (!error && take.setup?.length) {
      const skipped = watchOf(page).skipped.length;
      setup = { done: take.setup.length - skipped, skipped };
    }
    await settle(page, SETTLE_FRAMES, () => timing.pause(1000 / clock.fps));
    const early = noteErrors(page, 0);
    const messages = await page.evaluate(messagesShowing).catch((): string[] => []);
    let pointer: [number, number] = focus ? besideComponent(focus) : startPoint(filmed.target.viewport);
    if (!phone) await page.mouse.move(...pointer);
    await shoot(0, 'First screen', pointer, error ? { error } : {});
    const uninvited = watchUninvited(page, take);
    const [opening, videos] = [await unfinishedWords(page), await videoBoxes(page)];
    if (!error) try {
      await uninvited.look('from the first picture on');
      let beyond = 0;
      const log = await perform(page, rehearsal(filmed), clock, {
        unfilmed: timing.clock(),
        ...(focus ? { focus } : {}),
        watch: phone,
        onFrame: (now) => (events = now),
        onStep: async (log, p, room, next) => {
          pointer = p;
          const last = log.index === take.steps.length - 1;
          const from = clock.frame;
          if (phone) for (let f = 0; f < (last ? PHONE_SETTLE : Math.min(room, PHONE_SETTLE)); f++) await next();
          await settle(page, room - (clock.frame - from), next);
          if (last) await settle(page, SETTLE_FRAMES, () => timing.pause(1000 / clock.fps));
          if (last) beyond = Math.max(0, clock.frame - from - room);
          const s = take.steps[log.index];
          const target = 'target' in s && s.target && !Array.isArray(s.target) ? await standsAt(page, s.target) : undefined;
          const awaited = s.do !== 'wait' ? s.waitFor : s.film === false ? undefined : s.for;
          const waitedFor = awaited && 'visible' in awaited ? await standsAt(page, awaited.visible) : undefined;
          await shoot(log.index + 1, describeStep(s), p, { target, waitedFor, length: (from + room - log.start) / clock.fps, ...(log.note ? { note: log.note } : {}) });
          await uninvited.look(`after step ${log.index + 1}`);
        },
      });
      const loopFrames = take.loop === 'none' ? 0 : loadTheme(take.theme).theme.loop.frames;
      const lasting = loopFrames ? (await page.evaluate(messagesShowing).catch((): string[] => [])).find((message) => !messages.includes(message)) : undefined;
      if (lasting) watchOf(page).notes.push(lastsIntoTheLoop(lasting));
      const unfinished = await unfinishedWords(page);
      if (unfinished && unfinished.words !== opening?.words) watchOf(page).notes.push(unfinishedNote(unfinished, 'last'));
      const filling = take.steps[0].do === 'hold' && !opening ? stillFilling(out, shots[0], shots[1], videos, filmed.target.viewport) : undefined;
      if (filling) watchOf(page).notes.push(filling);
      script = timeline(take, log.steps, log.frames - beyond, { fps: clock.fps, loopFrames });
      giveLengths(shots, script);
    } catch (e) {
      if (!(e instanceof TakeError)) throw e;
      error = e.message;
      await shoot(e.step + 1, describeStep(take.steps[e.step]), pointer, { error: e.message.replace(/^step \d+: /, '') });
    }
    notes = [...uninvited.notes(), ...notesBesidesErrors(page), ...(early ? [early] : [])];
  } finally {
    await browser.close();
  }
  if (events && phone) await drawPhones({ take, log: events, dir: out, stood }, shots);
  const result: ProbeResult = { ok: !error, title: take.title, viewport: filmed.target.viewport, shots, ...(notes.length ? { notes } : {}), ...(setup ? { setup } : {}), error, ...(focus ? { focus: focus.region } : {}), ...(script ? { script } : {}), ...(phone ? { phone: true as const } : {}), ...(showsNoCursor(take) ? { noCursor: true as const } : {}), seconds: +((performance.now() - t0) / 1000).toFixed(1), ...(visible && !headed ? { visibleWindow: true as const } : {}) };
  fs.writeFileSync(path.join(out, 'probe.json'), JSON.stringify(result, null, 1));
  return result;
}
