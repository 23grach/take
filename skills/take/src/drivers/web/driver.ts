import type { CDPSession, Page, Request } from 'playwright-core';
import { shownAddress, shownUrl } from '../../take/address.ts';
import { showsNoCursor, type SetupStep, type Step, type Take, type Target } from '../../take/format.ts';
import { pageSession, type FilmAbove } from './capture.ts';
import type { Clock } from './clock.ts';
import { caretReader } from './caret.ts';
import { cursorReader } from './cursor.ts';
import { addNote, CAPTURE_FORMAT, type EventLog, type StepLog } from './events.ts';
import { besideComponent, cutOff, stopIfLeft, type Framing } from './focus.ts';
import { fillSkipped } from './geometry.ts';
import { besideThePage, coversThePage, shownBefore } from './native-windows.ts';
import { afterError, brokenPage, confirmDuring, noteErrors, watchOf, whyGaveUp } from './page-watch.ts';
import { PACING, frames, startPoint } from './pacing.ts';
import { idle, stopIfOutside, tick, wait, type PerformState } from './perform-state.ts';
import { watchOpening } from './opened.ts';
import { noticeLoading, phoneTrack } from './phone-follow.ts';
import { windowTrack, type WindowTrack } from './window-follow.ts';
import { runStep } from './run-step.ts';
import { describe, holds, matches } from './targets.ts';
import { NotOnPage, TakeError } from './take-error.ts';

const offCameraWait = (s: Step | undefined) => s?.do === 'wait' && s.film === false;

interface PerformOptions {
  onStep?: (log: StepLog, pointer: [number, number], room: number, next: () => Promise<void>) => Promise<void>;
  onFrame?: (log: EventLog) => void;
  watch?: boolean;
  unfilmed?: Clock;
  focus?: Framing;
  filmed?: boolean;
  filmAbove?: FilmAbove;
}

export async function performSetup(page: Page, take: Take, clock: Clock): Promise<boolean> {
  if (!take.setup?.length) return false;
  try {
    await perform(page, { ...take, steps: take.setup, loop: 'none' }, clock, { watch: false, filmed: false });
  } catch (e) {
    if (e instanceof TakeError && e.step >= 0) throw new TakeError(-1, `setup ${e.message}`);
    throw e;
  }
  return true;
}

function startState(page: Page, take: Take, clock: Clock, glass: CDPSession | undefined, frame: WindowTrack | undefined, { onFrame, watch = true, unfilmed, focus, filmed = true, filmAbove }: PerformOptions): PerformState {
  const phone = glass && phoneTrack(glass, { safari: take.target.frame === 'safari', keys: take.target.keyboard ?? true, height: take.target.viewport[1] });
  const s: Omit<PerformState, 'eventLog'> = {
    page,
    take,
    clock,
    unfilmed,
    watch,
    quick: !filmed,
    phone,
    window: frame,
    viewport: take.target.viewport,
    pointer: focus ? besideComponent(focus) : startPoint(take.target.viewport),
    touching: false,
    current: 0,
    path: [],
    events: [],
    steps: [],
    marks: {},
    cursors: [],
    cursorAt: cursorReader(page),
    carets: [],
    caretNow: caretReader(page),
    urls: [[clock.frame, page.url()]],
    appearances: [],
    eventsBefore: 0,
    onFrame,
    filmAbove,
  };
  const eventLog: EventLog = {
    version: CAPTURE_FORMAT,
    title: take.title,
    url: shownUrl(take.target.url),
    address: shownAddress(take.target),
    fps: clock.fps,
    device: take.target.device,
    frame: take.target.frame,
    viewport: take.target.viewport,
    ...(take.resolution ? { resolution: take.resolution } : {}),
    scale: take.target.scale,
    frames: clock.frame,
    pointer: s.path,
    cursors: s.cursors,
    carets: s.carets,
    events: s.events,
    steps: s.steps,
    marks: s.marks,
    loop: take.loop,
    urls: s.urls,
    ...(phone?.keys ? { keyboard: phone.keyboard } : {}),
    ...(phone?.safari ? { tops: phone.tops, above: phone.above, edges: phone.edges, folds: phone.folds, backs: phone.backs } : {}),
    ...(frame ? { edges: frame.edges, history: frame.history } : {}),
    ...(take.steps.some((step) => step.do === 'appearance') ? { appearances: s.appearances } : {}),
    ...(showsNoCursor(take) ? { noCursor: true as const } : {}),
    ...(focus ? { focus: focus.region, ...(focus.tinted ? { tinted: true as const } : {}) } : {}),
  };
  return { ...s, eventLog };
}

