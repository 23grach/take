import fs from 'node:fs';
import path from 'node:path';
import { previousOf } from './compose/compose.ts';
import type { Mode } from './drivers/web/capture.ts';
import { CAPTURE_FILES } from './drivers/web/record.ts';
import { clearProbe } from './probe/probe.ts';
import { passedSheet } from './probe/storyboard.ts';
import { probeDir } from './take-files.ts';

function removeEmpty(dir: string) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).every((f) => f === '.DS_Store')) fs.rmSync(dir, { recursive: true });
}

export function tidy(takeFile: string, { mode, capture, video }: { mode: Mode; capture: string; video: string }) {
  for (const f of CAPTURE_FILES) fs.rmSync(path.join(capture, f), { recursive: true, force: true });
  removeEmpty(capture);
  fs.rmSync(previousOf(video), { force: true });
  if (mode === 'live') return;
  const probe = probeDir(takeFile);
  clearProbe(probe);
  fs.rmSync(passedSheet(path.join(probe, 'storyboard.jpg')), { force: true });
  removeEmpty(probe);
}
