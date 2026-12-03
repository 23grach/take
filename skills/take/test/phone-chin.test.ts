import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { chinAt } from '../src/compose/phone-safari.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage } from '../src/take/phone-geometry.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { pageChin } from '../src/drivers/web/page-chin.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { mediaTool } from '../src/media-tools.ts';
import { fastClock, validTake } from './fixtures.ts';

const { theme } = loadTheme();
const look = theme.phone!;
let app: { url: string; close: () => Promise<unknown> };
let tmp: string;
before(async () => {
  app = await serve(0);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-phone-'));
});
after(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const CHIN = 'rgb(20 20 21 / 1)';

test('any wide bar pinned to the bottom by its CSS is the Safari chin, in its background colour over the page, and a floating bar is not', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const chin = async (css: string, body = '') => {
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; ${body} } nav { ${css} }</style><p style="height: 2000px"></p><nav></nav>`);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      return page.evaluate(pageChin);
    };
    const solid = 'position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)';
    assert.equal(await chin(solid), CHIN);
    assert.equal(await page.evaluate(() => document.querySelector('nav')!.getBoundingClientRect().bottom), PHONE.innerHeight.open, 'the bar sits at the bottom of Safari\'s window, and the chin still comes from its CSS');
    assert.equal(await chin('position: fixed; left: 0; right: 0; bottom: 16px; height: 60px; background: rgb(20, 20, 21)'), CHIN);
    assert.equal(await chin(`${solid}; backdrop-filter: blur(20px)`), CHIN, 'a blurred bar counts by its colour alone');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(31 111 235 / 0.5)'), 'rgb(143 183 245 / 1)', 'a see-through bar is its colour over the white page, flat');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(255 0 0 / 0.5)', 'background: rgb(0, 0, 0)'), 'rgb(128 0 0 / 1)', 'over a black page');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background-image: linear-gradient(red, blue)'), 'rgb(255 255 255 / 1)', 'a gradient bar has no background colour, so the chin is the page');
    assert.equal(await chin(`${solid}; translate: 0 200px`), CHIN, 'a bar slid off screen still counts');
    assert.equal(await chin('position: sticky; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)'), CHIN, 'a sticky bar counts whether or not it is stuck');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 70%; height: 60px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 8px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin('position: fixed; left: 0; top: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin(`${solid}; display: none`), null);
    assert.equal(await chin(`${solid}; opacity: 0.05`), null);
    assert.equal(await chin(`${solid}; visibility: hidden`), null);
    assert.equal(await chin(''), null);
  } finally {
    await browser.close();
  }
});

test('chinAt shows a chin from the frame its bar appears and fades it out over about 0.07 s once the bar is gone', () => {
  const log = { chins: [[0, null], [10, CHIN], [40, null], [60, 'rgb(1 2 3 / 1)'], [70, CHIN]] } as unknown as EventLog;
  const fade = frames(PHONE.chinFade);
  assert.equal(chinAt(log, 9), null);
  assert.deepEqual(chinAt(log, 10), { color: CHIN, opacity: 1 });
  assert.deepEqual(chinAt(log, 39), { color: CHIN, opacity: 1 });
  const out = Array.from({ length: fade }, (_, i) => chinAt(log, 40 + i));
  assert.ok(out.every((c, i) => c?.color === CHIN && c.opacity < (i ? out[i - 1]!.opacity : 1) && c.opacity > 0), JSON.stringify(out));
  assert.equal(chinAt(log, 40 + fade), null);
  assert.deepEqual(chinAt(log, 70), { color: CHIN, opacity: 1 }, 'a new colour comes in at once');
  assert.equal(chinAt({} as EventLog, 5), null);
});

test('a phone records the chin colour while it films', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://chin.test/', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } nav { position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21) }</style><nav></nav>',
    }));
    await page.goto('http://chin.test/');
    const take = validTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url: 'http://chin.test/', scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
    const log = await perform(page, take, fastClock());
    assert.deepEqual(log.chins, [[0, CHIN]]);
  } finally {
    await browser.close();
  }
});

test('the phone stage paints that chin from the bottom of Safari\'s window down, behind the glass, and leaves a floating page clear', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const pixel = async (at: { x: number; y: number }) => {
      const file = path.join(tmp, 'chin-pixel.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: 2, height: 2 }, type: 'png' }));
      const raw = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      return [raw[0], raw[1], raw[2]];
    };
    const sample = async (color: string | null, bar = 0, ys = [800, 775, 770], opacity = 1) => {
      const chin = color && { color, opacity };
      const spot = await page.evaluate(async ({ chin, bar, ys }) => {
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
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address: 'example.com',
          chin,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const at = (px: number, py: number) => ({ x: screen.left + (px / 402) * screen.width, y: screen.top + (py / 874) * screen.height });
        const lens = document.querySelector('#field canvas') as HTMLCanvasElement;
        const px = lens.getContext('2d')!.getImageData(lens.width >> 1, lens.height >> 1, 1, 1).data;
        return { spots: ys.map((y) => at(16, y)), lens: [px[0], px[1], px[2]] };
      }, { chin, bar, ys });
      const [gap, seam, above] = await Promise.all(spot.spots.map(pixel));
      return { gap, seam, above, lens: spot.lens };
    };
    const solid = await sample('rgb(0 0 255 / 1)');
    assert.deepEqual(solid.gap, [0, 0, 255], 'the bottom band is the chin colour');
    assert.deepEqual(solid.seam, [0, 0, 255], 'the chin overlaps the page so no hairline shows');
    assert.deepEqual(solid.above, [255, 0, 0], 'the page above the band stays visible');
    assert.ok(solid.lens[2] > solid.lens[0] + 40, `the glass shows the page (${solid.lens.join(' ')}) instead of the chin`);
    const floating = await sample(null);
    assert.deepEqual(floating.gap, [255, 0, 0]);
    assert.ok(floating.lens[0] > floating.lens[2] + 40, `the glass hides the page (${floating.lens.join(' ')})`);
    const fading = await sample('rgb(0 0 255 / 1)', 0, [800, 775, 770], 0.5);
    assert.ok(Math.abs(fading.gap[0] - 128) <= 3 && Math.abs(fading.gap[2] - 128) <= 3, `a fading chin lets the page through: ${fading.gap}`);
    const folded = await sample('rgb(0 0 255 / 1)', 1, [840, 815, 810]);
    assert.deepEqual([folded.gap, folded.seam, folded.above], [[0, 0, 255], [0, 0, 255], [255, 0, 0]], 'with the bar folded the window is taller and the chin starts lower');
  } finally {
    await browser.close();
  }
});