const ANSWER_FRAMES = 120;
const OPENS: string[] = ['click', 'hover', 'type', 'press'] satisfies Step['do'][];
const ACTS: string[] = ['click', 'drag', 'press', 'type'] satisfies Step['do'][];

function noteReloads(s: PerformState, filmed: boolean) {
  const { page, clock, take, steps } = s;
  let url = page.url();
  const at: string[] = [];
  const asked = () => ACTS.includes(take.steps[s.current].do) || steps.some((step) => ACTS.includes(step.do) && step.end > clock.frame - ANSWER_FRAMES);
  const onLoad = () => {
    if (filmed && page.url() === url && !asked()) at.push(`${(clock.frame / clock.fps).toFixed(1)} s`);
    url = page.url();
  };
  page.on('domcontentloaded', onLoad);
  return {
    stop: () => {
      page.off('domcontentloaded', onLoad);
      if (at.length) watchOf(page).notes.push(`the page loaded itself again ${at[0]} into the video${at.length > 1 ? `, and ${at.length - 1} more time${at.length > 2 ? 's' : ''} after that` : ', as some apps do on a first visit'}: look at ${at.length > 1 ? 'those moments' : 'that moment'}`);
    },
  };
}

async function appears(s: PerformState, target: Target): Promise<boolean> {
  const give = s.clock.frame + frames(PACING.optional);
  while (!(await matches(s.page, target)).total) {
    if (s.clock.frame >= give) return false;
    await idle(s);
  }
  return true;
}

async function notThere(s: PerformState, step: SetupStep, i: number): Promise<boolean> {
  if (!step.optional || !('target' in step) || Array.isArray(step.target) || !step.target || (await appears(s, step.target))) return false;
  watchOf(s.page).skipped.push(`setup step ${i + 1} was skipped, because ${describe(step.target)} wasn't on the page`);
  return true;
}

async function wentAway(s: PerformState, step: SetupStep, i: number, run: () => Promise<void>): Promise<boolean> {
  try {
    await run();
    return false;
  } catch (e) {
    if (!step.optional || !(e instanceof NotOnPage)) throw e;
    watchOf(s.page).skipped.push(`setup step ${i + 1} was skipped, because what it acts on left the page before Take reached it`);
    return true;
  }
}

export async function perform(page: Page, take: Take, clock: Clock, options: PerformOptions = {}): Promise<EventLog> {
  const glass = take.target.device === 'phone' ? await pageSession(page) : undefined;
  const inWindow = !glass && !options.focus && options.watch !== false;
  const s = startState(page, take, clock, glass, inWindow ? await windowTrack(page, take.target.viewport[1], clock.frame) : undefined, options);
  const onRequest = (request: Request) => s.phone && noticeLoading(s.phone, request);
  page.on('request', onRequest);
  const reloads = noteReloads(s, options.filmed ?? true);
  try {
    return await play(s, options);
  } catch (e) {
    const { native } = watchOf(page);
    const gaveUp = await whyGaveUp(page);
    if (gaveUp) throw new TakeError(s.current, gaveUp);
    if (e instanceof TakeError) throw new TakeError(s.current, native.length ? e.reason : afterError(page, e.reason));
    const badSelector = /while parsing (?:css )?selector "(.*)"/.exec((e as Error).message)?.[1] ?? /: '(.*)' is not a valid selector/.exec((e as Error).message)?.[1];
    throw badSelector === undefined ? e : new TakeError(s.current, `the browser can't read the "css" ${JSON.stringify(badSelector)}: check its brackets and quotes`);
  } finally {
    page.off('request', onRequest);
    reloads.stop();
  }
}

