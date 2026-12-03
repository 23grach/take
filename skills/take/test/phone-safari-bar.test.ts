import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { safariAt } from '../src/compose/phone-safari.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight } from '../src/drivers/web/safari-bar.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage } from '../src/take/phone-geometry.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { resizeSafariWindow, rewriteSafariUnits, safariUnits, safariUnitsSettled } from '../src/drivers/web/safari-window.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { mediaTool } from '../src/media-tools.ts';
import { fastClock } from './helpers.ts';
import { phoneTake } from './phone-helpers.ts';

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

type BarMove = { scrollY: number; touching?: boolean; swiping?: boolean; scrollHeight?: number };

const barTrack = (moves: BarMove[]) => {
  let bar = SAFARI_BAR_OPEN;
  return moves.map((m, frame) => (bar = nextSafariBar(bar, { frame, scrollHeight: 5000, touching: false, swiping: false, ...m })).fold);
};

const drag = (from: number, to: number, step: number, more: Partial<BarMove> = { touching: true }): BarMove[] =>
  Array.from({ length: Math.round(Math.abs(to - from) / step) }, (_, i) => ({ scrollY: from + Math.sign(to - from) * step * (i + 1), ...more }));

const hold = (scrollY: number, n: number, more: Partial<BarMove> = { touching: true }): BarMove[] => Array.from({ length: n }, () => ({ scrollY, ...more }));

test('the Safari bar follows the finger as the page scrolls down, then folds on its own in about 0.28 s once pulled about a third of the way', () => {
  const moves = [...hold(0, 2), ...drag(0, 40, 2), ...hold(40, 40)];
  const fold = barTrack(moves);
  const at = (y: number) => fold[moves.findIndex((m) => m.scrollY === y)];
  assert.ok(Math.abs(at(20) - 20 / PHONE.fold.follow) < 0.01, `20 pt down the bar is ${at(20)} of the way folded`);
  assert.ok(Math.abs(safariInnerHeight(at(30)) - 727) <= 1, `30 pt down the page sees ${safariInnerHeight(at(30))} pt, as in Safari`);
  assert.ok(fold.every((v, i) => !i || v >= fold[i - 1]), 'it only ever folds further');
  const commit = fold.findIndex((v, i) => i && v - fold[i - 1] > 2 / PHONE.fold.follow + 0.01);
  assert.ok(Math.abs(moves[commit].scrollY - PHONE.fold.commit * PHONE.fold.follow) <= 3, `it lets go of the finger ${moves[commit].scrollY} pt down`);
  const done = fold.indexOf(1);
  assert.ok(Math.abs(done - commit + 1 - frames(PHONE.fold.settle)) <= 1, `then folds in ${done - commit + 1} frames`);
  assert.ok(fold[commit] - fold[commit - 1] > fold[done] - fold[done - 1], 'fast at first, slow at the end');
});

test('let go before that point and the Safari bar springs back open in about 0.3 s', () => {
  const moves = [...drag(0, 20, 2), ...hold(20, 30, {})];
  const fold = barTrack(moves);
  assert.ok(fold[9] > 0.15 && Math.max(...fold) === fold[9], 'it never folds past where the finger left it');
  const open = fold.indexOf(0, 10);
  assert.ok(Math.abs(open - 9 - frames(PHONE.fold.spring)) <= 1, `back open ${open - 9} frames after the finger lifts`);
});

test('a folded Safari bar follows a scroll up at half the pace and opens only after about 70 pt, as in Safari', () => {
  const folded = [...drag(0, 400, 20), ...hold(400, 30)];
  const up = (by: number) => barTrack([...folded, ...drag(400, 400 - by, 1), ...hold(400 - by, 30, {})]);
  const fold = up(60);
  assert.equal(fold[folded.length - 1], 1);
  const bar = (pt: number) => Math.round((1 - fold[folded.length + pt - 1]) * (PHONE.innerHeight.folded - PHONE.innerHeight.open));
  assert.ok(Math.abs(bar(40) - 9) <= 1, `40 pt up the bar has opened ${bar(40)} pt, Safari 9`);
  assert.ok(Math.abs(bar(60) - 13) <= 1, `60 pt up the bar has opened ${bar(60)} pt, Safari 13`);
  assert.equal(fold.at(-1), 1, '60 pt up and let go, it folds again');
  assert.equal(up(75).at(-1), 0, '75 pt up it opens');
});

test('an open Safari bar pulled down a little comes back up at the same pace', () => {
  const fold = barTrack([...drag(0, 25, 1), ...drag(25, 0, 1)]);
  assert.ok(Math.abs(fold[24] - 25 / PHONE.fold.follow) < 0.01);
  assert.ok(fold.at(-1)! < 0.001, `back to ${fold.at(-1)}`);
});

