import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { servePage } from './fixtures.ts';
import { downloads, fakeChromium, fakeTool, FFMPEG, node, takeInstall } from './setup-fixtures.ts';

let take: ReturnType<typeof takeInstall>;
beforeEach(() => {
  take = takeInstall();
});
afterEach(() => take.remove());

const systemFfmpeg = (body: string) => fakeTool(take.bin, 'ffmpeg', body);
const ownFfmpeg = (body: string) => fakeTool(path.dirname(take.ownFfmpeg), 'ffmpeg', body);
const doctorOn = async (tool: string) => {
  const { out } = await take.run('bin/take', ['doctor']);
  const at = out.split('\n');
  const row = at.findIndex((line) => line.slice(2).startsWith(tool));
  return { line: at[row], fix: /^ +to fix it, (.*)$/.exec(at[row + 1])?.[1] };
};
const installFfmpeg = () => `run: cd "${take.home}" && node src/install-ffmpeg.ts`;
const whole = (res: Parameters<Parameters<typeof downloads>[0]>[0], file: Buffer) => void res.writeHead(200, { 'content-length': file.length }).end(file);

test('an ffmpeg that Take can use is used, whatever its own copy is like', async () => {
  systemFfmpeg(FFMPEG.good);
  ownFfmpeg(FFMPEG.broken);
  assert.deepEqual(await doctorOn('ffmpeg'), { line: '✓ ffmpeg   7.1.1', fix: undefined });
});

for (const [kind, said] of [
  ['old', 'the ffmpeg 4.4.2-0ubuntu0.22.04.1 on this computer is older than the 5.1 Take needs'],
  ['noH264', "the ffmpeg 7.0 on this computer can't make H.264 video"],
  ['broken', "the ffmpeg on this computer doesn't start"],
] as const)
  test(`${said}: Take uses its own copy, or says how to get it`, async () => {
    systemFfmpeg(FFMPEG[kind]);
    assert.deepEqual(await doctorOn('ffmpeg'), { line: `✗ ffmpeg   ${said}`, fix: installFfmpeg() });
    const site = await downloads(whole);
    try {
      const installed = await take.run('src/install-ffmpeg.ts', [], site.env);
      assert.equal(installed.status, 0, installed.out);
      assert.deepEqual(await doctorOn('ffmpeg'), { line: `✓ ffmpeg   6.0 (Take's own copy; ${said})`, fix: undefined });
    } finally {
      site.close();
    }
  });

test('an ffmpeg download cut short is reported, fails the install, and the suggested command repairs it', async () => {
  const cut = await downloads((res, file) => {
    res.writeHead(200, { 'content-length': file.length }).write(file.subarray(0, 40));
    setTimeout(() => res.destroy(), 100);
  });
  try {
    const interrupted = await take.run('src/install-ffmpeg.ts', [], cut.env);
    assert.equal(interrupted.status, 1);
    assert.match(interrupted.out, /✗ ffmpeg didn't download\. Check the internet connection and run: cd ".*" && node src\/install-ffmpeg\.ts/);
  } finally {
    cut.close();
  }
  assert.deepEqual(fs.readdirSync(path.dirname(path.dirname(take.ownFfmpeg))), [], 'nothing is left of it');
  ownFfmpeg(FFMPEG.broken);
  assert.deepEqual(await doctorOn('ffmpeg'), { line: "✗ ffmpeg   Take's own ffmpeg doesn't start", fix: installFfmpeg() });
  const site = await downloads(whole);
  try {
    const repaired = await take.run('src/install-ffmpeg.ts', [], site.env);
    assert.equal(repaired.status, 0, repaired.out);
    assert.match(repaired.out, /✓ Take makes videos with ffmpeg 6\.0 \(Take's own copy\)\.\n$/);
    assert.equal((await doctorOn('ffmpeg')).line, "✓ ffmpeg   6.0 (Take's own copy)");
    const asked = site.asked.length;
    await take.run('src/install-ffmpeg.ts', [], site.env);
    assert.equal(site.asked.length, asked, 'a working copy is not downloaded again');
  } finally {
    site.close();
  }
});

test('a missing package is fixed by installing the packages, not by a download that cannot run', async () => {
  fs.rmSync(path.join(take.home, 'node_modules/ffmpeg-static'));
  assert.deepEqual(await doctorOn('ffmpeg'), { line: "✗ ffmpeg   ffmpeg isn't installed", fix: `run: cd "${take.home}" && npm ci --omit=dev` });
});

test('npm ci gets ffmpeg even when the browser download fails, says which one is missing, and fails', async () => {
  const site = await downloads(whole);
  try {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(take.home, 'package.json'), 'utf8')) as { scripts: { postinstall: string } };
    const r = await take.run(scripts.postinstall.replace(/^node /, ''), [], site.env);
    assert.equal(r.status, 1);
    assert.match(r.out, /✗ Chromium didn't download\. Install Google Chrome, or check the internet connection and run: cd ".*" && npx playwright-core install chromium --no-shell\n/);
    assert.match(r.out, /✓ Take makes videos with ffmpeg 6\.0/);
  } finally {
    site.close();
  }
});

test('an older Node is named before anything else can fail on it, while installing and when running', async () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(take.home, 'package.json'), 'utf8')) as { scripts: { preinstall: string } };
  for (const file of [scripts.preinstall.replace(/^node /, ''), 'bin/take']) {
    const r = await node([path.join(take.home, file), 'doctor'], take.env, 'oldNode');
    assert.equal(r.status, 1);
    assert.equal(r.out, '✗ Take needs Node 24 or newer; this is Node 20.11.0. Install the current LTS from https://nodejs.org, then run this again.\n');
  }
});

