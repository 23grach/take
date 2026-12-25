import fs from 'node:fs';
import path from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import { onPage, type Take } from '../../take/format.ts';
import { prepareScreen } from './before-filming.ts';
import { openTake } from './browser.ts';
import { UNTHROTTLED } from '../../browser-binary.ts';
import { alignFrameGrid, freezePage, NeedsFrameLimit, picture, studio, type CaptureInfo, type Mode, type Recorder } from './capture.ts';
import { perform } from './driver.ts';
import { pageNotes } from './page-watch.ts';
import { TakeError } from './take-error.ts';
import { watchUninvited } from './uninvited.ts';
import { pageOutline } from '../../probe/outline.ts';
import { wallPacedClock } from './clock.ts';
import { hideCaret } from './caret.ts';
import { CAPTURE_FORMAT, type EventLog } from './events.ts';
import { catchSound, type SoundCatcher } from './sound.ts';
import { isolate } from './focus.ts';
import { photograph } from './safari-window.ts';
import { focusLook } from '../../compose/themes.ts';
import { isRunning } from '../../is-running.ts';
import { PlainError, SetupError } from '../../setup-error.ts';

const WARMUP_MS = 1000;
const SETTLE_AFTER_GROWTH_MS = 600;

interface RecordOptions {
  mode?: Mode;
  out: string;
  headed?: boolean;
  onFrame?: (log: EventLog, frames: number) => void;
  commit?: boolean;
  signal?: AbortSignal;
  unthrottled?: boolean;
  failedScreen?: string;
}

const OWNER = 'owner';

export const stagingDir = (out: string) => path.join(path.dirname(path.resolve(out)), `.${path.basename(path.resolve(out))}.recording`);

export function refuseWhileRecording(out: string) {
  const owner = path.join(stagingDir(out), OWNER);
  const pid = fs.existsSync(owner) ? Number(fs.readFileSync(owner, 'utf8')) : process.pid;
  if (pid !== process.pid && isRunning(pid))
    throw new SetupError(`this take is being recorded right now`, 'wait for it to finish or stop it');
}

function claimStaging(out: string) {
  const staging = stagingDir(out);
  fs.mkdirSync(path.dirname(staging), { recursive: true });
  const claim = fs.mkdtempSync(`${staging}-`);
  fs.writeFileSync(path.join(claim, OWNER), String(process.pid));
  try {
    if (fs.existsSync(staging)) {
      refuseWhileRecording(out);
      discardRecording(out);
    }
    fs.renameSync(claim, staging);
  } finally {
    fs.rmSync(claim, { recursive: true, force: true });
  }
}

export function commitCapture(out: string) {
  const staging = stagingDir(out);
  fs.rmSync(out, { recursive: true, force: true });
  fs.rmSync(path.join(staging, OWNER), { force: true });
  fs.renameSync(staging, out);
}

export const discardRecording = (out: string) => fs.rmSync(stagingDir(out), { recursive: true, force: true });

export function readCaptureFiles(dir: string): { info: CaptureInfo; log: EventLog } {
  const record = 'Record it: take run <take file> --keep';
  const shown = path.relative(process.cwd(), dir);
  if (!fs.existsSync(path.join(dir, 'capture.json'))) throw new PlainError(`there is no recording in ${shown} (a video that passes takes it away). ${record}`);
  let info: CaptureInfo, log: EventLog;
  try {
    info = JSON.parse(fs.readFileSync(path.join(dir, 'capture.json'), 'utf8'));
    log = JSON.parse(fs.readFileSync(path.join(dir, 'events.json'), 'utf8'));
  } catch {
    throw new PlainError(`${shown} is unreadable or half written. ${record}`);
  }
  if (info.version !== CAPTURE_FORMAT || log.version !== CAPTURE_FORMAT) throw new PlainError(`${shown} was recorded by an older version of Take. ${record}`);
  return { info, log };
}

interface Recording {
  capture: CaptureInfo;
  events: EventLog;
  warnings: string[];
}

export async function record(take: Take, { mode = 'studio', out: final, headed = false, onFrame, commit = true, signal, unthrottled = true, failedScreen }: RecordOptions): Promise<Recording> {
  const out = stagingDir(final);
  claimStaging(final);
  try {
    let reported = false;
    const report = onFrame && ((log: EventLog, frames: number) => ((reported = true), onFrame(log, frames)));
    const result = await recordInto(take, { mode, out, headed, onFrame: report, signal, unthrottled, failedScreen }).catch((e) => {
      if (!(e instanceof NeedsFrameLimit) || reported) throw e;
      claimStaging(final);
      return recordInto(take, { mode, out, headed, onFrame: report, signal, unthrottled: false, failedScreen });
    });
    if (commit) commitCapture(final);
    return result;
  } catch (e) {
    discardRecording(final);
    throw e;
  }
}