test('a page that can\'t scroll never folds the Safari bar, and nor does the page scrolling itself', () => {
  assert.deepEqual(new Set(barTrack(hold(0, 60, { touching: true, swiping: true }))), new Set([0]));
  assert.deepEqual(new Set(barTrack([...hold(0, 5, {}), ...hold(900, 60, {})])), new Set([0]));
});

test('at the end of the page the Safari bar opens again and stays open while the swipe pushes on', () => {
  const end = 2054 - PHONE.innerHeight.folded;
  const moves = [...drag(0, 600, 20), ...drag(600, end, 10, { swiping: true }), ...drag(end, end + 40, 1, { swiping: true }), ...hold(end + 40, 40, {})].map((m) => ({ ...m, scrollHeight: 2054 }));
  const fold = barTrack(moves);
  const reached = moves.findIndex((m) => m.scrollY >= end);
  assert.equal(fold[reached - 1], 1);
  assert.equal(fold.at(-1), 0);
  assert.ok(fold.slice(reached).every((v, i, all) => !i || v <= all[i - 1]), 'it never folds again on the way');
});

test('the video draws the Safari bar the take recorded, and the loop brings it back to where it started', () => {
  const log = { frames: 100, folds: [[10, 0.2], [20, 1], [80, 0.5]] } as unknown as EventLog;
  assert.equal(safariAt(log, 5, 0), 0);
  assert.equal(safariAt(log, 15, 0), 0.2);
  assert.equal(safariAt(log, 50, 0), 1);
  assert.equal(safariAt(log, 99, 0), 0.5);
  assert.equal(safariAt(log, 99, 1), 0);
});

test('a page that scrolls ends at the bottom of Safari\'s window, and the page never sees the room that takes', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const body = (height: number) => `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } div { height: ${height}px }</style><div></div>`;
    await page.route('http://long.test/', (route) => route.fulfill({ contentType: 'text/html', body: body(3000) }));
    await page.route('http://short.test/', (route) => route.fulfill({ contentType: 'text/html', body: body(400) }));
    const settled = () => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.goto('http://long.test/');
    await settled();
    await page.evaluate(() => scrollTo(0, 1e6));
    assert.equal(await page.evaluate(() => document.querySelector('div')!.getBoundingClientRect().bottom), PHONE.innerHeight.open);
    assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollHeight, scrollY + innerHeight]), [3000, 3000], 'the page sees its own height and knows it is at its end');
    await page.goto('http://short.test/');
    await settled();
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), PHONE.innerHeight.open);
  } finally {
    await browser.close();
  }
});

test('elements pinned to the bottom of the page sit at the bottom of Safari\'s window, as in iOS Safari; full-height overlays stay put', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://bar.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <style>
        body { margin: 0; height: 3000px; }
        nav { position: fixed; left: 0; right: 0; bottom: 0; height: 60px; background: #eee; }
        .fab { position: fixed; right: 16px; bottom: 90px; width: 56px; height: 56px; translate: 4px 0; }
        .overlay { position: fixed; inset: 0; background: rgb(0 0 0 / 0.3); }
        .toast { position: fixed; left: 20px; bottom: 24px; height: 40px; transition: translate 0.3s, opacity 0.3s; }
      </style>
      <nav></nav><div class="fab"></div><div class="overlay"></div>` }));
    await page.goto('http://bar.test/');
    const box = (selector: string) => page.evaluate((s) => {
      const r = document.querySelector(s)!.getBoundingClientRect();
      return [r.left, r.top, r.bottom];
    }, selector);
    const open = PHONE.innerHeight.open;
    assert.deepEqual(await box('nav'), [0, open - 60, open], 'a bottom nav ends where Safari\'s window ends');
    assert.deepEqual(await box('.fab'), [402 - 16 - 56 + 4, open - 90 - 56, open - 90], 'it moves up with its own offset kept');
    assert.deepEqual(await box('.overlay'), [0, 0, 812], 'a full-height overlay is not moved');
    const toast = await page.evaluate(async () => {
      const el = Object.assign(document.createElement('div'), { className: 'toast' });
      document.body.append(el);
      await Promise.resolve();
      return { bottom: el.getBoundingClientRect().bottom, sliding: el.getAnimations().length };
    });
    assert.deepEqual(toast, { bottom: open - 24, sliding: 0 }, 'a toast is in place before it is first drawn, without sliding there');
  } finally {
    await browser.close();
  }
});

test('the page sees Safari\'s window grow from 714 to 754 pt as the bar folds and shrink back as it opens', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://grow.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <style>body { margin: 0; height: 3000px } nav { position: fixed; left: 0; right: 0; bottom: 0; height: 60px }</style><nav></nav>
      <script>window.seen = []; addEventListener('resize', () => seen.push(innerHeight)); visualViewport.addEventListener('resize', () => seen.push('v' + visualViewport.height))</script>` }));
    await page.goto('http://grow.test/');
    const now = () => page.evaluate(() => [innerHeight, document.documentElement.clientHeight, visualViewport!.height, document.querySelector('nav')!.getBoundingClientRect().bottom]);
    assert.deepEqual(await now(), [714, 714, 714, 714]);
    await page.evaluate(() => ((window as unknown as { seen: unknown[] }).seen.length = 0));
    await resizeSafariWindow(page, 734);
    assert.deepEqual(await now(), [734, 734, 734, 734], 'halfway through the fold');
    await resizeSafariWindow(page, 754);
    assert.deepEqual(await now(), [754, 754, 754, 754], 'folded, the bottom bar has slid down with the window');
    await resizeSafariWindow(page, 714);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen), [734, 'v734', 754, 'v754', 714, 'v714'], 'the page hears each resize, as in Safari');
  } finally {
    await browser.close();
  }
});

