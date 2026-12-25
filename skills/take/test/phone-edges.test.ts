import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { blendStrips, stripAt } from '../src/compose/phone-edges.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { phonePage } from '../src/take/phone-geometry.ts';
import { freezePage, pageSession, stepAnimations, studio } from '../src/drivers/web/capture.ts';
import { pageEdges } from '../src/drivers/web/edge-reader.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { validTake } from './fixtures.ts';
import { keyboardShown } from './phone-fixtures.ts';

const { theme } = loadTheme();
const look = theme.phone!;
let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-phone-'));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const [BLUE, GREEN, WHITE] = ['rgb(31 111 235)', 'rgb(32 192 112)', 'rgb(255 255 255)'];
const html = (css: string, body = '') => `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } ${css}</style><p style="height: 3000px"></p>${body}`;
const BARS = 'header, footer { position: fixed; left: 0; right: 0; height: 56px; background: rgb(31 111 235) } header { top: 0 } footer { bottom: 0 }';
const DRAWER = '.side { position: fixed; top: 0; bottom: 0; left: 0; width: 80%; background: rgb(32 192 112); transform: translateX(-100%); transition: transform .3s linear } .open .side { transform: none }';

test('the strips above and below the page take the colour Safari gives them', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const strips = async (css: string, body = '', act?: string) => {
      await page.goto('about:blank');
      await page.setContent(html(css, body));
      const before = await pageEdges(page, cdp);
      if (act) await page.evaluate(act);
      const { top, bottom } = (await pageEdges(page, cdp, before))!;
      return [top, bottom];
    };
    const bars = '<header>a</header><footer>b</footer>';
    const bottom = async (css: string) => (await strips(`footer { position: fixed; left: 0; right: 0; bottom: 0; height: 56px; ${css} }`, '<footer>b</footer>'))[1];
    assert.deepEqual(await strips(''), [null, null]);
    assert.deepEqual(await strips(BARS, bars), [BLUE, BLUE]);
    assert.equal(await bottom('background: rgb(31 111 235 / 0.8)'), BLUE, 'a nearly solid bar shows as solid');
    assert.equal(await bottom('background: rgb(31 111 235 / 0.5)'), 'rgb(142 182 244)', 'a see-through bar shows flat over the page');
    assert.equal(await bottom('background: rgb(31 111 235); backdrop-filter: blur(20px)'), WHITE, 'a blurred bar gives the page colour');
    assert.equal(await bottom('background: rgb(31 111 235); bottom: 16px'), null, 'a bar floating above the edge gives nothing');
    assert.equal(await bottom('background: rgb(31 111 235); width: 70%'), null);
    assert.equal(await bottom('background: rgb(31 111 235); opacity: 0.05'), null);
    assert.equal(await bottom('background: rgb(31 111 235); visibility: hidden'), null);
    assert.equal(await bottom('background: rgb(31 111 235); pointer-events: none'), BLUE);
    assert.deepEqual(await bottom('background: linear-gradient(red, blue)'), { sampled: WHITE }, 'a gradient is read from the picture');
    const frame = (inside: string) => `<iframe style="border: 0; position: fixed; left: 0; bottom: 0; width: 100%; height: 60px" srcdoc="<style>body { ${inside} }</style>chat"></iframe>`;
    assert.deepEqual(await strips('', frame('background: red')), [null, { sampled: WHITE }], 'an embedded frame is read from the picture, whatever is in it');
    assert.deepEqual(await strips('', frame('')), [null, null], 'a see-through frame gives nothing');
    const dim = '.dim { position: fixed; inset: 0; background: rgb(0 0 0 / 0.5) }';
    assert.deepEqual(await strips(dim, '<div class="dim"></div>'), ['rgb(127 127 127)', 'rgb(127 127 127)']);
    assert.deepEqual(await strips(BARS + dim, bars, "document.body.insertAdjacentHTML('beforeend', '<div class=\"dim\"></div>')"), [BLUE, BLUE], 'a dim over the bars leaves their colour');
    assert.deepEqual(await strips('.side { position: fixed; inset: 0 auto 0 0; width: 80%; background: rgb(32 192 112) }', '<div class="side"></div>'), [GREEN, GREEN], 'a wide drawer gives its colour');
    assert.deepEqual(await strips('.side { position: fixed; inset: 0 auto 0 0; width: 260px; background: rgb(32 192 112) }', '<div class="side"></div>'), [WHITE, WHITE], 'a narrow drawer gives the page colour');
    assert.deepEqual(await strips('dialog::backdrop { background: rgb(0 0 0 / 0.5) }', '<dialog>Hi</dialog>', "document.querySelector('dialog').showModal()"), ['rgb(127 127 127)', 'rgb(127 127 127)']);
    assert.deepEqual(await strips(BARS, bars, "document.querySelector('header').remove(); document.querySelector('footer').style.display = 'none'"), [null, null]);
    assert.deepEqual(await strips(BARS, bars, "document.querySelector('header').style.transform = 'translateY(-100%)'"), [BLUE, BLUE], 'a header that slides away leaves its colour');
    const search = '.search { position: fixed; top: 0; left: 0; right: 0; height: 74px } .list { position: absolute; top: 0; left: 0; right: 0; height: 100vh; background: rgb(32 192 112) } .shut { position: relative; height: 1px }';
    const shut = "document.querySelector('.list').remove(); document.querySelector('.search').className = 'search shut'";
    assert.deepEqual(await strips(search, '<div class="search"><div class="list">Results</div></div>'), [GREEN, GREEN], 'a full-screen list opened by a short bar gives its colour');
    assert.deepEqual(await strips(search, '<div class="search"><div class="list">Results</div></div>', shut), [null, null], 'and takes it along when it closes');
  } finally {
    await browser.close();
  }
});

