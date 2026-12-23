import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { serve } from '../examples/demo-app/serve.mjs';
import { openTake } from '../src/drivers/web/browser.ts';
import { readCaptureFiles } from '../src/drivers/web/record.ts';
import { run } from '../src/run.ts';
import { readyTake } from '../src/take/load.ts';
import { filesOf } from '../src/take-files.ts';
import { servePage, withShortFind } from './fixtures.ts';

let app: { url: string; close: () => Promise<unknown> };
let tmp: string;
before(async () => {
  app = await serve(0);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-run-'));
});
after(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function writeTake(name: string, steps: unknown[], url = app.url, loop = 'crossfade-to-start'): string {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${name}.json`);
  fs.writeFileSync(file, JSON.stringify({ version: 0, title: name, target: { kind: 'web', url, viewport: [640, 400], scale: 1 }, steps, loop }));
  return file;
}

test('run goes from a take to a checked MP4 with a contact sheet', async () => {
  const file = writeTake('quick', [
    { do: 'click', target: { role: 'button', name: 'New project' } },
    { do: 'type', target: { label: 'Name' }, text: 'A', cps: 30 },
    { do: 'hold', ms: 300 },
  ]);
  const lines: string[] = [];
  const r = await run(file, { keep: true, log: (l) => lines.push(l) });
  assert.equal(r.error, undefined);
  assert.equal(r.ok, true, JSON.stringify(r.report?.findings));
  const dir = path.dirname(file);
  assert.equal(r.video, path.join(dir, 'quick.mp4'));
  for (const f of ['.take/quick/capture/capture.json', '.take/quick/capture/events.json', '.take/quick/check.jpg', 'quick.mp4'])
    assert.ok(fs.existsSync(path.join(dir, f)), f);
  assert.deepEqual(lines.filter((l) => l.startsWith('✓')).map((l) => l.split(/\s+/)[1]), ['recorded', 'composed', 'checked']);
  assert.ok(lines.some((l) => l.startsWith('⚠ no address')), 'warns that the address bar will be blank');
  assert.equal(r.report?.findings.find((f) => f.name === 'rehearsal')?.status, 'skip', 'nothing to compare with');
});

test('the closing hold is as long as the take says, with the cursor moving aside inside it, and a video that plays once passes a check on its own', async () => {
  const file = writeTake('aside', [{ do: 'click', target: { role: 'button', name: 'New project' } }, { do: 'hold', ms: 800 }], app.url, 'none');
  const r = await run(file, { keep: true });
  assert.equal(r.ok, true, r.error ?? JSON.stringify(r.report?.findings));
  const { log } = readCaptureFiles(r.capture!);
  assert.equal(log.frames - log.steps[1].start, 48);
  const checked = spawnSync(process.execPath, [fileURLToPath(new URL('../bin/take', import.meta.url)), 'check', r.video!], { encoding: 'utf8' });
  assert.equal(checked.status, 0, checked.stdout + checked.stderr);
  assert.doesNotMatch(checked.stdout, /loop seam/);
});

test('a video that passes leaves two files, the take and the video, and a hidden folder with the contact sheet; the new video replaces the old one', async () => {
  const file = writeTake('tidy', [{ do: 'hold', ms: 300 }]);
  const dir = path.dirname(file);
  for (const name of ['notes.txt', 'tidy.mp4', '.take/tidy/probe/step-01.png']) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), 'the old one');
  }
  const r = await run(file);
  assert.equal(r.ok, true, r.error ?? JSON.stringify(r.report?.findings));
  assert.deepEqual((fs.readdirSync(dir, { recursive: true }) as string[]).sort(), ['.take', '.take/.gitignore', '.take/tidy', '.take/tidy/check.jpg', 'notes.txt', 'tidy.json', 'tidy.mp4']);
  assert.ok(fs.statSync(r.video!).size > 1000);
});

test('a phone run also checks what is drawn around the page, and shows it enlarged', async () => {
  const site = await servePage('<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;background:#fff"><header style="position:fixed;top:0;left:0;right:0;height:56px;background:#1f6feb"></header><h1 style="margin-top:90px">Shop</h1>');
  try {
    const dir = path.join(tmp, 'phone');
    fs.mkdirSync(dir);
    const file = path.join(dir, 'take.json');
    fs.writeFileSync(file, JSON.stringify({ version: 0, title: 'Phone', target: { kind: 'web', device: 'phone', url: site.url, scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 300 }] }));
    const r = await run(file);
    assert.equal(r.ok, true, r.error ?? JSON.stringify(r.report?.findings));
    const found = Object.fromEntries(r.report!.findings.map((f) => [f.name, f.status]));
    assert.deepEqual([found.opening, found.strips, found.clock], ['pass', 'pass', 'pass']);
  } finally {
    await site.close();
  }
});

test('run stops with the failing step when the app does not match the take', async () => {
  const file = writeTake('missing', [{ do: 'click', target: { role: 'button', name: 'Delete everything' } }]);
  const r = await withShortFind(() => run(file));
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /^step 1: .*Delete everything/);
  assert.equal(r.video, undefined);
  const failed = filesOf(file).failed;
  assert.match(r.error ?? '', /the screen it stopped on: .*failed\/screen\.png/);
  assert.ok(fs.statSync(path.join(failed, 'screen.png')).size > 1000);
  assert.match(fs.readFileSync(path.join(failed, 'screen.outline.yml'), 'utf8'), /button "New project"/);
});

test('run says so when the app is not running, before opening a browser', async () => {
  const closed = await servePage('');
  await closed.close();
  const r = await run(writeTake('down', [{ do: 'hold', ms: 100 }], closed.url));
  assert.equal(r.error, `nothing answers at ${closed.url}. Is the app running?`);
  assert.ok(r.seconds < 2, `took ${r.seconds} s`);
});

test('a site that hangs up on anything but a browser is left for the browser to open', async () => {
  const picky = await servePage((req, res) => (/Chrome/.test(req.headers['user-agent'] ?? '') ? void res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Hi</p>') : void req.socket.destroy()));
  try {
    const { error, take } = await readyTake(writeTake('picky', [{ do: 'hold', ms: 100 }], picky.url));
    assert.equal(error, undefined);
    const { browser, page } = await openTake(take!);
    assert.equal(await page.locator('p').textContent(), 'Hi');
    await browser.close();
  } finally {
    await picky.close();
  }
});

test('run explains a broken take before opening a browser', async () => {
  const r = await run(writeTake('broken', [{ do: 'clik', target: { text: 'x' } }]));
  assert.match(r.error ?? '', /problem/);
  assert.match(r.error ?? '', /click/);
});

test('run names a missing theme at once, before opening a browser', async () => {
  const file = writeTake('bad-theme', [{ do: 'hold', ms: 100 }]);
  const r = await run(file, { theme: 'defualt' });
  assert.match(r.error ?? '', /no theme "defualt"\. Themes: default/);
  assert.ok(r.seconds < 2, `took ${r.seconds} s`);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['bad-theme.json']);
});