test('full-screen heights follow Safari: 100vh and 100lvh fill the folded window, 100svh the open one, and 100dvh the window as it is', async () => {
  assert.equal(safariUnits('.a { height: calc(100vh - 2rem); margin: -50svh 0 .5dvh; inset: 10lvh } @media (min-height: 50vh) { .b { background: url(a-100vh.png) } }'),
    '.a { height: calc(calc(100 * var(--take-lvh)) - 2rem); margin: calc(-50 * var(--take-svh)) 0 calc(.5 * var(--take-dvh)); inset: calc(10 * var(--take-lvh)) } @media (min-height: 50vh) { .b { background: url(a-100vh.png) } }');
  assert.equal(safariUnits(safariUnits('.a { height: 100dvh }')), safariUnits('.a { height: 100dvh }'), 'rewriting twice changes nothing');
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await rewriteSafariUnits(page);
    await page.route('http://units.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <link rel="stylesheet" href="http://cdn.units.test/site.css"><style>div { width: 10px } .s { height: 100svh } .d { height: 100dvh } .l { height: 100lvh }</style><style id="later"></style>
      <div class="v"></div><div class="s"></div><div class="d"></div><div class="l"></div><div class="i" style="height: 50vh"></div><div class="r"></div>` }));
    await page.route('http://cdn.units.test/site.css', (route) => route.fulfill({ contentType: 'text/css', body: '.v { height: 100vh }' }));
    await page.goto('http://units.test/');
    await safariUnitsSettled(page);
    await page.evaluate(() => (document.getElementById('later') as HTMLStyleElement).sheet!.insertRule('.r { height: 20vh }'));
    const heights = () => page.evaluate(() => ['v', 's', 'd', 'l', 'i', 'r'].map((c) => Math.round(document.querySelector('.' + c)!.getBoundingClientRect().height)));
    assert.deepEqual(await heights(), [754, 714, 714, 754, 377, 151]);
    await resizeSafariWindow(page, 754);
    assert.deepEqual(await heights(), [754, 714, 754, 754, 377, 151], 'only 100dvh grows with the fold');
  } finally {
    await browser.close();
  }
});

test('a page that locks its root and scrolls its body folds the Safari bar, as Safari does', async () => {
  const take = phoneTake(app.url, [{ do: 'scroll', by: [0, 400] }, { do: 'hold', ms: 500 }]);
  const { browser, page } = await openTake(take);
  try {
    await page.route('http://body.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <style>html { overflow: hidden; height: 100% } body { margin: 0; overflow: auto; height: 100% } div { height: 3000px; background: linear-gradient(#fff, #888) }</style><div></div>` }));
    await page.goto('http://body.test/');
    const log = await perform(page, take, fastClock());
    assert.ok((await page.evaluate(() => document.body.scrollTop)) > 300, 'the body scrolled');
    assert.equal(safariAt(log, log.frames - 1, 0), 1, 'and the bar folded');
  } finally {
    await browser.close();
  }
});

test('while a phone take films, the page\'s window grows with the Safari bar as it folds', async () => {
  const take = phoneTake(app.url, [{ do: 'scroll', by: [0, 400] }, { do: 'hold', ms: 500 }]);
  const { browser, page } = await openTake(take);
  try {
    await page.evaluate(() => {
      (window as unknown as { seen: number[] }).seen = [];
      addEventListener('resize', () => (window as unknown as { seen: number[] }).seen.push(innerHeight));
    });
    const log = await perform(page, take, fastClock());
    const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
    const growing = seen.filter((h) => h > 714 && h < 754);
    assert.ok(growing.length >= frames(PHONE.fold.settle) / 2 && growing.every((h, i) => i === 0 || h >= growing[i - 1]), `the window grows a little each frame: ${seen.join(' ')}`);
    assert.equal(seen.at(-1), 754);
    assert.equal(safariAt(log, log.frames - 1, 0), 1, 'and the bar the video draws is folded too');
  } finally {
    await browser.close();
  }
});

test('the folded Safari bar is a pill 33 pt tall centred 30 pt above the bottom, as wide as its address plus 18 pt each side, and its address shrinks into it without fading out', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'www.example.com/iphone');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
