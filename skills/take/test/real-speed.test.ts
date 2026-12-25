import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { freezePage, runClock } from '../src/drivers/web/capture.ts';
import type { Clock } from '../src/drivers/web/clock.ts';
import { stepMedia } from '../src/drivers/web/media.ts';
import { watchOf } from '../src/drivers/web/page-watch.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { rehearsePage } from '../src/probe/rehearsal-clock.ts';
import { servePage, validTake } from './fixtures.ts';

type Watched = { shown: Record<string, number[]>; scrollEnds: number };

async function filmed(speed: number, site: http.Server, use: (page: Page, clock: Clock) => Promise<void>) {
  await new Promise<void>((done) => site.listen(0, done));
  const { browser, context } = await launch({ viewport: { width: 600, height: 300 } });
  try {
    const page = await context.newPage();
    const rehearsal = await rehearsePage(page, speed);
    await page.goto(`http://localhost:${(site.address() as AddressInfo).port}/`);
    await use(page, rehearsal.clock());
  } finally {
    await browser.close();
    site.closeAllConnections();
    site.close();
  }
}

const SCROLLS = `<!doctype html><style>html { scroll-behavior: smooth } body { margin: 0; height: 4000px } #row { display: flex; overflow: auto; width: 300px; scroll-snap-type: x mandatory } #row div { flex: none; width: 300px; height: 100px; scroll-snap-align: start } #far { position: absolute; top: 1000px }</style>
  <a href="#far">Pricing</a><div id="row"><div>1</div><div>2</div><div>3</div></div><h2 id="far">Pricing</h2><script>scrollEnds = 0; addEventListener('scrollend', () => scrollEnds++, true)</script>`;

test('smooth scrolling takes as long as in Chrome and follows its curve, however slowly the page is filmed', async () => {
  const site = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(SCROLLS));
  await filmed(5, site, async (page, clock) => {
    const at = () => page.evaluate(() => [scrollX, scrollY, document.getElementById('row')!.scrollLeft].map(Math.round));
    const frames = async (what: string, act: () => void) => {
      await page.evaluate(() => (Object.assign(window, { scrollEnds: 0 })));
      await page.evaluate(act);
      const seen: number[][] = [];
      for (let f = 0; f < 45; f++) {
        seen.push(await at());
        await clock.tick();
      }
      assert.equal(await page.evaluate(() => (window as unknown as Watched).scrollEnds), 1, `${what}: the page hears once that the scroll has ended`);
      return seen;
    };
    const near = (what: string, seen: number[], want: Record<number, number>) => {
      for (const [f, y] of Object.entries(want)) assert.ok(Math.abs(seen[Number(f)] - y) <= 25, `${what}, frame ${f}: ${seen[Number(f)]} instead of ${y}`);
    };
    const down = { 1: 0, 5: 53, 9: 419, 13: 732, 21: 940, 33: 1000 };
    const travels = async (what: string, act: () => void, axis: 1 | 2, want: Record<number, number>, from = 0) => {
      const seen = await frames(what, act);
      near(what, seen.map((at) => Math.abs(at[axis] - from)), want);
    };
    await travels('a link in the page', () => document.querySelector('a')!.click(), 1, down);
    assert.equal(await page.evaluate(() => location.hash), '#far');
    await travels('back to the top', () => { document.documentElement.scrollTop = 0; }, 1, down, 1000);
    await travels('scrollTo with the style on the page', () => window.scrollTo(0, 1000), 1, down);
    await travels('an instant one', () => window.scrollTo({ top: 0, behavior: 'instant' }), 1, { 0: 0, 1: 0 });
    await travels('a carousel', () => document.getElementById('row')!.scrollBy({ left: 260, behavior: 'smooth' }), 2, { 1: 0, 6: 165, 10: 263, 19: 300 });
    assert.equal(await page.evaluate(() => getComputedStyle(document.getElementById('row')!).scrollSnapType), 'x mandatory');
    await page.evaluate(() => document.getElementById('row')!.scrollBy({ left: 260, behavior: 'smooth' }));
    for (let f = 0; f < 4; f++) await clock.tick();
    await page.evaluate(() => document.getElementById('row')!.scrollTo({ left: 0, behavior: 'instant' }));
    for (let f = 0; f < 30; f++) await clock.tick();
    assert.equal((await at())[2], 0, 'another scroll takes over');
  });
});

const WORDS = 8;
const GAP = 100;

function wordByWord() {
  const listeners: ((word: string) => void)[] = [];
  const site = http.createServer((req, res) => {
    if (req.url === '/') return void res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><p>Ask anything</p>');
    const events = req.url === '/events';
    res.writeHead(200, { 'content-type': events ? 'text/event-stream' : 'text/plain' }).flushHeaders();
    listeners.push((word) => void (word ? res.write(events ? `data: ${word}\n\n` : word) : res.end()));
  });
  site.on('upgrade', (req, socket) => {
    const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    listeners.push((word) => void (word ? socket.write(Buffer.concat([Buffer.from([0x81, word.length]), Buffer.from(word)])) : socket.end(Buffer.from([0x88, 0]))));
  });
  return { site, listeners, say: (word: string) => listeners.forEach((hear) => hear(word)) };
}

type RealClock = { __pwClock: { controller: { _embedder: { performanceNow(): number } }; builtins: { performance: Performance } } };
type Heard = Watched & { real: number; heard: number };

