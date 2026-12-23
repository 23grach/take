import { VISIBLE_NOTE } from './drivers/web/browser.ts';
import fs from 'node:fs';
import path from 'node:path';
import { readyTake } from './take/load.ts';
import { commitCapture, discardRecording, FAILED_OUTLINE, FAILED_SCREEN, record, refuseWhileRecording, stagingDir } from './drivers/web/record.ts';
import { TakeError } from './drivers/web/take-error.ts';
import { NeedsFrameLimit, type Mode } from './drivers/web/capture.ts';
import { compose, following, type ComposeResult } from './compose/compose.ts';
import { ffmpegProblem } from './compose/ffmpeg.ts';
import type { Report } from './check/check.ts';
import { inspect } from './check/inspect.ts';
import { clearWork, filesOf, moveVideo, openWork, videoAt } from './take-files.ts';
import { addressWarning, shownAddress } from './take/address.ts';

interface RunOptions {
  mode?: Mode;
  theme?: string;
  out?: string;
  headed?: boolean;
  keep?: boolean;
  log?: (line: string) => void;
}

interface RunResult {
  ok: boolean;
  error?: string;
  capture?: string;
  video?: string;
  report?: Report;
  sheet?: string;
  seconds: number;
}

export async function run(file: string, { mode = 'studio', theme, out, headed = false, keep = false, log = () => {} }: RunOptions = {}): Promise<RunResult> {
  const t0 = performance.now();
  const elapsed = () => +((performance.now() - t0) / 1000).toFixed(1);
  const stop = (error: string): RunResult => ({ ok: false, error, seconds: elapsed() });

  const { take, error } = await readyTake(file, theme);
  if (!take) return stop(error);
  const problem = ffmpegProblem();
  if (problem) return stop(`take run: ${problem}`);

  const files = filesOf(file, mode);
  const { capture, failed: failedScreen } = files;
  const video = videoAt(out, files);
  openWork(files);
  const unchecked = path.join(files.work, path.basename(video));
  const rel = (p: string) => path.relative(process.cwd(), p) || p;

  log(`"${take.title}": ${take.steps.length} steps, ${mode} mode`);
  const warning = addressWarning(take.target);
  if (warning) log(`⚠ ${warning}`);
  let t = performance.now();
  const lap = () => {
    const s = (performance.now() - t) / 1000;
    t = performance.now();
    return `${s.toFixed(1)} s`;
  };

  refuseWhileRecording(capture);
  for (const old of [failedScreen, unchecked]) fs.rmSync(old, { recursive: true, force: true });
  const options = { capture, out: unchecked, theme: take.theme, appearance: take.target.appearance, address: shownAddress(take.target) };
  let composing: Promise<ComposeResult> | undefined;
  for (let unthrottled = true; ; unthrottled = false) {
    const recording = mode === 'studio' ? following() : undefined;
    composing = recording && compose({ ...options, capture: stagingDir(capture), follow: recording.follow });
    const abort = new AbortController();
    let composeError: unknown;
    let recordFailed = false;
    composing?.catch((e) => {
      if (recordFailed) return;
      composeError = e;
      abort.abort();
    });
    try {
      const { capture: info, events, warnings } = await record(take, { mode, out: capture, headed, onFrame: recording?.frame, commit: !recording, signal: abort.signal, unthrottled, failedScreen });
      recording?.end(events);
      log(`✓ recorded  ${info.frames.length} frames (${(info.frames.length / info.fps).toFixed(2)} s of app) in ${lap()} → ${rel(capture)}`);
      if (info.visibleWindow) log(`⚠ ${VISIBLE_NOTE}`);
      for (const w of warnings) log(`⚠ ${w}`);
      break;
    } catch (e) {
      recordFailed = composeError === undefined;
      recording?.fail(e);
      await composing?.catch(() => {});
      if (composeError !== undefined) throw composeError;
      if (e instanceof NeedsFrameLimit && unthrottled) {
        log(`↻ ${e.message}`);
        continue;
      }
      if (e instanceof TakeError) return { ...stop(e.message + (fs.existsSync(failedScreen) ? `\n  the screen it stopped on: ${rel(path.join(failedScreen, FAILED_SCREEN))}, its outline: ${rel(path.join(failedScreen, FAILED_OUTLINE))}` : '')), capture };
      throw e;
    }
  }

  let composed;
  if (composing) {
    try {
      composed = await composing;
    } catch (e) {
      discardRecording(capture);
      throw e;
    }
    commitCapture(capture);
  } else composed = await compose(options);
  log(`✓ composed  ${composed.size.join('×')}, ${composed.frames} frames (${composed.seconds.toFixed(2)} s of video) in ${lap()}`);
  if (composed.note) log(`⚠ ${composed.note}`);

  const report = await inspect({ video: unchecked, sheet: files.sheet, loop: take.loop !== 'none', mode, takeFile: file, files });
  log(`✓ checked   in ${lap()}`);
  if (!report.ok) return { ok: false, capture, video: unchecked, report, sheet: files.sheet, seconds: elapsed() };
  moveVideo(unchecked, video);
  if (!keep) clearWork(files, mode);
  return { ok: true, capture, video, report: { ...report, file: video }, sheet: files.sheet, seconds: elapsed() };
}
