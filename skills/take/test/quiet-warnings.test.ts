import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openTake } from '../src/drivers/web/browser.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { probe } from '../src/probe/probe.ts';
import { fastClock, servePage, validTake } from './fixtures.ts';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const PAGES: Record<string, string> = {
  '/long': '<div style="height:6000px;background:linear-gradient(#fff,#888)">Long</div>',
  '/map': `<canvas id="map" width="800" height="600" style="position:fixed;inset:0"></canvas><script>map.addEventListener('wheel', (e) => e.preventDefault(), { passive: false })</script>`,
  '/tiles': `<div id="map" style="position:fixed;inset:0"><i>Tile</i></div><script>let z = 1; map.addEventListener('wheel', (e) => { e.preventDefault(); map.firstChild.style.transform = 'scale(' + ++z + ')'; }, { passive: false })</script>`,
  '/locked': `<div style="height:3000px">Page</div><script>addEventListener('wheel', (e) => e.preventDefault(), { passive: false })</script>`,
  '/regions': `<button id="b">Last week</button><button aria-live="polite" id="range">Today</button><p id="hidden" role="status" style="position:fixed;top:0;width:200px;height:20px;clip-path:inset(50%)"></p><p id="flow" role="status">3 rows</p>
    <script>b.onclick = () => { range.textContent = 'Last week'; document.getElementById('hidden').textContent = 'Results loaded'; flow.textContent = '40 rows'; }</script>`,
  '/face': '<h1>Team</h1><img src="/face.gif" width="40" height="40">',
};

let site: Awaited<ReturnType<typeof servePage>>;
let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-quiet-'));
  site = await servePage((req, res) => {
    if (req.url === '/face.gif') return void res.writeHead(200, { 'content-type': 'image/gif' }).end(PNG);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0">${PAGES[req.url!] ?? ''}`);
  });
});
after(async () => {
  await site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const takeOn = (page: string, steps: unknown[], target: object = { viewport: [800, 600] }) => validTake({ version: 0, title: 'Quiet', target: { kind: 'web', url: site.url.slice(0, -1) + page, ...target }, steps });

async function play(page: string, steps: unknown[], target?: object) {
  const take = takeOn(page, steps, target);
  const opened = await openTake(take);
  try {
    return await perform(opened.page, take, fastClock());
  } finally {
    await opened.browser.close();
  }
}

test('a scroll with "ms" lasts exactly that long, on a desktop and a phone', async () => {
  for (const target of [{ viewport: [800, 600] }, { device: 'phone' }])
    for (const ms of [2500, 4000]) {
      const { steps, frames } = await play('/long', [{ do: 'scroll', by: [0, 900], ms }, { do: 'hold', ms: 100 }], target);
      assert.deepEqual([steps[0].note, steps[1].start, frames], [undefined, (ms * 60) / 1000, (ms * 60) / 1000 + 6], `${JSON.stringify(target)} ${ms}`);
    }
});

test('a wheel that zooms a map is not taken for a page that is stuck, and a locked page still is', async () => {
  const wheel = [{ do: 'scroll', by: [0, 300] }];
  assert.equal((await play('/map', wheel)).steps[0].note, undefined);
  assert.equal((await play('/tiles', wheel)).steps[0].note, undefined);
  assert.match((await play('/locked', wheel)).steps[0].note ?? '', /^the page didn't scroll/);
});

test('words that are part of the page, or that nobody sees, are not taken for a message that lasts into the loop', async () => {
  const { ok, notes } = await probe(takeOn('/regions', [{ do: 'click', target: { css: '#b' } }, { do: 'hold', ms: 200 }]), path.join(tmp, 'regions'));
  assert.deepEqual([ok, notes], [true, undefined]);
});

test('a still picture that its site calls a GIF brings no warning', async () => {
  const { ok, notes } = await probe(takeOn('/face', [{ do: 'hold', ms: 200 }]), path.join(tmp, 'face'));
  assert.deepEqual([ok, notes], [true, undefined]);
});