test('a drawer that slides in changes the strips when it arrives, not on the way', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const cdp = await freezePage(page);
    await page.setContent(html(DRAWER, '<div class="side"></div>'));
    let edges = await pageEdges(page, cdp);
    const seen: unknown[] = [];
    await page.evaluate(() => document.body.classList.add('open'));
    for (let f = 0; f < 24; f++) {
      await stepAnimations(page, 1000 / 60, true);
      edges = await pageEdges(page, cdp, edges);
      seen.push(edges!.bottom);
    }
    const arrived = seen.indexOf(GREEN);
    assert.ok(arrived >= 17 && arrived <= 20, `${arrived}`);
    assert.ok(seen.every((color, f) => color === (f < arrived ? null : GREEN)), JSON.stringify(seen));
  } finally {
    await browser.close();
  }
});

test('a strip comes in at once, changes colour over 6 frames and leaves over 5', () => {
  const changes: [number, string | null][] = [[0, null], [10, 'rgb(0 0 0)'], [30, 'rgb(60 120 240)'], [50, null]];
  assert.equal(stripAt([], 5), null);
  assert.equal(stripAt(changes, 9), null);
  assert.deepEqual(stripAt(changes, 10), { color: 'rgb(0 0 0)', opacity: 1 });
  assert.deepEqual([30, 32, 35].map((f) => stripAt(changes, f)!.color), ['rgb(10 20 40)', 'rgb(30 60 120)', 'rgb(60 120 240)']);
  assert.deepEqual([50, 51, 52, 53, 54].map((f) => Math.round(stripAt(changes, f)!.opacity * 6)), [5, 4, 3, 2, 1]);
  assert.equal(stripAt(changes, 55), null);
});

test('a looping video brings the strips back to how they started', () => {
  const [black, white] = [{ color: 'rgb(0 0 0)', opacity: 1 }, { color: 'rgb(255 255 255)', opacity: 1 }];
  assert.equal(blendStrips(null, null, 0.5), null);
  assert.deepEqual(blendStrips(black, white, 0), black);
  assert.deepEqual(blendStrips(black, white, 0.5), { color: 'rgb(128 128 128)', opacity: 1 });
  assert.deepEqual(blendStrips(black, null, 0.25), { color: 'rgb(0 0 0)', opacity: 0.75 });
  assert.deepEqual(blendStrips(null, white, 1), white);
});

test('a phone records the strip colours while it films, and animations keep their speed on the next page', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://strips.test/**', (route) => route.fulfill({ contentType: 'text/html', body: html(`${BARS} a { display: block; margin-top: 200px; height: 80px } @keyframes go { to { left: 100px } } b { position: absolute; animation: go 9s linear both }`, `<footer>b</footer>${route.request().url().endsWith('next') ? '<b>x</b>' : ''}`).replace('<p style="height: 3000px"></p>', '<a href="/next">next</a>') }));
    await freezePage(page);
    await page.goto('http://strips.test/');
    const take = validTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url: 'http://strips.test/', scale: 1 }, steps: [{ do: 'click', target: { role: 'link', name: 'next' } }, { do: 'hold', ms: 500 }] });
    const recorder = await studio(page, path.join(tmp, 'strips'), await pageSession(page), [402, 812], 1, { mobile: true });
    const log = await perform(page, take, recorder.clock);
    await recorder.finish();
    assert.deepEqual(log.edges, [[0, { page: WHITE, top: null, bottom: BLUE }]]);
    const arrived = log.urls!.at(-1)![0];
    const played = await page.evaluate(() => Number(document.getAnimations()[0].currentTime));
    const filmed = ((log.frames - arrived) / 60) * 1000;
    assert.ok(Math.abs(played - filmed) < 60, `${played} ms played in ${filmed} ms of video`);
  } finally {
    await browser.close();
  }
});

