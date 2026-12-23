import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { serve } from '../examples/demo-app/serve.mjs';
import { record, stagingDir } from '../src/drivers/web/record.ts';
import { run } from '../src/run.ts';
import { validateTake, type Take } from '../src/take/format.ts';
import { mediaTool } from '../src/media-tools.ts';
import { PACING } from '../src/drivers/web/pacing.ts';
import { servePage, validTake, withShortFind } from './fixtures.ts';
import type { ServerResponse } from 'node:http';

let app: { url: string; close: () => Promise<unknown> };
let tmp: string;
before(async () => {
  app = await serve(0);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-record-'));
});
after(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function quickCreate(): Take {
  return validTake({
    version: 0,
    title: 'Quick create',
    target: { kind: 'web', url: app.url, viewport: [800, 600], scale: 1 },
    steps: [
      { do: 'click', target: { role: 'button', name: 'New project' } },
      { do: 'type', target: { label: 'Name' }, text: 'A', cps: 30 },
      { do: 'click', target: { role: 'button', name: 'Create', exact: true }, waitFor: { visible: { role: 'heading', name: 'A', exact: true } } },
    ],
  });
}

test('studio mode captures every frame, on page time', async () => {
  const out = path.join(tmp, 'studio');
  const { capture, events } = await record(quickCreate(), { mode: 'studio', out });
  assert.equal(capture.frames.length, events.frames);
  assert.equal(capture.images, events.frames);
  assert.deepEqual(capture.size, [800, 600]);
  for (const f of capture.frames) assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'capture.json'), 'utf8')), capture);
  const release = events.events.filter((e) => e.type === 'up').at(-1)!.frame;
  const shown = events.steps[2].end + 1;
  assert.ok(Math.abs(shown - release - 42) <= 1, `card appeared ${shown - release} frames after the click`);
});

test('live mode maps real time onto 60 fps frames', async () => {
  const out = path.join(tmp, 'live');
  const { capture, events } = await record(quickCreate(), { mode: 'live', out });
  assert.equal(capture.frames.length, events.frames);
  assert.ok(capture.images > 10 && capture.images <= capture.frames.length);
  for (const f of new Set(capture.frames)) assert.ok(fs.existsSync(path.join(out, f)), f);
});

test('"ready" lets the page load before filming, unfilmed', async () => {
  const r = validateTake({
    version: 0, title: 'Ready', loop: 'none',
    target: { kind: 'web', url: app.url, viewport: [800, 600], scale: 1 },
    ready: { text: '3 projects' },
    steps: [{ do: 'hold', ms: 100 }],
  });
  assert.ok(r.ok);
  assert.deepEqual(r.take.ready, [{ text: '3 projects' }]);
  const { capture } = await record(r.take, { mode: 'studio', out: path.join(tmp, 'ready') });
  assert.equal(capture.frames.length, 6);
  const bad = validateTake({ version: 0, title: 't', target: { kind: 'web', url: app.url }, ready: [], steps: [{ do: 'hold', ms: 100 }] });
  assert.ok(!bad.ok && bad.errors.some((e) => /^ready: give a condition/.test(e)));
  const typo = validateTake({ version: 0, title: 't', target: { kind: 'web', url: app.url }, ready: [{ txt: 'x' }], steps: [{ do: 'hold', ms: 100 }] });
  assert.ok(!typo.ok && typo.errors.some((e) => e.startsWith('ready[0]')));
});

test('the browser\'s own caret is never filmed, and the drawn one keeps the page\'s caret colour', async () => {
  const html = '<!doctype html><body style="margin:40px;background:#fff"><input aria-label="Name" style="font:40px sans-serif;caret-color:rgb(255,0,0);border:1px solid #000">';
  const server = await servePage(html);
  try {
    const caretTake = validTake({
      version: 0, title: 'Caret', loop: 'none',
      target: { kind: 'web', url: server.url, viewport: [480, 320], scale: 1 },
      steps: [{ do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 10 }, { do: 'hold', ms: 800 }],
    });
    const out = path.join(tmp, 'caret');
    const { capture, events } = await record(caretTake, { mode: 'studio', out });
    const carets = events.carets.filter(([, c]) => c);
    assert.ok(carets.length > 0 && carets.every(([, c]) => c!.color === 'rgb(255, 0, 0)'), JSON.stringify(events.carets));
    const from = carets[0][0];
    const rgb = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-start_number', String(from), '-i', path.join(out, 'frames/f%05d.jpg'), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2 ** 30 });
    const [w, h] = capture.size;
    assert.equal(rgb.length, (capture.frames.length - from) * w * h * 3);
    for (let i = 0; i < rgb.length; i += 3)
      assert.ok(!(rgb[i] > 180 && rgb[i + 1] < 90 && rgb[i + 2] < 90), `frame ${from + Math.floor(i / (w * h * 3))} shows the browser's caret`);
  } finally {
    server.close();
  }
});

