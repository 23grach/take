import fs from 'node:fs';
import path from 'node:path';
import { stageLayout } from '../compose/stage-layout.ts';
import { loadTheme } from '../compose/themes.ts';
import { totalFrames } from '../compose/timeline.ts';
import type { Mode } from '../drivers/web/capture.ts';
import { CAPTURE_FORMAT, type Box, type EventLog } from '../drivers/web/events.ts';
import { readCaptureFiles } from '../drivers/web/record.ts';
import { DEFAULTS } from '../take/format.ts';
import type { TakeFiles } from '../take-files.ts';
import { check, type Finding, type Report, type VideoAreas } from './check.ts';
import { contactSheet } from './contact.ts';
import { checkOpening } from './opening.ts';
import { checkPhone, phoneSheet } from './phone.ts';
import { compareWithRehearsal, STEP_LIMIT, type StepMatch } from './rehearsal.ts';

interface Inspection {
  video: string;
  sheet: string;
  loop: boolean;
  mode: Mode;
  takeFile?: string;
  files?: TakeFiles;
}

type VideoShape = Pick<Report, 'width' | 'height' | 'frames'>;

export interface Filmed {
  log: EventLog;
  frames: string[];
  shows?: Box;
  themeName: string;
  captured: (frame: number) => string;
}

export function filmedFor(capture: string, video: VideoShape): Filmed | undefined {
  const written = path.join(capture, 'capture.json');
  if (!fs.existsSync(written) || JSON.parse(fs.readFileSync(written, 'utf8')).version !== CAPTURE_FORMAT) return undefined;
  const { info, log } = readCaptureFiles(capture);
  const themeName = info.theme ?? DEFAULTS.theme;
  const { theme } = loadTheme(themeName, log.resolution);
  if (totalFrames(log, theme) !== video.frames || stageLayout(log, theme, themeName).output.join() !== `${video.width},${video.height}`) return undefined;
  return { log, frames: info.frames, shows: info.shows, themeName, captured: (f) => path.join(capture, info.frames[Math.min(f, info.frames.length - 1)]) };
}

export async function inspect({ video, sheet, loop, mode, takeFile, files }: Inspection): Promise<Report> {
  const draft = mode === 'live';
  let filmed: Filmed | undefined;
  const report = await check(video, {
    loop,
    draft,
    pageVideos: (shape) => {
      filmed = files && filmedFor(files.capture, shape);
      return filmed && pageVideoAreas(filmed);
    },
  });
  const matches = filmed && !draft ? compareWithRehearsal(filmed, files!.probe, takeFile) : undefined;
  const differs = matches?.filter((m) => m.differs > STEP_LIMIT) ?? [];
  if (filmed && !draft) report.findings.push(rehearsalFinding(matches, differs, files!.probe));
  if (filmed && filmed.log.device !== 'phone' && !filmed.log.noCursor) {
    const covered = filmed.log.covered ?? [];
    report.covered = covered;
    const when = covered.slice(0, 4).map((f) => `${(f / report.fps).toFixed(2)} s`).join(', ');
    report.findings.push({
      name: 'cursor',
      status: covered.length ? 'warn' : 'pass',
      detail: covered.length ? `the cursor covers words at ${when}: look at them on the contact sheet` : 'the cursor stays off the words',
    });
  }
  if (filmed) report.findings.push(...(filmed.log.uninvited ?? []).map((detail): Finding => ({ name: 'on top', status: 'warn', detail })));
  if (filmed) report.findings.push(checkOpening(filmed.log, filmed.captured));
  const phone = filmed?.log.device === 'phone' ? { video, ...filmed } : undefined;
  if (phone) report.findings.push(...checkPhone(phone));
  report.ok = report.findings.every((f) => f.status !== 'fail');
  await contactSheet(report, sheet, { loop, rehearsal: differs, phone: phone && phoneSheet(phone), window: filmed && windowIn(filmed) });
  return report;
}

function windowIn({ log, themeName }: Filmed): Box | undefined {
  const { theme } = loadTheme(themeName, log.resolution);
  if (log.device === 'phone' || log.focus || !theme.window) return undefined;
  const { box, scale } = stageLayout(log, theme, themeName);
  const [x, y, width, height] = [box.left, box.top, box.width, box.height].map((n) => Math.round(n * scale));
  return { x, y, width, height };
}

function rehearsalFinding(matches: StepMatch[] | undefined, differs: StepMatch[], probe: string): Finding {
  const name = 'rehearsal';
  if (!matches)
    return fs.existsSync(path.join(probe, 'probe.json'))
      ? { name, status: 'warn', detail: 'not compared with the rehearsal: the last probe of this take failed, is older than it, or has other steps; probe it again to compare' }
      : { name, status: 'skip', detail: 'not compared: this recording had no rehearsal' };
  if (!differs.length) return { name, status: 'pass', detail: 'every step looks like its rehearsal picture' };
  const steps = differs.map((m) => `${m.step === 0 ? 'the first screen' : `step ${m.step}`} (${(m.frame / 60).toFixed(2)} s) looks different from its rehearsal picture over ${Math.round(m.differs * 100)}% of the page`);
  return { name, status: 'warn', detail: `${steps.join('; ')}: compare them on the contact sheet` };
}

function pageVideoAreas({ log, themeName }: Filmed): VideoAreas | undefined {
  const list = log.videos;
  if (!list?.length) return undefined;
  const { box, scale: z } = stageLayout(log, loadTheme(themeName, log.resolution).theme, themeName);
  return (f) => {
    let i = list.length - 1;
    while (i > 0 && list[i][0] > f) i--;
    if (list[i][0] > f) return [];
    return list[i][1].map((b) => [(box.contentLeft + b.x * box.k) * z, (box.contentTop + b.y * box.k) * z, b.width * box.k * z, b.height * box.k * z]);
  };
}
