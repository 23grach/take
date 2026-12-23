import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DOWNLOAD_CHROMIUM, hasChrome } from './browser-binary.ts';
import { inTakeFolder } from './setup-error.ts';

if (hasChrome()) {
  console.log('✓ Take records with your Google Chrome.');
} else {
  console.log('Google Chrome not found: downloading Chromium for Take (once, about 200 MB).');
  const cli = path.join(path.dirname(createRequire(import.meta.url).resolve('playwright/package.json')), 'cli.js');
  const result = spawnSync(process.execPath, [cli, 'install', 'chromium', '--no-shell'], { stdio: 'inherit' });
  if (result.status === 0) {
    console.log('✓ Take records with its own Chromium.');
  } else {
    console.error(`✗ Chromium didn't download. Install Google Chrome, or check the internet connection and run: ${inTakeFolder(DOWNLOAD_CHROMIUM)}`);
    process.exitCode = 1;
  }
}