async function play(s: PerformState, options: PerformOptions): Promise<EventLog> {
  const { page, take, clock } = s;
  const watch = watchOf(page);
  for (const early of watch.native.splice(0)) if (coversThePage(early, undefined, take.target.device)) watch.notes.push(shownBefore(early, take.target.device));
  if (!s.phone) await page.mouse.move(...s.pointer);

  let early = false;
  let cut: string | undefined;
  for (const [i, step] of take.steps.entries()) {
    s.current = i;
    s.eventsBefore = s.events.length;
    if (await notThere(s, step, i)) continue;
    const thrownBefore = watch.thrown.length;
    const log: StepLog = { index: i, do: step.do, start: clock.frame, end: clock.frame };
    if (step.mark) {
      log.mark = step.mark;
      s.marks[step.mark] = clock.frame;
    }
    const held = early;
    const next = take.steps[i + 1];
    early = next?.do === 'wait' && (await holds(page, next.for));
    confirmDuring(watch, step, `${options.filmed === false ? 'setup ' : ''}step ${i + 1}`);
    const looks = options.filmed !== false && OPENS.includes(step.do) && step.ms === undefined && !!next && !['hold', 'wait'].includes(next.do);
    const opened = looks ? await watchOpening(page) : undefined;
    if (await wentAway(s, step, i, () => runStep(s, step, log, held))) continue;
    await watch.caughtUp();
    stopIfOutside(s);
    if (options.focus) await stopIfLeft(page, i);
    for (const note of new Set(watch.native.splice(0).map(besideThePage))) if (note) addNote(log, note);
    log.end = Math.max(log.start, clock.frame - 1);
    const length = step.do === 'hold' || step.ms === undefined ? undefined : frames(step.ms);
    if (length !== undefined && clock.frame - log.start > length + 1) {
      addNote(log, `its "ms" gives it ${+(step.ms! / 1000).toFixed(2)} s, and the action itself${step.waitFor || step.do === 'wait' ? ', with waiting for the app,' : ''} takes ${((clock.frame - log.start) / clock.fps).toFixed(2)} s`);
    }
    const error = noteErrors(page, thrownBefore);
    if (error) addNote(log, error);
    s.steps.push(log);
    const gapEnd = length === undefined && step.do !== 'hold' && !offCameraWait(step) && !offCameraWait(take.steps[i + 1]) && i < take.steps.length - 1 ? clock.frame + frames(s.quick ? PACING.quick.gap : PACING.gap) : undefined;
    await options.onStep?.(log, s.pointer, gapEnd !== undefined ? gapEnd - clock.frame : length !== undefined ? Math.max(0, length - (clock.frame - log.start)) : 0, () => tick(s));
    if (length !== undefined) while (clock.frame - log.start < length) await tick(s);
    else if (gapEnd !== undefined) {
      while (clock.frame < gapEnd) await tick(s);
      if (await opened?.()) await wait(s, PACING.look - PACING.gap);
    }
    if (options.focus) {
      const now = await cutOff(page, options.focus, take.target.focus!.room);
      if (now && now !== cut) watch.notes.push(`step ${i + 1}: ${now}`);
      cut = now;
    }
  }
  confirmDuring(watch);
  const broken = await brokenPage(page);
  if (broken) throw new TakeError(take.steps.length - 1, broken);
  fillSkipped(s.path);
  while (s.path.length < clock.frame) s.path.push(s.path.at(-1)!);
  s.eventLog.frames = clock.frame;
  return s.eventLog;
}