async function recordInto(asked: Take, { mode, out, headed, onFrame, signal, unthrottled, failedScreen }: Required<Pick<RecordOptions, 'mode' | 'out' | 'headed' | 'unthrottled'>> & Pick<RecordOptions, 'onFrame' | 'signal' | 'failedScreen'>): Promise<Recording> {
  let cdp: CDPSession | undefined;
  const draft = mode === 'live';
  const take = draft && asked.target.device !== 'phone' ? { ...asked, target: { ...asked.target, scale: 1 } } : asked;
  let sound: SoundCatcher | undefined;
  const prepare = async (p: Page) => {
    await hideCaret(p);
    cdp = await freezePage(p, unthrottled);
    if (take.sound) sound = await catchSound(p);
  };
  const { browser, page, visible } = await openTake(take, { headed, args: unthrottled ? UNTHROTTLED : [], prepare });
  const stop = () => void browser.close().catch(() => {});
  signal?.addEventListener('abort', stop, { once: true });
  try {
    signal?.throwIfAborted();
    const recorder: Recorder = await studio(page, out, cdp!, take.target.viewport, take.target.scale, { mobile: take.target.device === 'phone', sound, draft });
    await recorder.warmup(WARMUP_MS);
    const drawn = async (ms: number) => {
      await recorder.warmup(ms);
      await picture(page, photograph(page, { type: 'png', size: [1, 1] }).catch(() => null));
    };
    await prepareScreen(page, take, wallPacedClock(drawn), drawn);
    const look = take.target.focus && focusLook(take.theme, take.resolution);
    const focus = look && (await isolate(page, take.target.focus!, take.target.viewport, look, async (viewport) => {
      await recorder.resize(viewport);
      await recorder.warmup(SETTLE_AFTER_GROWTH_MS);
    }));
    if (focus) await recorder.crop?.(focus.region, look.light.output[0]);
    const filmed = onPage(take, focus?.viewport ?? take.target.viewport);
    const uninvited = watchUninvited(page, take);
    await uninvited.look('from the first picture on');
    await alignFrameGrid(page);
    await sound?.start();
    const t0 = performance.now();
    let reported = Promise.resolve();
    const saved = recorder.saved;
    const events = await perform(page, filmed, recorder.clock, {
      unfilmed: wallPacedClock(drawn),
      ...(focus ? { focus } : {}),
      filmAbove: recorder.filmAbove,
      onFrame: onFrame && saved && ((log) => {
        const n = log.frames;
        reported = reported.then(() => saved(n - 1)).then(() => onFrame(log, n));
      }),
    });
    await reported;
    await uninvited.look('at the end');
    if (uninvited.notes().length) events.uninvited = uninvited.notes();
    const info = await recorder.finish();
    const warnings = [...pageNotes(page), ...((await sound?.finish(out)) ?? [])];
    if (recorder.videos?.length) events.videos = recorder.videos;
    const capture: CaptureInfo = { version: CAPTURE_FORMAT, ...info, size: info.shows && look ? look.light.output : (filmed.target.viewport.map((n) => Math.round(n * take.target.scale)) as [number, number]), theme: take.theme, ...(take.target.appearance ? { appearance: take.target.appearance } : {}), renderSeconds: +((performance.now() - t0) / 1000).toFixed(2), ...(visible && !headed ? { visibleWindow: true as const } : {}) };
    fs.writeFileSync(path.join(out, 'capture.json'), JSON.stringify(capture, null, 1));
    fs.writeFileSync(path.join(out, 'events.json'), JSON.stringify(events));
    return { capture, events, warnings };
  } catch (e) {
    if (e instanceof TakeError && failedScreen) await saveScreen(page, failedScreen);
    throw e;
  } finally {
    await browser.close();
  }
}

export const FAILED_SCREEN = 'screen.png';
export const FAILED_OUTLINE = 'screen.outline.yml';

async function saveScreen(page: Page, folder: string) {
  fs.mkdirSync(folder, { recursive: true });
  const screen = await picture(page, photograph(page, { type: 'png' })).catch(() => null);
  if (screen) fs.writeFileSync(path.join(folder, FAILED_SCREEN), screen);
  fs.writeFileSync(path.join(folder, FAILED_OUTLINE), (await pageOutline(page)).whole);
}
