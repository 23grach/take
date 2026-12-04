import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { safariAt } from '../src/compose/phone-safari.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight } from '../src/drivers/web/safari-bar.ts';
import { PHONE } from '../src/take/phone-geometry.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { resizeSafariWindow, rewriteSafariUnits, safariUnits, safariUnitsSettled } from '../src/drivers/web/safari-window.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { fastClock } from './fixtures.ts';
import { phoneTake } from './phone-fixtures.ts';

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
