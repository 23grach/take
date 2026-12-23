import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type LaunchOptions } from 'playwright-core';
import { inTakeFolder, SetupError } from './setup-error.ts';

const APT = '/usr/bin/apt-get';

export function chromePaths(platform: NodeJS.Platform = process.platform, env = process.env): string[] {
  if (platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  if (platform === 'linux') return ['/opt/google/chrome/chrome'];
  if (platform === 'win32') {
    return [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']]
      .filter((dir): dir is string => !!dir)
      .map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  return [];
}

export function hasChrome(): boolean {
  return chromePaths().some((p) => fs.existsSync(p));
}

export const UNTHROTTLED = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];

export const DOWNLOAD_CHROMIUM = 'npx playwright-core install chromium --no-shell';

export class NoScreen extends SetupError {}

const messageOf = (e: unknown) => String((e as Error)?.message ?? e);
const reason = (message: string) => (/\[err\] (.+)/.exec(message)?.[1] ?? message.split('\n')[0]).trim();

export function launchProblem(chromiumError: unknown, chromeError?: unknown): SetupError {
  const chromium = messageOf(chromiumError);
  const messages = `${messageOf(chromeError)}\n${chromium}`;
  if (/XServer|Missing X server/.test(messages))
    return new NoScreen('this computer has no screen to open a browser window on', 'run the same command on a computer with a screen, or put "xvfb-run -a" in front of it (a virtual screen for Linux, from the package xvfb)');
  const chrome = chromeError ? `Google Chrome is installed but doesn't start (${reason(messageOf(chromeError))})` : "Google Chrome isn't installed";
  if (/Executable doesn.t exist/i.test(chromium))
    return new SetupError(`${chrome}, and Take's own Chromium isn't downloaded`, `${chromeError ? '' : 'install Google Chrome, or '}run: ${inTakeFolder(DOWNLOAD_CHROMIUM)}`);
  if (/missing dependencies|cannot open shared object file/i.test(messages))
    return new SetupError(
      `${chrome}, and Take's own Chromium can't start without system libraries this Linux doesn't have`,
      fs.existsSync(APT) ? `run (it asks for your password): ${inTakeFolder('npx playwright-core install-deps chromium')}` : "install Google Chrome with your system's package manager: it brings the libraries along",
    );
  return new SetupError(`${chrome}, and Take's own Chromium doesn't start (${reason(chromium)})`, `run this to download it again: ${inTakeFolder(`${DOWNLOAD_CHROMIUM} --force`)}`);
}

const chromes = new WeakSet<Browser>();
let chromeFailed = false;

const NO_SPARE_RENDERER = '--disable-features=SpareRendererForSitePerProcess';

export async function launchBrowser(given: LaunchOptions = {}): Promise<Browser> {
  const options = { ...given, args: [...(given.args ?? []), NO_SPARE_RENDERER] };
  let chromeError: unknown;
  if (hasChrome()) {
    try {
      const browser = await chromium.launch({ ...options, channel: 'chrome' });
      chromes.add(browser);
      return browser;
    } catch (e) {
      chromeError = e;
      chromeFailed = true;
    }
  }
  try {
    return await chromium.launch({ ...options, channel: 'chromium' });
  } catch (e) {
    throw launchProblem(e, chromeError);
  }
}

export async function browserLabel(): Promise<string> {
  const browser = await launchBrowser();
  try {
    const version = browser.version();
    if (chromes.has(browser)) return `Google Chrome ${version}`;
    return `Chromium ${version} (Playwright${chromeFailed ? "; Google Chrome is installed but didn't start" : ''})`;
  } finally {
    await browser.close();
  }
}