test('both strips meet the page on a whole pixel of the video, where Safari puts them, with no mixed row between', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const box = phoneLayout(theme, look, viewport);
  const scale = theme.stage.output[0] / theme.stage.size[0];
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] }, scale });
  try {
    const page = await context.newPage();
    await page.setContent(phoneStageHtml(theme, look, theme.glass!, dir, box, viewport, 'example.com'));
    const down = (pt: number) => (box.screenTop + pt * box.k) * scale;
    for (const bar of [0, 0.3, 0.55, 1]) {
      await page.evaluate(async ({ bar, keyboard }) => {
        const src = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="402" height="812"><rect width="402" height="812" fill="red"/></svg>')}`;
        const footage = { src, band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } };
        const strip = (color: string) => ({ color, opacity: 1 });
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({ footage, caret: null, finger: null, dark: 0, tone: 0, lift: 0, bar, keyboard, address: 'example.com', cap: strip('rgb(0 255 0 / 1)'), chin: strip('rgb(0 0 255 / 1)') });
      }, { bar, keyboard: keyboardShown({ up: 0, opacity: 0 }) });
      const file = path.join(tmp, 'strip-rows.png');
      fs.writeFileSync(file, await page.screenshot({ type: 'png' }));
      const x = Math.round((box.screenLeft + 14 * box.k) * scale);
      const column = execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-vf', `format=rgb24,crop=1:ih:${x}:0`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      const row = (y: number) => [...column.subarray(y * 3, y * 3 + 3)].join(' ');
      const changes: [number, string][] = [];
      for (let y = Math.ceil(down(50)); y < down(840); y++) if (row(y) !== changes.at(-1)?.[1]) changes.push([y, row(y)]);
      assert.deepEqual(changes.map(([, color]) => color), ['0 255 0', '255 0 0', '0 0 255'], `with the bar ${bar} folded`);
      const [top, bottom] = [down(62), down(62 + 714 + 40 * bar)];
      assert.ok(Math.abs(changes[1][0] - top) <= 1 && Math.abs(changes[2][0] - bottom) <= 1.5, `with the bar ${bar} folded the page fills rows ${changes[1][0]} to ${changes[2][0]}, Safari's ${top.toFixed(1)} to ${bottom.toFixed(1)}`);
    }
  } finally {
    await browser.close();
  }
});

test('the phone stage paints the bottom strip from the bottom of Safari\'s window down, behind the glass, and leaves a floating page clear', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const stage = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(stage);
    const pixel = async (at: { x: number; y: number }) => {
      const file = path.join(tmp, 'chin-pixel.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: 2, height: 2 }, type: 'png' }));
      const raw = execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      return [raw[0], raw[1], raw[2]];
    };
    const sample = async (color: string | null, bar = 0, ys = [800, 777, 773], opacity = 1) => {
      const chin = color && { color, opacity };
      const spot = await page.evaluate(async ({ chin, bar, ys, keyboard }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const g = canvas.getContext('2d')!;
        g.fillStyle = 'red';
        g.fillRect(0, 0, 8, 8);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
          caret: null,
          finger: null,
          dark: 0,
          tone: 0,
          lift: 0,
          bar,
          keyboard,
          address: 'example.com',
          cap: null,
          chin,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const at = (px: number, py: number) => ({ x: screen.left + (px / 402) * screen.width, y: screen.top + (py / 874) * screen.height });
        const lens = document.querySelector('#field canvas') as HTMLCanvasElement;
        const px = lens.getContext('2d')!.getImageData(lens.width >> 1, lens.height >> 1, 1, 1).data;
        return { spots: ys.map((y) => at(16, y)), lens: [px[0], px[1], px[2]] };
      }, { chin, bar, ys, keyboard: keyboardShown({ up: 0, opacity: 0 }) });
      const [gap, seam, above] = await Promise.all(spot.spots.map(pixel));
      return { gap, seam, above, lens: spot.lens };
    };
    const solid = await sample('rgb(0 0 255 / 1)');
    assert.deepEqual(solid.gap, [0, 0, 255], 'the bottom band is the chin colour');
    assert.deepEqual(solid.seam, [0, 0, 255], 'the chin starts right where the page ends');
    assert.deepEqual(solid.above, [255, 0, 0], 'the page above the band stays visible');
    assert.ok(solid.lens[2] > solid.lens[0] + 40, `the glass shows the page (${solid.lens.join(' ')}) instead of the chin`);
    const floating = await sample(null);
    assert.deepEqual(floating.gap, [255, 0, 0]);
    assert.ok(floating.lens[0] > floating.lens[2] + 40, `the glass hides the page (${floating.lens.join(' ')})`);
    const fading = await sample('rgb(0 0 255 / 1)', 0, [800, 777, 773], 0.5);
    assert.ok(Math.abs(fading.gap[0] - 128) <= 3 && Math.abs(fading.gap[2] - 128) <= 3, `a fading chin lets the page through: ${fading.gap}`);
    const folded = await sample('rgb(0 0 255 / 1)', 1, [840, 817, 813]);
    assert.deepEqual([folded.gap, folded.seam, folded.above], [[0, 0, 255], [0, 0, 255], [255, 0, 0]], 'with the bar folded the window is taller and the chin starts lower');
  } finally {
    await browser.close();
  }
});
