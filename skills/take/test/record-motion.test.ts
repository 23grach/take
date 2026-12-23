import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record } from '../src/drivers/web/record.ts';
import { mediaTool } from '../src/media-tools.ts';
import { servePage, validTake } from './fixtures.ts';
import { boxLeft } from './record-fixtures.ts';
import type { ServerResponse } from 'node:http';

let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-record-'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('a video in the page plays at its true speed in studio mode, and the log says where it was', async () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'video-'));
  execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=30:duration=4', '-c:v', 'libvpx', '-b:v', '200k', path.join(dir, 'v.webm')]);
  const page = '<!doctype html><body style="margin:0"><video src="v.webm" autoplay muted loop style="width:320px;height:240px"></video>'
    + '<script>window.heard = []; for (const t of ["seeking", "seeked", "waiting", "ratechange"]) document.querySelector("video").addEventListener(t, () => heard.push(t));</script>';
  const server = await servePage((req, res) => {
    if (req.url === '/v.webm') {
      const data = fs.readFileSync(path.join(dir, 'v.webm'));
      res.writeHead(200, { 'content-type': 'video/webm', 'content-length': data.length, 'accept-ranges': 'bytes' }).end(data);
    } else res.writeHead(200, { 'content-type': 'text/html' }).end(page);
  });
  const url = server.url;
  try {
    const take = validTake({ version: 0, title: 'Video', target: { kind: 'web', url, viewport: [480, 360], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 1000 }] });
    const { freezePage } = await import('../src/drivers/web/capture.ts');
    const { openTake } = await import('../src/drivers/web/browser.ts');
    const { stepMedia } = await import('../src/drivers/web/media.ts');
    const opened = await openTake(take, { prepare: (p) => freezePage(p) });
    try {
      const p = opened.page;
      for (let i = 0; i < 100 && !(await p.evaluate(() => !document.querySelector('video')!.paused)); i++) await new Promise((res) => setTimeout(res, 50));
      await p.evaluate(() => void ((window as unknown as { heard: string[] }).heard.length = 0));
      const start = (await stepMedia(p, 0), await p.evaluate(() => document.querySelector('video')!.currentTime));
      let boxes;
      for (let f = 0; f < 60; f++) ({ boxes } = await stepMedia(p, Math.round((f + 1) * (1000 / 60)) - Math.round(f * (1000 / 60))));
      const now = await p.evaluate(() => document.querySelector('video')!.currentTime);
      assert.ok(Math.abs(now - start - 1) < 0.07, `60 frames moved the video on ${(now - start).toFixed(3)} s, not 1 s`);
      assert.deepEqual(boxes, [{ x: 0, y: 0, width: 320, height: 240 }]);
      assert.deepEqual(await p.evaluate(() => (window as unknown as { heard: string[] }).heard), []);
    } finally {
      await opened.browser.close();
    }
    const { events } = await record(take, { mode: 'studio', out: path.join(tmp, 'video-capture') });
    assert.deepEqual(events.videos?.find(([, boxes]) => boxes.length)?.[1], [{ x: 0, y: 0, width: 320, height: 240 }]);
  } finally {
    server.close();
  }
});

test('a scroll-driven animation records (it follows the scroll, not page time)', async () => {
  const page = `<!doctype html><style>
    @keyframes grow { from { width: 0 } to { width: 100% } }
    .bar { position: fixed; top: 0; left: 0; height: 8px; background: #36f; animation: grow linear; animation-timeline: scroll(); }
    main { height: 3000px }
  </style><div class="bar"></div><main><h1>Long page</h1></main>`;
  const server = await servePage(page);
  try {
    const url = server.url;
    const take = validTake({ version: 0, title: 'Scroll', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, loop: 'none', steps: [{ do: 'scroll', by: [0, 600] }] });
    const { capture } = await record(take, { mode: 'studio', out: path.join(tmp, 'scroll-driven') });
    assert.ok(capture.frames.length > 10);
  } finally {
    server.close();
  }
});