test('an answer that comes word by word is shown at the speed it came, not at the speed of filming', async () => {
  const { site, listeners, say } = wordByWord();
  await filmed(4, site, async (page, clock) => {
    const isReal = await page.evaluate(() => {
      const { controller, builtins } = (window as unknown as RealClock).__pwClock;
      const [before, read, after] = [builtins.performance.now(), controller._embedder.performanceNow(), builtins.performance.now()];
      return before <= read && read <= Math.ceil(after);
    });
    assert.ok(isReal, 'pauses are measured on the real clock');
    await page.evaluate(() => {
      const shown: Record<string, number[]> = { reader: [], piped: [], events: [], socket: [], whole: [] };
      const w = Object.assign(window as unknown as Heard, { shown, real: 0, heard: 0 });
      (window as unknown as RealClock).__pwClock.controller._embedder.performanceNow = () => (w.heard++, w.real);
      const add = (to: string) => shown[to].push(performance.now());
      void fetch('/words').then(async ({ body }) => {
        const reader = body!.getReader();
        while (!(await reader.read()).done) add('reader');
      });
      void fetch('/words').then(async ({ body }) => {
        const text = body!.pipeThrough(new TextDecoderStream()).getReader();
        while (!(await text.read()).done) add('piped');
      });
      void fetch('/words').then(async (res) => shown.whole.push(res.body ? (await res.text()).length : 0));
      const events = new EventSource('/events');
      events.onmessage = () => add('events');
      events.onerror = () => events.close();
      const socket = new WebSocket(location.origin.replace('http', 'ws'));
      const heard = () => add('socket');
      socket.addEventListener('message', heard);
      socket.addEventListener('close', () => socket.removeEventListener('message', heard));
    });
    while (listeners.length < 5) await new Promise((r) => setTimeout(r, 5));
    for (let i = 0; i < WORDS; i++) {
      await page.evaluate((now) => void Object.assign(window, { real: now }), i * GAP);
      say(`${i}`);
      await page.waitForFunction((times) => (window as unknown as Heard).heard === times, 4 * (i + 1), { polling: 20 });
      await clock.tick();
    }
    say('');
    for (let f = 0; f < 80; f++) await clock.tick();
    await page.waitForFunction(() => (window as unknown as Watched).shown.whole.length, undefined, { polling: 20 });
    const { whole, ...streams } = await page.evaluate(() => (window as unknown as Watched).shown);
    assert.deepEqual(whole, [WORDS], 'an answer read whole is left alone');
    const cameAt = Array.from({ length: WORDS }, (_, i) => i * GAP);
    for (const [how, times] of Object.entries(streams)) assert.deepEqual(times.map((at) => at - times[0]), cameAt, how);
  });
});

test('a live video that runs out of data is waited for once, not on every frame, and goes on when more comes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-live-'));
  const file = path.join(dir, 'live.webm');
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30:duration=4', '-c:v', 'libvpx', '-b:v', '200k', '-g', '30', '-cluster_time_limit', '1000', file]);
  const page = `<!doctype html><video muted></video><script>
    const video = document.querySelector('video');
    const source = new MediaSource();
    video.src = URL.createObjectURL(source);
    source.addEventListener('sourceopen', async () => {
      const buffer = source.addSourceBuffer('video/webm; codecs="vp8"');
      const bytes = new Uint8Array(await (await fetch('/live.webm')).arrayBuffer());
      source.duration = Infinity;
      const third = Math.ceil(bytes.length / 3);
      buffer.appendBuffer(bytes.subarray(0, third));
      buffer.addEventListener('updateend', () => video.play(), { once: true });
      window.more = () => (buffer.appendBuffer(bytes.subarray(third)), buffer);
    });
  </script>`;
  const site = await servePage((req, res) => {
    if (req.url === '/live.webm') res.writeHead(200, { 'content-type': 'video/webm' }).end(fs.readFileSync(file));
    else res.writeHead(200, { 'content-type': 'text/html' }).end(page);
  });
  const take = validTake({ version: 0, title: 'Live', target: { kind: 'web', url: site.url, viewport: [480, 320], scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
  const opened = await openTake(take, { prepare: (p) => freezePage(p) });
  try {
    const { page } = opened;
    await page.waitForFunction(() => !document.querySelector('video')!.paused, undefined, { polling: 50 });
    const at = () => page.evaluate(() => document.querySelector('video')!.currentTime);
    const film = async (frames: number) => {
      const from = performance.now();
      for (let f = 0; f < frames; f++) {
        await runClock(page, 17);
        await stepMedia(page, 17);
      }
      return performance.now() - from;
    };
    const took = await film(180);
    assert.ok(took > 3000 && took < 9000, `180 frames took ${Math.round(took)} ms`);
    assert.equal(watchOf(page).notes.filter((note) => /a video on the page .* had no next picture for 3 s/.test(note)).length, 1);
    const ranDry = await at();
    await page.evaluate(() => new Promise((done) => {
      (window as unknown as { more(): SourceBuffer }).more().addEventListener('updateend', done);
    }));
    await film(60);
    const moved = (await at()) - ranDry;
    assert.ok(Math.abs(moved - 60 * 0.017) < 0.1, `with its data there, 60 frames moved the video on ${moved.toFixed(2)} s`);
  } finally {
    await opened.browser.close();
    await site.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
