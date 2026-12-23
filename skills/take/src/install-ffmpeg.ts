import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bundledPath, OLDEST_FFMPEG, toolLabel, toolProblem } from './media-tools.ts';
import { inTakeFolder } from './setup-error.ts';

const BY_HAND = process.platform === 'darwin' ? 'with: brew install ffmpeg' : "with your system's package manager";

const ffmpeg = bundledPath('ffmpeg');
const ffprobe = bundledPath('ffprobe');
if (ffprobe) fs.chmodSync(ffprobe, 0o755);

if (ffmpeg && toolProblem('ffmpeg')) {
  console.log('Downloading ffmpeg for Take (once, about 45 MB).');
  fs.rmSync(ffmpeg, { force: true });
  spawnSync(process.execPath, ['install.js'], { cwd: path.dirname(ffmpeg), stdio: 'inherit', env: { ...process.env, FFMPEG_BIN: undefined } });
  if (toolProblem('ffmpeg')) {
    console.error(`✗ ffmpeg didn't download. Check the internet connection and run: ${inTakeFolder('node src/install-ffmpeg.ts')}\n  If downloads from github.com are blocked here, install ffmpeg ${OLDEST_FFMPEG} or newer yourself, ${BY_HAND}`);
    process.exit(1);
  }
}

const problem = toolProblem('ffmpeg') ?? toolProblem('ffprobe');
if (problem) {
  console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log(`✓ Take makes videos with ffmpeg ${toolLabel('ffmpeg')}.`);
