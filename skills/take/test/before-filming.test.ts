import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { record } from '../src/drivers/web/record.ts';
import { rawPictures } from '../src/media-tools.ts';
import { servePage, validTake, type TestSite } from './fixtures.ts';
import { boxLeft } from './record-fixtures.ts';

const BOX = 'position:absolute;top:0;width:60px;height:60px;background:#36f';
const PAGES: Record<string, string> = {
  '/consent': `<h1>Before you continue</h1><button onclick="reject()">Reject all</button><script>
    const reject = () => {
      document.body.innerHTML = '<div style="${BOX};left:20px"></div>';
      fetch('/save').then(() => (location.href = '/app'));
    };
  </script>`,
  '/app': `<div style="${BOX};left:200px"></div>`,
  '/dialog': `<style>#veil { position: fixed; inset: 0; background: #888; transition: opacity 1.2s } #veil.gone { opacity: 0; pointer-events: none }</style>
    <div style="${BOX};left:200px"></div><div id="veil"><button onclick="veil.className = 'gone'">Reject all</button></div>`,
  '/moves': `<style>@keyframes go { to { transform: translateX(300px) } } .bar { height: 300px; width: 100px; background: #000; animation: go 1s linear infinite alternate }</style><div class="bar"></div>`,
};
const SLOW: Record<string, number> = { '/save': 900, '/app': 700 };

let site: TestSite;
let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-before-'));
  site = await servePage((req, res) => void setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><body style="margin:0">${PAGES[req.url!] ?? ''}`), SLOW[req.url!] ?? 0));
});
after(async () => {
  await site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function firstPicture(page: string, setup?: unknown[]) {
  const out = path.join(tmp, page);
  const take = validTake({ version: 0, title: page, target: { kind: 'web', url: site.url + page, viewport: [480, 320], scale: 1 }, ...(setup ? { setup } : {}), loop: 'none', steps: [{ do: 'hold', ms: 100 }] });
  const { capture } = await record(take, { out });
  const [corner] = rawPictures(path.join(out, capture.frames[0]), 'crop=1:1:470:310:exact=1,format=gray');
  return { boxAt: boxLeft(out, { ...capture, frames: capture.frames.slice(0, 1) }), corner, frames: capture.frames.length };
}

const reject = [{ do: 'click', target: { role: 'button', name: 'Reject all' } }];

test('a video opens on the page that a refused cookie window leads to, not on the window or its spinner', async () => {
  assert.equal((await firstPicture('consent', reject)).boxAt, 200);
});

test('a video opens once a closing window has faded away', async () => {
  const { boxAt, corner } = await firstPicture('dialog', reject);
  assert.deepEqual([boxAt, corner], [200, 255]);
});

test('a page that never stops moving is filmed all the same', async () => {
  assert.equal((await firstPicture('moves')).frames, 6);
});
