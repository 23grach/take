import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { phonePage } from '../src/take/phone-geometry.ts';
import { mediaTool } from '../src/media-tools.ts';

const { theme } = loadTheme();
const look = theme.phone!;
let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-glass-'));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the folded Safari bar is a pill 33 pt tall centred 30 pt above the bottom, as wide as its address plus 18 pt each side, and its address shrinks into it without fading out', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const pill = (address: string, bar = 1) =>
      page.evaluate(async ({ address, bar }) => {
        const blank = document.createElement('canvas');
        blank.width = blank.height = 8;
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: blank.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
          caret: null,
          finger: null,
          dark: 0,
          tone: 0,
          lift: 0,
          bar,
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address,
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        const ink = [...document.querySelectorAll('#field .address')].map((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          const box = r.getBoundingClientRect();
          return { width: box.width / pt, opacity: Number(getComputedStyle(el).opacity) };
        });
        const field = document.getElementById('field')!.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(document.querySelector('#field .address.small')!);
        return { left: (field.left - screen.left) / pt, top: (field.top - screen.top) / pt, width: field.width / pt, height: field.height / pt, text: text.getBoundingClientRect().width / pt, ink };
      }, { address, bar });
    for (const address of ['example.com', 'a-much-longer-address.example.org']) {
      const p = await pill(address);
      assert.ok(Math.abs(p.height - 33) < 0.5 && Math.abs(p.top - 827.5) < 0.5, `${address}: ${p.height} pt tall from ${p.top} pt`);
      assert.ok(Math.abs(p.width - p.text - 36) < 1.5, `${address}: ${p.width} pt wide around ${p.text} pt of text`);
      assert.ok(Math.abs(p.left + p.width / 2 - 201) < 0.5, `${address}: centred`);
      const [open, half] = [await pill(address, 0), await pill(address, 0.5)];
      const [big, small] = half.ink;
      assert.ok(Math.abs(big.width - small.width) < 0.5, `${address}: halfway, the two labels are one size: ${JSON.stringify(half.ink)}`);
      assert.ok(small.width > p.ink[1].width + 1 && small.width < open.ink[0].width - 1, `${address}: halfway between the open and folded sizes`);
      for (const at of [0.25, 0.5, 0.75]) {
        const [big, small] = (await pill(address, at)).ink;
        assert.equal(Math.max(big.opacity, small.opacity), 1, `${address}: at ${at} one label is fully inked, so the address never turns grey: ${big.opacity} ${small.opacity}`);
      }
    }
  } finally {
    await browser.close();
  }
});

test('Safari\'s bar leaves "www." off the domain, before and after the page moves to another site', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'www.example.com/iphone');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const labels = () => page.$$eval('#field .address', (els) => els.map((el) => el.textContent));
    assert.deepEqual(await labels(), ['example.com', 'example.com']);
    await page.evaluate(async () => {
      const blank = document.createElement('canvas');
      blank.width = blank.height = 8;
      await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
        footage: { src: blank.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
        caret: null,
        finger: null,
        dark: 0,
        tone: 0,
        lift: 0,
        bar: 0,
        keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
        address: 'www.other.org/pricing',
        chin: null,
      });
    });
    assert.deepEqual(await labels(), ['other.org', 'other.org']);
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass frosts the page under it: thin dark lines melt into a bright, nearly even surface', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const glass = await page.evaluate(async (viewport) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = viewport;
      const g = canvas.getContext('2d')!;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.fillStyle = '#000';
      for (let x = 0; x < canvas.width; x += 12) g.fillRect(x, 0, 2, canvas.height);
      await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
        footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
        caret: null,
        finger: null,
        dark: 0,
        tone: 0,
        lift: 0,
        bar: 0,
        keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
        address: 'example.com',
        chin: null,
      });
      return ['#field', '#back', '#tabs'].map((id) => {
        const lens = document.querySelector(id + ' canvas') as HTMLCanvasElement;
        const [w, h] = [lens.width, lens.height];
        const row = lens.getContext('2d')!.getImageData(Math.round(w * 0.35), Math.round(h * 0.7), Math.round(w * 0.3), 1).data;
        const luma = Array.from({ length: row.length / 4 }, (_, i) => 0.2126 * row[4 * i] + 0.7152 * row[4 * i + 1] + 0.0722 * row[4 * i + 2]);
        return { id, contrast: Math.max(...luma) - Math.min(...luma), mean: luma.reduce((a, b) => a + b) / luma.length };
      });
    }, viewport);
    for (const { id, contrast, mean } of glass) {
      assert.ok(contrast <= 20, `${id}: 2 pt black lines every 12 pt still show through at ${contrast.toFixed(0)}/255 (Safari 10–15)`);
      assert.ok(Math.abs(mean - 240) <= 5, `${id}: the frosted stripes average ${mean.toFixed(0)} (Safari 237–243)`);
    }
  } finally {
    await browser.close();
  }
});

