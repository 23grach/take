import { spawnSync } from 'node:child_process';
import path from 'node:path';

const scripts = ['install-browser.ts', 'install-ffmpeg.ts'];
const failed = scripts.filter((script) => spawnSync(process.execPath, [path.join(import.meta.dirname, script)], { stdio: 'inherit' }).status !== 0);
if (failed.length) process.exitCode = 1;