test('studio mode: idle work gets done, and an animation timed by the page clock starts at once', async () => {
  const page = `<!doctype html><div id="box" style="width:50px;height:50px;background:#36f"></div><script>
    let left = 20;
    const work = (d) => { while (left > 0 && d.timeRemaining() > 0) left--; if (left > 0) requestIdleCallback(work); else document.title = 'idle done'; };
    requestIdleCallback(work);
    window.fade = () => { const a = box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200, fill: 'forwards' }); a.startTime = document.timeline.currentTime + 5000; };
  </script>`;
  const server = await servePage(page);
  const url = server.url;
  const take = validTake({ version: 0, title: 'Idle', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
  const { freezePage, studio } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  let cdp;
  const opened = await openTake(take, { prepare: async (p) => (cdp = await freezePage(p)) });
  try {
    const rec = await studio(opened.page, path.join(tmp, 'idle'), cdp!, [800, 600], 1);
    await opened.page.evaluate(() => (window as unknown as { fade: () => void }).fade());
    for (let i = 0; i < 30; i++) await rec.clock.tick();
    assert.equal(await opened.page.title(), 'idle done');
    assert.equal(await opened.page.evaluate(() => getComputedStyle(document.getElementById('box')!).opacity), '1');
    await rec.finish();
  } finally {
    await opened.browser.close();
    server.close();
  }
});

test('animations in web components and in the site\'s own embedded frames play in step with the page', async () => {
  const fade = `<style>b { display: block; opacity: 0; transition: opacity 0.4s linear } b.on { opacity: 1 }</style><b>panel</b>`;
  const part = `<div class="host"></div><script>document.querySelector('.host').attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(fade)}</script>`;
  const server = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html>${fade}${part}${req.url === '/' ? '<iframe src="/embed"></iframe>' : ''}`));
  const take = validTake({ version: 0, title: 'Parts', target: { kind: 'web', url: server.url, viewport: [800, 600], scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
  const { freezePage, studio } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  let cdp;
  const { browser, page } = await openTake(take, { prepare: async (p) => (cdp = await freezePage(p)) });
  try {
    const rec = await studio(page, path.join(tmp, 'parts'), cdp!, [800, 600], 1);
    const panels = (show: boolean) => page.evaluate((show) => [document, document.querySelector('iframe')!.contentDocument!].flatMap((d) => [d, d.querySelector('.host')!.shadowRoot!]).map((root) => {
      const panel = root.querySelector('b')!;
      if (show) panel.classList.add('on');
      return Number(panel.ownerDocument.defaultView!.getComputedStyle(panel).opacity);
    }), show);
    await panels(true);
    const seen: number[][] = [];
    for (let i = 0; i < 30; i++) {
      await rec.clock.tick();
      seen.push(await panels(false));
    }
    await rec.finish();
    assert.ok(seen.every((now) => new Set(now).size === 1), `all four at the same point on every frame: ${JSON.stringify(seen.find((now) => new Set(now).size > 1))}`);
    assert.ok(seen[12][0] > 0.35 && seen[12][0] < 0.65, `halfway at ${seen[12][0]}`);
    assert.deepEqual(seen.at(-1), [1, 1, 1, 1]);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('SVG animations play in step with the page wherever they are, and one the page has paused stands still', async () => {
  const slide = (id: string, begin = '0s') => `<svg id="${id}" width="400" height="20"><rect width="20" height="20"><animate attributeName="x" from="0" to="300" begin="${begin}" dur="1s" fill="freeze"/></rect></svg>`;
  const part = `<div class="host"></div><script>document.querySelector('.host').attachShadow({ mode: 'open' }).innerHTML = ${JSON.stringify(slide('part'))}</script>`;
  const held = `${slide('held')}<script>held.pauseAnimations(); held.setCurrentTime(0.2)</script>`;
  const server = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html>${req.url === '/' ? `${slide('asked', 'indefinite')}${part}${held}<iframe src="/embed"></iframe>` : slide('embedded', 'indefinite')}`));
  const take = validTake({ version: 0, title: 'Drawings', target: { kind: 'web', url: server.url, viewport: [800, 600], scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
  const { freezePage, studio } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  let cdp;
  const { browser, page } = await openTake(take, { prepare: async (p) => (cdp = await freezePage(p)) });
  try {
    const rec = await studio(page, path.join(tmp, 'drawings'), cdp!, [800, 600], 1);
    const places = (start: boolean) => page.evaluate((start) => {
      const drawings = [document.querySelector('#asked')!, document.querySelector('.host')!.shadowRoot!.querySelector('#part')!, document.querySelector('iframe')!.contentDocument!.querySelector('#embedded')!, document.querySelector('#held')!] as SVGSVGElement[];
      if (start) for (const svg of drawings.slice(0, 3)) svg.querySelector('animate')!.beginElement();
      return drawings.map((svg) => Math.round(svg.querySelector('rect')!.x.animVal.value));
    }, start);
    const startedAt = (await places(true)).at(-1);
    const seen: number[][] = [];
    for (let i = 0; i < 66; i++) {
      await rec.clock.tick();
      seen.push(await places(false));
    }
    await rec.finish();
    for (const [i, now] of seen.entries()) {
      const due = Math.min(300, (i + 1) * 5);
      assert.ok(now.slice(0, 3).every((x) => Math.abs(x - due) <= 1), `frame ${i + 1}: ${now.slice(0, 3).join(', ')} instead of ${due}`);
    }
    assert.ok(startedAt === 60 && seen.every((now) => now[3] === 60), 'the one the page paused stays where the page put it');
  } finally {
    await browser.close();
    await server.close();
  }
});

test('a picture that never finishes downloading holds page time once, not on every frame', async () => {
  const held: ServerResponse[] = [];
  const server = await servePage((req, res) => {
    if (req.url === '/never.png') return void held.push(res.writeHead(200, { 'content-type': 'image/png' }));
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><h1>Page</h1><script>addEventListener("load", () => document.body.insertAdjacentHTML("beforeend", \'<img src="/never.png" width="80" height="80">\'))</script>');
  });
  try {
    const url = server.url;
    const take = validTake({ version: 0, title: 'Never', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 1000 }] });
    const t = performance.now();
    const { capture } = await record(take, { mode: 'studio', out: path.join(tmp, 'never') });
    const s = (performance.now() - t) / 1000;
    assert.equal(capture.frames.length, 60);
    assert.ok(s < 30, `60 frames took ${s.toFixed(0)} s (waiting 3 s a frame would take 180 s)`);
  } finally {
    for (const res of held) res.destroy();
    server.close();
  }
});

test('a view transition records: the page replaced document.timeline, and the transition still finishes', async () => {
  const page = `<!doctype html><style>::view-transition-group(*) { animation-duration: .4s }</style>
    <button style="margin:200px">Go</button><div id="box" style="width:60px;height:60px;background:#36f;view-transition-name:box"></div>
    <div id="banner" style="position:fixed;inset:0;background:#fffe;display:grid;place-items:center"><button onclick="banner.remove()">Reject all</button></div>
    <script>
      Object.defineProperty(document, 'timeline', { value: { currentTime: undefined } });
      setTimeout(() => document.startViewTransition(() => { box.style.marginLeft = '300px'; }), 100);
    </script>`;
  const server = await servePage(page);
  try {
    const url = server.url;
    const take = validTake({
      version: 0, title: 'Transition', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, loop: 'none',
      setup: [{ do: 'click', target: { role: 'button', name: 'Reject all' } }],
      steps: [{ do: 'click', target: { role: 'button', name: 'Go' } }],
    });
    const out = path.join(tmp, 'transition');
    const { capture } = await record(take, { mode: 'studio', out });
    assert.ok(capture.frames.length > 10);
    assert.ok(Math.abs(boxLeft(out, capture) - 308) <= 2, `the box ends at ${boxLeft(out, capture)} px, not 308`);
  } finally {
    server.close();
  }
});

test('a view transition mid-take: recorded again at 60 Hz, or handed back once frames were passed on', async () => {
  const page = `<!doctype html><button onclick="document.startViewTransition(() => box.style.marginLeft = '300px')">Move</button>
    <div id="box" style="width:60px;height:60px;background:#36f;view-transition-name:box"></div>`;
  const server = await servePage(page);
  try {
    const url = server.url;
    const take = validTake({ version: 0, title: 'Move', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, loop: 'none', steps: [{ do: 'click', target: { role: 'button', name: 'Move' } }, { do: 'hold', ms: 500 }] });
    const out = path.join(tmp, 'mid-take');
    const { capture, events } = await record(take, { mode: 'studio', out });
    assert.equal(capture.frames.length, events.frames);
    assert.ok(Math.abs(boxLeft(out, capture) - 308) <= 2, `the box ends at ${boxLeft(out, capture)} px, not 308`);
    const { NeedsFrameLimit } = await import('../src/drivers/web/capture.ts');
    await assert.rejects(record(take, { mode: 'studio', out: path.join(tmp, 'mid-take-2'), onFrame: () => {} }), NeedsFrameLimit);
  } finally {
    server.close();
  }
});

for (const device of ['desktop', 'phone'] as const)
  test(`an animation in a frame from another site keeps page time, however long the frames take to record (${device})`, async () => {
    const inner = '<!doctype html><style>@keyframes go { to { left: 1000px } } #b { position: absolute; left: 0; width: 20px; height: 20px; background: #36f; animation: go 10s linear }</style><div id="b"></div>';
    const server = await servePage((req, res) => {
      const other = `http://localhost:${new URL(server.url).port}/inner`;
      res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/inner' ? inner : `<!doctype html><meta name="viewport" content="width=device-width"><iframe src="${other}" width="300" height="100"></iframe>`);
    });
    const { freezePage, studio } = await import('../src/drivers/web/capture.ts');
    const { openTake } = await import('../src/drivers/web/browser.ts');
    const take = validTake({ version: 0, title: 'Embedded', target: { kind: 'web', url: server.url, device, scale: 1, ...(device === 'phone' ? {} : { viewport: [800, 600] }) }, steps: [{ do: 'hold', ms: 100 }] });
    let cdp;
    const opened = await openTake(take, { prepare: async (p) => (cdp = await freezePage(p)) });
    try {
      const rec = await studio(opened.page, path.join(tmp, `embedded-${device}`), cdp!, take.target.viewport, 1, { mobile: device === 'phone' });
      const left = () => opened.page.frames()[1].evaluate(() => parseFloat(getComputedStyle(document.getElementById('b')!).left));
      await rec.clock.tick();
      const from = await left();
      for (let i = 0; i < 60; i++) {
        await rec.clock.tick();
        await new Promise((r) => setTimeout(r, 30));
      }
      const moved = (await left()) - from;
      assert.ok(Math.abs(moved - 100) < 1, `one second of page time moved the box ${moved.toFixed(1)} px, not 100`);
      await rec.finish();
    } finally {
      await opened.browser.close();
      await server.close();
    }
  });