test('a failed re-record keeps the earlier capture whole, and the capture names its theme', async () => {
  const out = path.join(tmp, 'rerecord');
  await record(quickCreate(), { mode: 'studio', out });
  const before = fs.readFileSync(path.join(out, 'capture.json'), 'utf8');
  assert.equal(JSON.parse(before).theme, 'default');
  const frames = fs.readdirSync(path.join(out, 'frames')).length;
  const broken = validateTake({ version: 0, title: 'Broken', target: { kind: 'web', url: app.url, viewport: [800, 600], scale: 1 }, steps: [{ do: 'click', target: { text: 'Nowhere' } }] });
  assert.ok(broken.ok);
  await assert.rejects(withShortFind(() => record(broken.take, { mode: 'studio', out })), /step 1/);
  assert.equal(fs.readFileSync(path.join(out, 'capture.json'), 'utf8'), before);
  assert.equal(fs.readdirSync(path.join(out, 'frames')).length, frames);
  assert.deepEqual(fs.readdirSync(tmp).filter((f) => f.endsWith('.recording')), [], 'no staging folder left behind');
});

test('a picture that loads while page time stands still is noticed by a page that compares times, as Vue does', async () => {
  const { freezePage, dateMovesAsPicturesLoad } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const server = await servePage((req, res) => {
    if (req.url === '/dot.svg') return void res.writeHead(200, { 'content-type': 'image/svg+xml' }).end('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>');
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>waiting</title><script>
      const listen = (el, heard) => {
        const attached = Date.now();
        el.addEventListener('load', (e) => {
          if (e.seen && e.seen <= attached) return;
          e.seen ??= Date.now();
          heard();
        });
      };
      const img = new Image();
      let started;
      listen(img, () => (started = performance.now()));
      listen(img, () => (document.title = 'noticed, ' + (performance.now() - started) + ' ms of page time'));
      img.src = '/dot.svg';
      document.documentElement.append(img);
    </script>`);
  });
  try {
    const { browser, page } = await openTake(validTake({ version: 0, title: 't', target: { kind: 'web', url: server.url }, steps: [{ do: 'hold', ms: 100 }] }), { prepare: (p) => freezePage(p) });
    try {
      assert.equal(await page.evaluate(dateMovesAsPicturesLoad), true, "Playwright's clock still keeps its time where Take looks for it");
      assert.equal(await page.title(), 'noticed, 0 ms of page time');
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
});

test('a folder records one video at a time, and one that was cut off never blocks the next', async () => {
  const folder = fs.mkdtempSync(path.join(tmp, 'busy-'));
  const [out, file] = [path.join(folder, 'capture'), path.join(folder, 'take.json')];
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  try {
    const theirs = path.join(stagingDir(out), 'events.json');
    fs.mkdirSync(stagingDir(out));
    fs.writeFileSync(path.join(stagingDir(out), 'owner'), String(other.pid));
    fs.writeFileSync(theirs, 'theirs');
    fs.writeFileSync(file, JSON.stringify({ version: 0, title: 'Second', target: { kind: 'web', url: app.url }, steps: [{ do: 'hold', ms: 500 }] }));
    const refused = /another video is being recorded in .*busy-.*wait for it to finish or stop it\. Two videos at once need a folder each/;
    await assert.rejects(record(quickCreate(), { mode: 'studio', out }), refused);
    await assert.rejects(run(file, { noUpdate: true }), refused);
    assert.equal(fs.readFileSync(theirs, 'utf8'), 'theirs', 'the other recording is left alone');
    assert.deepEqual(fs.readdirSync(folder).sort(), ['.capture.recording', 'take.json'], 'nothing else is written next to it');
  } finally {
    other.kill();
    await once(other, 'exit');
  }
  await record(quickCreate(), { mode: 'studio', out });
  assert.deepEqual(fs.readdirSync(folder).sort(), ['capture', 'take.json']);
  assert.ok(!fs.existsSync(path.join(out, 'owner')));
});

test('a studio recording starts the page clock at the real time', async () => {
  const { freezePage } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const before = Date.now();
  const { browser, page } = await openTake(quickCreate(), { prepare: (p) => freezePage(p) });
  try {
    const shown = await page.evaluate(() => Date.now());
    assert.ok(shown >= before - 1000 && shown <= Date.now() + 2000, `page time ${new Date(shown).toISOString()}`);
  } finally {
    await browser.close();
  }
});

test('the frozen clock runs a chain of page timers without the 4 ms clamp', async () => {
  const { freezePage, quickTimerYield } = await import('../src/drivers/web/capture.ts');
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const { browser, page } = await openTake(quickCreate(), { prepare: (p) => freezePage(p) });
  try {
    await page.evaluate(() => {
      const w = window as unknown as { n: number };
      w.n = 0;
      const next = () => ++w.n < 200 && setTimeout(next, 1);
      setTimeout(next, 1);
    });
    const t = performance.now();
    await page.clock.runFor(250);
    const ms = performance.now() - t;
    assert.equal(await page.evaluate(() => (window as unknown as { n: number }).n), 200);
    assert.ok(ms < 400, `200 chained timers took ${Math.round(ms)} ms (clamped they take 800+)`);
    assert.equal(await page.evaluate(quickTimerYield), true);
  } finally {
    await browser.close();
  }
});

test('filming starts once the pictures on screen have loaded, without being asked', async () => {
  const blue = path.join(tmp, 'blue.png');
  execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366ff:s=80x80', '-frames:v', '1', blue]);
  const server = await servePage((req, res) => {
    if (req.url === '/slow.png') return void setTimeout(() => res.writeHead(200, { 'content-type': 'image/png' }).end(fs.readFileSync(blue)), 2500);
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><body style="margin:0"><img alt="" style="position:absolute;left:120px"><script>setTimeout(() => (document.querySelector("img").src = "/slow.png"), 600)</script>');
  });
  try {
    const take = validTake({ version: 0, title: 'Pictures', target: { kind: 'web', url: server.url, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 100 }] });
    const out = path.join(tmp, 'pictures');
    const { capture } = await record(take, { mode: 'studio', out });
    assert.equal(boxLeft(out, { ...capture, frames: capture.frames.slice(0, 1) }), 120);
  } finally {
    await server.close();
  }
});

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

function boxLeft(out: string, capture: { size: [number, number]; frames: string[] }): number {
  const [w, h] = capture.size;
  const rgb = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', path.join(out, capture.frames.at(-1)!), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2 ** 30 });
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 3;
      if (rgb[i] < 90 && rgb[i + 1] > 70 && rgb[i + 1] < 140 && rgb[i + 2] > 200) return x;
    }
  return -1;
}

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
    '/leaves': () => '<!doctype html><h1>Shop</h1><script>setTimeout(() => (location.href = "/never"), 1300)</script>',
    '/spins': () => '<!doctype html><h1>Shop</h1><button onclick="for (const end = Date.now() + 50; Date.now() < end;);">Go</button>',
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
    await assert.rejects(film('leaves', [{ do: 'hold', ms: 1500 }]), /^Error: step 1: the page went to open http.*\/never, and the site sent nothing for 1\.5 s; check that this address opens in a browser$/);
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

test('a link inside an embedded page that opens a new tab stops the take', async () => {
  const site = await servePage((req, res) => {
    const other = site.url.replace('127.0.0.1', 'localhost');
    const pages: Record<string, string> = { '/': `<!doctype html><h1>Shop</h1><iframe src="${other}inside"></iframe>`, '/inside': '<!doctype html><a href="/terms" target="_blank">Terms</a>' };
    res.writeHead(200, { 'content-type': 'text/html' }).end(pages[req.url!] ?? 'Terms');
  });
  try {
    const take = validTake({ version: 0, title: 'Embedded', target: { kind: 'web', url: site.url, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'click', target: { role: 'link', name: 'Terms' } }] });
    await assert.rejects(record(take, { mode: 'studio', out: path.join(tmp, 'embedded-tab') }), /^Error: step 1: link "Terms" opened a new tab \(http:.*\/terms\)\. Take films one page\./);
  } finally {
    await site.close();
  }
});
