import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { ffmpegLabel, ffmpegProblem, OLDEST_FFMPEG, ownFfmpeg } from './media-tools.ts';
import { inTakeFolder } from './setup-error.ts';

const BY_HAND = process.platform === 'darwin' ? 'with: brew install ffmpeg' : "with your system's package manager";

const own = ownFfmpeg();
if (own && ffmpegProblem()) {
  console.log('Downloading ffmpeg for Take (once for all its copies, about 45 MB).');
  const folder = path.dirname(own.file);
  const arriving = `${folder}.${process.pid}`;
  fs.mkdirSync(arriving, { recursive: true });
  const { status } = spawnSync(process.execPath, [own.installer], { cwd: path.dirname(own.installer), stdio: 'inherit', env: { ...process.env, FFMPEG_BIN: path.join(arriving, 'ffmpeg') } });
  if (status === 0) {
    fs.rmSync(folder, { recursive: true, force: true });
    fs.renameSync(arriving, folder);
  } else fs.rmSync(arriving, { recursive: true, force: true });
  if (ffmpegProblem()) {
    console.error(`✗ ffmpeg didn't download. Check the internet connection and run: ${inTakeFolder('node src/install-ffmpeg.ts')}\n  If downloads from github.com are blocked here, install ffmpeg ${OLDEST_FFMPEG} or newer yourself, ${BY_HAND}`);
    process.exit(1);
  }
}

const problem = ffmpegProblem();
if (problem) {
  console.error(`✗ ${problem}`);
  process.exit(1);
}
console.log(`✓ Take makes videos with ffmpeg ${ffmpegLabel()}.`);
