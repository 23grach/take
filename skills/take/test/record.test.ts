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
import { filesOf } from '../src/take-files.ts';
import { validateTake, type Take } from '../src/take/format.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { servePage, validTake, withShortFind } from './fixtures.ts';
import { boxLeft } from './record-fixtures.ts';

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

test('a draft takes the same steps at the same moments, with every second picture new and no sharper than the page', async () => {
  const out = path.join(tmp, 'draft');
  const take = quickCreate();
  const { capture, events } = await record({ ...take, target: { ...take.target, scale: 2 } }, { mode: 'live', out });
  assert.deepEqual([capture.mode, capture.frames.length, events.scale], ['live', events.frames, 1]);
  const pictures = capture.frames.map((f) => fs.readFileSync(path.join(out, f)));
  const changes = pictures.flatMap((picture, i) => (i && !picture.equals(pictures[i - 1]) ? [i] : []));
  assert.ok(changes.length > 10 && changes.every((i) => i % 2 === 0), `${changes}`);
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
    const rgb = execFileSync(ffmpegPath(), ['-v', 'error', '-start_number', String(from), '-i', path.join(out, 'frames/f%05d.jpg'), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2 ** 30 });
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

test('a take records one video at a time, and one that was cut off never blocks the next', async () => {
  const folder = fs.mkdtempSync(path.join(tmp, 'busy-'));
  const file = path.join(folder, 'busy.json');
  const out = filesOf(file).capture;
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
  try {
    const theirs = path.join(stagingDir(out), 'events.json');
    fs.mkdirSync(stagingDir(out), { recursive: true });
    fs.writeFileSync(path.join(stagingDir(out), 'owner'), String(other.pid));
    fs.writeFileSync(theirs, 'theirs');
    fs.writeFileSync(file, JSON.stringify({ version: 0, title: 'Second', target: { kind: 'web', url: app.url }, steps: [{ do: 'hold', ms: 500 }] }));
    const refused = /this take is being recorded right now.*wait for it to finish or stop it/;
    await assert.rejects(record(quickCreate(), { mode: 'studio', out }), refused);
    await assert.rejects(run(file), refused);
    assert.equal(fs.readFileSync(theirs, 'utf8'), 'theirs', 'the other recording is left alone');
    assert.deepEqual(fs.readdirSync(path.dirname(out)), ['.capture.recording'], 'nothing else is written next to it');
  } finally {
    other.kill();
    await once(other, 'exit');
  }
  await record(quickCreate(), { mode: 'studio', out });
  assert.deepEqual(fs.readdirSync(path.dirname(out)), ['capture']);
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
  const { freezePage } = await import('../src/drivers/web/capture.ts');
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
  } finally {
    await browser.close();
  }
});

test('filming starts once the pictures on screen have loaded, without being asked', async () => {
  const blue = path.join(tmp, 'blue.png');
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x3366ff:s=80x80', '-frames:v', '1', blue]);
  const server = await servePage((req, res) => {
    if (req.url === '/slow.png') return void setTimeout(() => res.writeHead(200, { 'content-type': 'image/png' }).end(fs.readFileSync(blue)), 2500);
    const slowly = 'setTimeout(() => (image.src = "/slow.png"), 600)';
    const pages: Record<string, string> = {
      '/': `<img alt="" style="position:absolute;left:120px"><script>const image = document.querySelector("img"); ${slowly}</script>`,
      '/component': `<x-card></x-card><script>const root = document.querySelector("x-card").attachShadow({ mode: "open" }); root.innerHTML = '<img alt="" style="position:absolute;left:120px">'; const image = root.querySelector("img"); ${slowly}</script>`,
      '/embedded': '<iframe src="/" style="border:0;width:480px;height:320px;display:block"></iframe>',
    };
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><body style="margin:0">${pages[req.url!]}`);
  });
  try {
    await Promise.all(['', 'component', 'embedded'].map(async (page) => {
      const take = validTake({ version: 0, title: 'Pictures', target: { kind: 'web', url: `${server.url}${page}`, viewport: [480, 320], scale: 1 }, loop: 'none', steps: [{ do: 'hold', ms: 100 }] });
      const out = path.join(tmp, `pictures-${page}`);
      const { capture } = await record(take, { mode: 'studio', out });
      assert.equal(boxLeft(out, { ...capture, frames: capture.frames.slice(0, 1) }), 120, page);
    }));
  } finally {
    await server.close();
  }
});

async function boxOn(name: string, html: string, target: object, steps: object[]): Promise<number> {
  const site = await servePage(html);
  try {
    const out = path.join(tmp, name);
    const { capture } = await record(validTake({ version: 0, title: 't', loop: 'none', target: { kind: 'web', url: site.url, ...target }, steps }), { mode: 'studio', out });
    return boxLeft(out, capture);
  } finally {
    await site.close();
  }
}

test('a recording hovers only what is under the cursor, on a screen as large as the window', async () => {
  const card = `<!doctype html><style>div { position: absolute; left: 250px; top: 160px; width: 100px; height: 80px; background: #eee; } div:hover, .small { background: #2563eb; }</style><div></div>
    <script>setInterval(() => document.body.classList.toggle('small', screen.width < innerWidth || screen.height < innerHeight), 50);</script>`;
  const large = { viewport: [900, 700], scale: 2 };
  const hover = (at: [number, number]) => [{ do: 'hover', target: at }, { do: 'hold', ms: 300 }];
  assert.equal(await boxOn('hover-on', card, large, hover([300, 200])), 500);
  assert.equal(await boxOn('hover-off', card, large, hover([600, 400])), -1);
});

test('a page that starts at its right edge is recorded where it stands', async () => {
  const wide = (dir: string) => `<!doctype html><html dir="${dir}"><style>body { margin: 0; width: 900px; } div { position: fixed; left: 100px; top: 50px; width: 200px; height: 100px; background: #2563eb; }</style><div></div>`;
  const hold = [{ do: 'hold', ms: 100 }];
  assert.equal(await boxOn('rtl', wide('rtl'), { viewport: [600, 400], scale: 1 }, hold), 100);
  assert.equal(await boxOn('rtl-scrolled', wide('rtl'), { viewport: [600, 400], scale: 1 }, [{ do: 'scroll', by: [-200, 0] }]), 100);
  const part = { viewport: [600, 400], focus: { on: { css: 'div' } } };
  assert.equal(await boxOn('rtl-part', wide('rtl'), part, hold), await boxOn('ltr-part', wide('ltr'), part, hold));
});
