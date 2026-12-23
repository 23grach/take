import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { chromePaths, launchProblem } from '../src/browser-binary.ts';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { servePage, validTake } from './fixtures.ts';
import { fakeChromium, node } from './setup-fixtures.ts';

test('Chromium opens a page and takes a 2x screenshot', async () => {
  const { browser, context } = await launch({ viewport: { width: 320, height: 200 }, scale: 2 });
  try {
    const page = await context.newPage();
    await page.setContent('<button>New project</button>');
    await page.getByRole('button', { name: 'New project' }).click();
    const png = await page.screenshot();
    assert.equal(png.readUInt32BE(16), 640);
    assert.equal(png.readUInt32BE(20), 400);
  } finally {
    await browser.close();
  }
});

const src = (file: string) => JSON.stringify(new URL(`../src/${file}`, import.meta.url).href);

async function withoutChrome(chromiumBody: string | undefined, code: string): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-browsers-'));
  try {
    const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: dir };
    if (chromiumBody) await fakeChromium(env, chromiumBody);
    return (await node(['--input-type=module', '-e', code], env, 'noChrome')).out.trim();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const LAUNCH = `import { launchBrowser } from ${src('browser-binary.ts')}; await launchBrowser().catch((e) => console.log(e.message))`;
const DOWNLOAD = /cd ".*" && npx playwright-core install chromium --no-shell/;

test('a browser that cannot start is named with its own reason and the step that fixes that reason', async () => {
  const none = await withoutChrome(undefined, LAUNCH);
  assert.match(none, /^Google Chrome isn't installed, and Take's own Chromium isn't downloaded\. To fix it, install Google Chrome, or run: /);
  assert.match(none, new RegExp(`${DOWNLOAD.source}$`));

  const libraries = await withoutChrome('echo "chrome: error while loading shared libraries: libnss3.so: cannot open shared object file: No such file or directory" >&2; exit 127', LAUNCH);
  assert.match(libraries, /^Google Chrome isn't installed, and Take's own Chromium can't start without system libraries this Linux doesn't have\. To fix it, /);
  assert.match(libraries, fs.existsSync('/usr/bin/apt-get') ? /npx playwright-core install-deps chromium$/ : /install Google Chrome with your system's package manager/);

  const damaged = await withoutChrome('echo "Library not loaded: Framework" >&2; exit 134', LAUNCH);
  assert.match(damaged, /Take's own Chromium doesn't start \(Library not loaded: Framework\)\. To fix it, run this to download it again: /);
  assert.match(damaged, new RegExp(`${DOWNLOAD.source} --force$`));
});

test('a Google Chrome that is there but does not start is not called missing', () => {
  const chrome = new Error('browserType.launch: Target page, context or browser has been closed\nBrowser logs:\n[pid=7][err] Trace/breakpoint trap');
  const problem = launchProblem(new Error("browserType.launch: Executable doesn't exist at /x/chrome"), chrome);
  assert.equal(problem.problem, "Google Chrome is installed but doesn't start (Trace/breakpoint trap), and Take's own Chromium isn't downloaded");
  assert.match(problem.fix, new RegExp(`^run: ${DOWNLOAD.source}$`));
});

test('a site that refuses the hidden browser on a computer with no screen says so, and what to do', async () => {
  const site = await servePage((_, res) => res.writeHead(403).end('Forbidden'));
  try {
    const real = chromePaths().find((file) => fs.existsSync(file)) ?? chromium.executablePath();
    const take = validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url }, steps: [{ do: 'hold', ms: 100 }] });
    const said = await withoutChrome(
      `case "$*" in *--headless*) exec "${real}" "$@";; esac; echo "Missing X server or \\$DISPLAY" >&2; exit 1`,
      `import { openTake } from ${src('drivers/web/browser.ts')}; await openTake(${JSON.stringify(take)}).catch((e) => console.log(e.message))`,
    );
    assert.equal(said, `opening the app: ${site.url} refuses hidden browsers (error 403), so it needs a visible window, but this computer has no screen to open a browser window on. To fix it, run the same command on a computer with a screen, or put "xvfb-run -a" in front of it (a virtual screen for Linux, from the package xvfb)`);
  } finally {
    await site.close();
  }
});

test('a site sees the language the take asks for, and US English when it asks for none', async () => {
  const asked: (string | undefined)[] = [];
  const site = await servePage((req, res) => {
    if (req.url === '/') asked.push(req.headers['accept-language']);
    res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Hi</p>');
  });
  const seen = async (target: object) => {
    const { browser, page } = await openTake(validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url, ...target }, steps: [{ do: 'hold', ms: 100 }] }));
    try {
      return await page.evaluate(() => ({
        languages: [navigator.language, ...navigator.languages],
        price: (1234.5).toLocaleString(undefined, { style: 'currency', currency: 'EUR' }),
        browser: [navigator.platform, navigator.userAgent, JSON.stringify((navigator as Navigator & { userAgentData?: unknown }).userAgentData)],
      }));
    } finally {
      await browser.close();
    }
  };
  try {
    for (const device of ['desktop', 'phone']) {
      const [plain, german] = [await seen({ device }), await seen({ device, locale: 'de-DE' })];
      assert.deepEqual(plain.languages, ['en-US', 'en-US', 'en']);
      assert.equal(plain.price, '€1,234.50');
      assert.deepEqual(german.languages, ['de-DE', 'de-DE', 'de']);
      assert.equal(german.price, '1.234,50\u00a0€');
      assert.deepEqual(german.browser, plain.browser, 'only the language changes');
    }
    assert.deepEqual(asked, ['en-US,en;q=0.9', 'de-DE,de;q=0.9', 'en-US,en;q=0.9', 'de-DE,de;q=0.9']);
  } finally {
    await site.close();
  }
});