const takeFile = (target: object) => {
  const file = path.join(take.home, 'take.json');
  fs.writeFileSync(file, JSON.stringify({ version: 0, title: 't', target: { kind: 'web', ...target }, steps: [{ do: 'hold', ms: 100 }] }));
  return file;
};

test('every command that opens a browser says in one line that there is none, and what to do', async () => {
  systemFfmpeg(FFMPEG.good);
  const site = await servePage('<p>Hi</p>');
  try {
    const file = takeFile({ url: site.url, address: 'boards.app' });
    for (const [command, given] of [['probe', file], ['run', file], ['login', site.url]]) {
      const r = await take.run('bin/take', [command, given]);
      assert.equal(r.status, 1);
      assert.equal(r.out.slice(r.out.indexOf('✗')), `✗ take ${command}: Google Chrome isn't installed, and Take's own Chromium isn't downloaded. To fix it, install Google Chrome, or run: cd "${take.home}" && npx playwright-core install chromium --no-shell\n`);
    }
  } finally {
    await site.close();
  }
});

test('signing in without a screen sends the person to a window they can see, and the login they bring back works', async () => {
  await fakeChromium(take.env, 'echo "Missing X server or \\$DISPLAY" >&2; exit 1');
  const r = await take.run('bin/take', ['login', 'https://ann:s3cret@boards.app/', '--name', 'boards']);
  const saved = path.join(take.env.HOME!, '.take', 'logins', 'boards.json');
  assert.equal(r.status, 1);
  assert.equal(r.out.slice(r.out.indexOf('✗')), `✗ take login: signing in needs a window you can see, and this computer has no screen. To fix it, run "take login https://boards.app/ --name boards" on a computer with a screen, then copy ~/.take/logins/boards.json from there to ${saved} on this one\n`);
  assert.ok(!r.out.includes('s3cret'));
  fs.mkdirSync(path.dirname(saved), { recursive: true });
  fs.writeFileSync(saved, JSON.stringify({ url: 'https://boards.app/', savedAt: '2026-01-01T00:00:00Z', userAgent: 'Chrome', state: { cookies: [], origins: [] } }));
  assert.match((await take.run('bin/take', ['validate', takeFile({ url: 'https://boards.app/', login: 'boards' })])).out, /starts signed in with the saved login "boards"/);
});

test('a command that needs ffmpeg names the problem and the command that fixes it, on one line', async () => {
  systemFfmpeg(FFMPEG.old);
  const video = path.join(take.home, 'clip.mp4');
  fs.writeFileSync(video, '');
  const r = await take.run('bin/take', ['check', video]);
  assert.equal(r.status, 1);
  assert.equal(r.out, `✗ take check: the ffmpeg 4.4.2-0ubuntu0.22.04.1 on this computer is older than the 5.1 Take needs. To fix it, ${installFfmpeg()}\n`);
});
