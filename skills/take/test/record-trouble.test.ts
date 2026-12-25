import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { record } from '../src/drivers/web/record.ts';
import { PACING } from '../src/drivers/web/pacing.ts';
import { servePage, validTake } from './fixtures.ts';
import { boxLeft } from './record-fixtures.ts';

let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-record-'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('an app that loads itself again while it is filmed is filmed to the end, and the report says when', async () => {
  const page = (reload: string) => `<!doctype html><body style="margin:0"><script>
    const n = +(sessionStorage.n ?? 0) + 1;
    sessionStorage.n = n;
    document.body.insertAdjacentHTML('beforeend', n === 1 ? '<h1>First</h1>' : '<div style="position:absolute;left:200px;top:0;width:60px;height:60px;background:#36f"></div>');
    if (n === 1) ${reload};
  </script>`;
  const byItself = await servePage(page('setTimeout(() => location.reload(), 1700)'));
  const byWorker = await servePage((req, res) => {
    if (req.url === '/sw.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).end("addEventListener('install', () => skipWaiting()); addEventListener('message', (e) => e.waitUntil(clients.claim()));");
    res.writeHead(200, { 'content-type': 'text/html' }).end(page("{ navigator.serviceWorker.register('/sw.js'); navigator.serviceWorker.addEventListener('controllerchange', () => location.reload()); navigator.serviceWorker.ready.then(({ active }) => setTimeout(() => active.postMessage('take over'), 1700)); }"));
  });
  try {
    for (const [name, site] of [['reload', byItself], ['worker', byWorker]] as const) {
      const take = validTake({ version: 0, title: 'Reload', target: { kind: 'web', url: site.url, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 5000 }] });
      const out = path.join(tmp, name);
      const { capture, warnings } = await record(take, { mode: 'studio', out });
      assert.equal(capture.frames.length, 300);
      assert.ok(Math.abs(boxLeft(out, capture) - 200) <= 1, 'the page that came back is in the last frame');
      assert.match(warnings.join(), /^the page loaded itself again \d\.\d s into the video/);
    }
  } finally {
    await byItself.close();
    await byWorker.close();
  }
});

test('an error in a page timer reaches the page as it would in a browser, and is noted while filming goes on', async () => {
  const site = await servePage(`<!doctype html><body style="margin:0"><script>
    const heard = [];
    addEventListener('error', (e) => heard.push(e.message));
    setTimeout(() => null.before, 300);
    setTimeout(() => { throw new Error('mid-take'); }, 1800);
    setTimeout(() => { if (heard.length === 2) document.body.insertAdjacentHTML('beforeend', '<div style="position:absolute;left:200px;top:0;width:60px;height:60px;background:#36f"></div>'); }, 2200);
  </script><h1>Works</h1>`);
  try {
    const take = validTake({ version: 0, title: 'Timers', target: { kind: 'web', url: site.url, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 1500 }] });
    const out = path.join(tmp, 'timers');
    const { capture, events, warnings } = await record(take, { mode: 'studio', out });
    assert.equal(capture.frames.length, 90);
    assert.equal(boxLeft(out, capture), 200, 'the page heard both errors');
    assert.match(warnings.join(), /the app threw an error \("mid-take"\) and went on working/);
    assert.match(events.steps[0].note ?? '', /mid-take/);
  } finally {
    await site.close();
  }
});

test('a page that stops answering ends the take in words, and an embedded one is left as it was', async () => {
  const saved = PACING.unanswered;
  const embedding = (src: string) => `<!doctype html><h1>Shop</h1><iframe src="${src}"></iframe>`;
  const pages: Record<string, (other: string) => string> = {
    '/leaves': () => '<!doctype html><h1>Shop</h1><button onclick="location.href = \'/never\'">Go</button>',
    '/spins': () => '<!doctype html><h1>Shop</h1><button onclick="for (;;);">Go</button>',
    '/embeds': (other) => embedding(`${other}/never`),
    '/embeds-leaver': (other) => embedding(`${other}/leaver`),
    '/leaver': () => '<!doctype html><p>Terms</p><script>setTimeout(() => (location.href = "/never"), 1300)</script>',
  };
  const site = await servePage((req, res) => {
    if (req.url === '/never') return;
    res.writeHead(200, { 'content-type': 'text/html' }).end(pages[req.url!]?.(site.url.slice(0, -1).replace('127.0.0.1', 'localhost')) ?? '');
  });
  const film = (page: string, steps: unknown[]) => {
    PACING.unanswered = { page: 1500, embedded: 1000, script: 1500 };
    return record(validTake({ version: 0, title: 'Silent', target: { kind: 'web', url: site.url + page, viewport: [480, 320], scale: 1 }, loop: 'none', steps }), { mode: 'studio', out: path.join(tmp, `silent-${page}`), failedScreen: path.join(tmp, `silent-${page}-screen`) });
  };
  try {
    await assert.rejects(film('leaves', [{ do: 'click', target: { role: 'button', name: 'Go' } }, { do: 'hold', ms: 500 }]), /^Error: step 1: the page went to open http.*\/never, and the site sent nothing for 1\.5 s; check that this address opens in a browser$/);
    await assert.rejects(film('spins', [{ do: 'click', target: { role: 'button', name: 'Go' } }]), /^Error: step 1: the page stopped answering for 1\.5 s: a script in it never ends/);
    assert.ok(fs.existsSync(path.join(tmp, 'silent-spins-screen', 'screen.png')), 'the screen it stopped on is kept');
    const never = await film('embeds', [{ do: 'hold', ms: 500 }]);
    assert.equal(never.capture.frames.length, 30);
    assert.match(never.warnings.join(), /^the page never finished loading, so Take went on without http:.*\/never: /);
    const left = await film('embeds-leaver', [{ do: 'hold', ms: 1500 }]);
    assert.equal(left.capture.frames.length, 90);
    assert.match(left.warnings.join(), /^a page embedded in this one went to open http:.*\/never and got no answer for 1 s, so it stays as it was/);
  } finally {
    PACING.unanswered = saved;
    await site.close();
  }
});

test('a link inside an embedded page that opens a new tab opens in the whole page', async () => {
  const site = await servePage((req, res) => {
    const other = site.url.replace('127.0.0.1', 'localhost');
    const pages: Record<string, string> = { '/': `<!doctype html><h1>Shop</h1><iframe src="${other}inside"></iframe>`, '/inside': '<!doctype html><a href="/terms" target="_blank">Terms</a>' };
    res.writeHead(200, { 'content-type': 'text/html' }).end(pages[req.url!] ?? 'Terms');
  });
  try {
    const take = validTake({ version: 0, title: 'Embedded', target: { kind: 'web', url: site.url, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'click', target: { role: 'link', name: 'Terms' } }, { do: 'hold', ms: 300 }] });
    const { events } = await record(take, { mode: 'studio', out: path.join(tmp, 'embedded-tab') });
    assert.equal(events.urls!.at(-1)![1], `${site.url.replace('127.0.0.1', 'localhost')}terms`);
  } finally {
    await site.close();
  }
});