test('Safari leaves the page sharp under its bar: no fade or blur at the bottom, open or folded', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    for (const bar of [0, 1]) {
      const strip = await page.evaluate(async ({ viewport, bar }) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = viewport;
        const g = canvas.getContext('2d')!;
        g.fillStyle = '#fff';
        g.fillRect(0, 0, canvas.width, canvas.height);
        g.fillStyle = '#000';
        for (let x = 0; x < canvas.width; x += 24) g.fillRect(x, 0, 12, canvas.height);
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
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        return { x: screen.left + 100 * pt, y: screen.top + 866 * pt, width: 48 * pt };
      }, { viewport, bar });
      const file = path.join(tmp, 'bottom-strip.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(strip.x), y: Math.round(strip.y), width: Math.round(strip.width), height: 1 }, type: 'png' }));
      const row = [...execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])];
      assert.ok(Math.min(...row) < 10 && Math.max(...row) > 245, `bar ${bar ? 'folded' : 'open'}: the stripes at the bottom are softened to ${Math.min(...row)}–${Math.max(...row)}`);
    }
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass follows the phone\'s light or dark setting, not the page, with Safari\'s brightness over every shade', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const glass = (color: string, tone: number, dark: number) =>
      page.evaluate(async ({ color, tone, dark }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, 8, 8);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color }] } },
          caret: null,
          finger: null,
          dark,
          tone,
          lift: 0,
          bar: 0,
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address: 'example.com',
          chin: null,
        });
        const lens = document.querySelector('#field canvas') as HTMLCanvasElement;
        const px = lens.getContext('2d')!.getImageData(lens.width >> 1, lens.height >> 1, 1, 1).data;
        const field = document.getElementById('field')!;
        const rgb = (css: string) => {
          g.fillStyle = css;
          g.fillRect(0, 0, 1, 1);
          return [...g.getImageData(0, 0, 1, 1).data.slice(0, 3)].join(' ');
        };
        return { lens: [px[0], px[1], px[2]], glyph: rgb(getComputedStyle(field).color), ink: rgb(getComputedStyle(document.querySelector('.status')!).color) };
      }, { color, tone, dark });
    const safari: [string, number, number[]][] = [
      ['#ffffff', 0, [253, 253, 253]],
      ['#666666', 0, [183, 183, 183]],
      ['#1a1a1a', 0, [145, 145, 145]],
      ['#000000', 0, [134, 134, 134]],
      ['#1f6feb', 0, [115, 190, 255]],
      ['#ffffff', 1, [182, 182, 182]],
      ['#666666', 1, [118, 118, 118]],
      ['#1a1a1a', 1, [56, 56, 56]],
      ['#000000', 1, [32, 32, 32]],
    ];
    for (const [color, tone, want] of safari) {
      const { lens } = await glass(color, tone, 1 - tone);
      assert.ok(lens.every((c, i) => Math.abs(c - want[i]) <= (color === '#1f6feb' ? 8 : 4)), `${tone ? 'dark' : 'light'} glass over ${color}: ${lens} instead of Safari's ${want}`);
    }
    const lightOverBlack = await glass('#000000', 0, 1);
    assert.equal(lightOverBlack.glyph, '27 27 27', 'light mode keeps dark icons over a black page');
    assert.equal(lightOverBlack.ink, '255 255 255', 'while the clock turns white over it');
    const darkOverWhite = await glass('#ffffff', 1, 0);
    assert.equal(darkOverWhite.glyph, '255 255 255', 'dark mode keeps white icons over a white page');
    assert.equal(darkOverWhite.ink, '0 0 0', 'while the clock stays black over it');
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass shades smoothly from top to bottom, the same on the bar and above the keyboard: a shallow dip near the top in light, a rim in dark', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const rows = (color: string, tone: number, glass: string) =>
      page.evaluate(async ({ color, tone, glass }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, 8, 8);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color }] } },
          caret: null,
          finger: null,
          dark: 1 - tone,
          tone,
          lift: 0,
          bar: 0,
          keyboard: { up: 1, opacity: 1, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address: 'example.com',
          chin: null,
        });
        const lens = document.querySelector(`#${glass} canvas`) as HTMLCanvasElement;
        const column = lens.getContext('2d')!.getImageData(Math.round(lens.width * 0.6), 0, 1, lens.height).data;
        const box = lens.getBoundingClientRect(), own = document.getElementById(glass)!.getBoundingClientRect();
        return [0.1, 0.17, 0.25, 0.33, 0.5, 0.8, 0.9, 0.95].map((at) => column[4 * Math.round(((own.top - box.top + at * own.height) / box.height) * lens.height)]);
      }, { color, tone, glass });
    const safari: [string, number, number[]][] = [
      ['#ffffff', 0, [250, 249, 249, 251, 253, 253, 253, 253]],
      ['#000000', 1, [34, 31, 31, 32, 32, 32, 34, 37]],
    ];
    for (const [color, tone, want] of safari) for (const glass of ['field', 'accessory']) {
      const got = await rows(color, tone, glass);
      assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 1), `${tone ? 'dark' : 'light'} ${glass} glass over ${color}, at 10% … 95% down: ${got} instead of Safari's ${want}`);
    }
  } finally {
    await browser.close();
  }
});
