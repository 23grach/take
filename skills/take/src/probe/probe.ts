import fs from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { showsNoCursor, type Take } from '../take/format.ts';
import { openTake, untilReady } from '../drivers/web/browser.ts';
import { rehearsePage, type Rehearsal } from './rehearsal-clock.ts';
import { perform, performSetup } from '../drivers/web/driver.ts';
import { noteErrors, watchOf } from '../drivers/web/page-watch.ts';
import { TakeError } from '../drivers/web/take-error.ts';
import { cursorReader, type Cursor } from '../drivers/web/cursor.ts';
import type { Box, EventLog } from '../drivers/web/events.ts';
import { matches } from '../drivers/web/targets.ts';
import { startPoint } from '../drivers/web/pacing.ts';
import { isolate } from '../drivers/web/focus.ts';
import { rootsIn } from '../drivers/web/capture.ts';
import { hideCaret } from '../drivers/web/caret.ts';
import { photograph } from '../drivers/web/safari-window.ts';
import { focusLook, loadTheme } from '../compose/themes.ts';
import { describeStep, timeline, type Script } from './script.ts';
import { pageOutline } from './outline.ts';
import { drawPhones, PHONE_SETTLE, type PhoneStill, type Stood } from './phone-stills.ts';

export interface ProbeShot {
  step: number;
  label: string;
  at: number;
  file: string;
  outline: string;
  pointer: [number, number];
  cursor: Cursor;
  target?: Box;
  waitedFor?: Box;
  error?: string;
  note?: string;
  phone?: PhoneStill;
}

export interface ProbeResult {
  ok: boolean;
  title: string;
  viewport: [number, number];
  shots: ProbeShot[];
  error?: string;
  notes?: string[];
  seconds: number;
  script?: Script;
  visibleWindow?: true;
  phone?: true;
  noCursor?: true;
  focus?: Box;
}

const SETTLE_FRAMES = 90;

async function settle(page: Page, frames: number, advance: () => Promise<void>) {
  const endsSoon = (animations: Animation[]) => animations.some((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
  const moving = () => page.evaluate<boolean>(`(() => { ${rootsIn}; return (${endsSoon})(rootsIn(document).flatMap((root) => root.getAnimations())); })()`).catch(() => false);
  for (let f = 0; f < frames && (await moving()); f++) await advance();
}

const REHEARSAL_SPEED = 2;
const REHEARSAL_QUIET_MS = 3000;

const REHEARSAL_HOLD_MS = 500;

export function rehearsal(take: Take): Take {
  const steps = take.steps.map((s, i) => (s.do === 'hold' && i === 0 && s.ms > REHEARSAL_HOLD_MS ? { ...s, ms: REHEARSAL_HOLD_MS } : s));
  return { ...take, steps };
}

export function clearProbe(out: string) {
  if (!fs.existsSync(out)) return;
  for (const f of fs.readdirSync(out))
    if (/^step-\d+\.(png|phone\.jpg|outline\.yml)$/.test(f) || f === 'probe.json' || f === 'storyboard.jpg') fs.rmSync(path.join(out, f), { force: true });
}

export async function probe(take: Take, out: string, { headed = false, speed = REHEARSAL_SPEED } = {}): Promise<ProbeResult> {
  clearProbe(out);
  fs.mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  let opened;
  let rehearsed: Rehearsal | undefined;
  try {
    opened = await openTake({ ...take, target: { ...take.target, scale: 1 } }, { headed, quietMs: REHEARSAL_QUIET_MS, prepare: async (p) => (rehearsed = await rehearsePage(p, speed)) });
  } catch (e) {
    if (!(e instanceof TakeError)) throw e;
    const result: ProbeResult = { ok: false, title: take.title, viewport: take.target.viewport, shots: [], error: e.message, seconds: +((performance.now() - t0) / 1000).toFixed(1) };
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
    fs.writeFileSync(path.join(out, outline), await pageOutline(page));
    stood.push({ frame: Math.max(0, clock.frame - 1), picture: file });
    shots.push({ step, label, at: +(clock.frame / clock.fps).toFixed(2), file, outline, pointer, cursor: await cursorAt(pointer), ...extra });
  };
  let error: string | undefined;
  let script: Script | undefined;
  let focus: Box | undefined;
  let notes: string[] = [];
  let events: EventLog | undefined;
  const phone = take.target.device === 'phone';
  const stood: Stood[] = [];
  try {
    try {
      if (await performSetup(page, take, timing.clock())) await timing.pause(600);
      await untilReady(page, take.ready, timing.pause);
    } catch (e) {
      if (!(e instanceof TakeError)) throw e;
      error = e.message;
    }
    const look = take.target.focus && !error ? focusLook(take.theme, take.resolution) : undefined;
    if (look) try {
      focus = await isolate(page, take.target.focus!, take.target.viewport, look);
    } catch (e) {
      if (!(e instanceof TakeError)) throw e;
      error = e.message;
    }
    await settle(page, SETTLE_FRAMES, () => timing.pause(1000 / clock.fps));
    const early = noteErrors(page, 0);
    let pointer: [number, number] = startPoint(take.target.viewport, focus);
    if (!phone) await page.mouse.move(...pointer);
    await shoot(0, 'First screen', pointer, error ? { error } : {});
    if (!error) try {
      let beyond = 0;
      const log = await perform(page, rehearsal(take), clock, {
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
          let target: Box | undefined;
          if ('target' in s && s.target && !Array.isArray(s.target)) {
            const { loc, total } = await matches(page, s.target);
            if (total === 1) target = (await loc.boundingBox()) ?? undefined;
          }
          await shoot(log.index + 1, describeStep(s), p, { target, waitedFor: log.waitedFor, ...(log.note ? { note: log.note } : {}) });
        },
      });
      const loopFrames = take.loop === 'none' ? 0 : loadTheme(take.theme).theme.loop.frames;
      script = timeline(take, log.steps, log.frames - beyond, { fps: clock.fps, speed, loopFrames, rehearsed: true });
    } catch (e) {
      if (!(e instanceof TakeError)) throw e;
      error = e.message;
      await shoot(e.step + 1, describeStep(take.steps[e.step]), pointer, { error: e.message.replace(/^step \d+: /, '') });
    }
    notes = [...watchOf(page).notes, ...(early ? [early] : [])];
  } finally {
    await browser.close();
  }
  if (events && phone) await drawPhones({ take, log: events, dir: out, stood }, shots);
  const result: ProbeResult = { ok: !error, title: take.title, viewport: take.target.viewport, shots, ...(notes.length ? { notes } : {}), error, ...(focus ? { focus } : {}), ...(script ? { script } : {}), ...(phone ? { phone: true as const } : {}), ...(showsNoCursor(take) ? { noCursor: true as const } : {}), seconds: +((performance.now() - t0) / 1000).toFixed(1), ...(visible && !headed ? { visibleWindow: true as const } : {}) };
  fs.writeFileSync(path.join(out, 'probe.json'), JSON.stringify(result, null, 1));
  return result;
}
