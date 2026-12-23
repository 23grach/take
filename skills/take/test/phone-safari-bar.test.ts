import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CDPSession, Page } from 'playwright-core';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { safariAt, safariHistoryAt, safariUnfolds } from '../src/compose/phone-safari.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight } from '../src/drivers/web/safari-bar.ts';
import { PHONE, SAFARI_WINDOW } from '../src/take/phone-geometry.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { openSafariWindow, photograph, resizeSafariWindow } from '../src/drivers/web/safari-window.ts';
import { safariCss, sheetsTranslated } from '../src/drivers/web/safari-css.ts';
import { perform, performSetup } from '../src/drivers/web/driver.ts';
import { freezePage, studio } from '../src/drivers/web/capture.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { followHistory, phoneTrack } from '../src/drivers/web/phone-follow.ts';
import { fastClock } from './fixtures.ts';
import { onPhone, phoneTake, rows } from './phone-fixtures.ts';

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

type BarMove = { scrollY: number; touching?: boolean; swiping?: boolean; loading?: boolean; scrollHeight?: number };

const barTrack = (moves: BarMove[]) => {
  let bar = SAFARI_BAR_OPEN;
  return moves.map((m, frame) => (bar = nextSafariBar(bar, { frame, scrollHeight: 5000, touching: false, swiping: false, loading: false, ...m })).fold);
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

test('at the end of a page the Safari bar stays folded, whether a finger drags the page there or a flick carries it, and when the taller window leaves less to scroll', () => {
  const height = 1100;
  const furthest = (fold: number) => height - safariInnerHeight(fold);
  for (const by of [{ touching: true }, { swiping: true }]) {
    let bar = SAFARI_BAR_OPEN;
    const fold = [...drag(0, 600, 12, by), ...hold(600, 40, {})].map((m, frame) => {
      const scrollY = Math.min(m.scrollY, furthest(bar.fold));
      bar = nextSafariBar(bar, { frame, scrollHeight: height, touching: false, swiping: false, loading: false, ...m, scrollY });
      return bar.fold;
    });
    assert.equal(bar.scrollY, furthest(1), 'the page is at its end');
    assert.equal(fold.at(-1), 1);
    assert.ok(fold.every((v, i) => !i || v >= fold[i - 1]), 'and it never opened on the way');
  }
  const short = barTrack([...drag(0, 386, 40), ...drag(386, 346, 8), ...hold(346, 40, {})].map((m) => ({ ...m, scrollHeight: height })));
  assert.equal(short.at(-1), 1);
  assert.ok(short.every((v, i) => !i || v >= short[i - 1]), 'a page pushed back by its own end is not a scroll up');
});

test('a page that starts loading opens a folded Safari bar in about 0.28 s, and leaves an open one alone', () => {
  const folded = [...drag(0, 400, 20), ...hold(400, 30, {})];
  const fold = barTrack([...folded, { scrollY: 400, loading: true }, ...hold(0, 40, {})]).slice(folded.length - 1);
  assert.equal(fold[0], 1);
  assert.ok(Math.abs(fold.indexOf(0) - frames(PHONE.fold.settle)) <= 1, `open ${fold.indexOf(0)} frames after the load starts`);
  assert.equal(fold.at(-1), 0, 'and it stays open');
  assert.deepEqual(new Set(barTrack([{ scrollY: 0, loading: true }, ...hold(0, 20, {})])), new Set([0]));
});

test('the video draws the Safari bar the take recorded, and the loop brings it back to where it started', () => {
  const log = { frames: 100, folds: [[10, 0.2], [20, 1], [80, 0.5]] } as unknown as EventLog;
  assert.equal(safariAt(log, 5, 0), 0);
  assert.equal(safariAt(log, 15, 0), 0.2);
  assert.equal(safariAt(log, 50, 0), 1);
  assert.equal(safariAt(log, 99, 0), 0.5);
  assert.equal(safariAt(log, 99, 1), 0);
});

test('a query about the window\'s height or shape is asked about Safari\'s open window', () => {
  const asked = (query: string) => safariCss(`@media ${query} { a { top: 0 } }`, SAFARI_WINDOW).slice('@media '.length, -' { a { top: 0 } }'.length);
  assert.equal(asked('screen and (max-height: 44em) and (min-width: 300px)'), 'screen and (width <= calc(44em * 402 / 714)) and (min-width: 300px)');
  assert.equal(asked('(400px < height <= 50rem), not (min-height: 0)'), '(calc(400px * 402 / 714) < width <= calc(50rem * 402 / 714)), not (width >= calc(0px * 402 / 714))');
  assert.equal(asked('(not ((height >= 10px) or (min-height: calc(1px + 2px))))'), '(not ((width >= calc(10px * 402 / 714)) or (width >= calc(calc(1px + 2px) * 402 / 714))))');
  assert.equal(asked('(min-aspect-ratio: 1/2) and (max-aspect-ratio: 0.5) and (aspect-ratio < 9 / 16)'), '(width >= 0px) and (width < 0px) and (width < 0px)');
  for (const other of ['(device-height: 874px)', '(orientation: portrait)', '(max-device-aspect-ratio: 1/2)', 'print', '(height)']) assert.equal(asked(other), other);
});

test('the video knows whether the Safari bar is on its way open or folded, whichever way it moves for a moment', () => {
  const log = { frames: 100, folds: [[10, 0.2], [20, 0.9], [30, 1], [40, 0.8], [45, 0.9], [50, 0.4], [60, 0], [70, 0.3]] } as unknown as EventLog;
  const opening = [0, 10, 20, 30, 40, 45, 50, 60, 70].map((f) => safariUnfolds(log, f));
  assert.deepEqual(opening, [false, false, false, true, true, true, true, false, false]);
});

test('Safari\'s back button lights up on the frame the page gains history, and the loop takes it back to how the video starts', () => {
  const log = { frames: 100, backs: [[40, true], [70, false], [80, true]] } as unknown as EventLog;
  assert.deepEqual([0, 39, 40, 69, 70, 80, 99].map((f) => safariHistoryAt(log, f, 0)), [0, 0, 1, 1, 0, 1, 1]);
  assert.deepEqual([0.5, 1].map((loop) => safariHistoryAt(log, 99, loop)), [0.5, 0]);
  assert.equal(safariHistoryAt({ frames: 10 } as unknown as EventLog, 5, 0), 0);
});

test('while a phone take films, a pushState or a link gives the page history and going back takes it away, but what setup did before filming does not count', async () => {
  const click = (name: string) => ({ do: 'click', target: { role: 'button', name } });
  const take = { ...phoneTake(app.url, [{ do: 'hold', ms: 200 }, click('Open'), { do: 'hold', ms: 200 }, click('Back'), { do: 'hold', ms: 200 }, { do: 'click', target: { role: 'link', name: 'Next' } }, { do: 'hold', ms: 200 }]), setup: [click('Open')] } as ReturnType<typeof phoneTake>;
  const { browser, page } = await openTake(take);
  try {
    await page.route('http://history.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <button onclick="history.pushState({}, '', '#' + history.length)">Open</button><button onclick="history.back()">Back</button><a href="/next">Next</a>` }));
    await page.route('http://history.test/next', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><p>Next</p>' }));
    await page.goto('http://history.test/');
    await performSetup(page, take, fastClock());
    assert.equal(await page.evaluate(() => location.hash) === '', false, 'setup moved the page');
    const log = await perform(page, take, fastClock());
    const [opened, back] = log.events.filter((e) => e.type === 'up').map((e) => e.frame);
    assert.deepEqual(log.backs!.map(([, lit]) => lit), [true, false, true]);
    assert.ok(log.backs![0][0] - opened <= 2 && log.backs![1][0] - back <= 4, `lit at ${log.backs![0][0]} after the tap at ${opened}, dim at ${log.backs![1][0]} after ${back}`);
    assert.equal(log.urls!.find(([frame]) => frame > 0)![0], log.backs![0][0], 'on the frame the address changes');
  } finally {
    await browser.close();
  }
});

test('a page that setup opened gives the take no history; a page opened after going back past it does', async () => {
  const link = (name: string) => ({ do: 'click', target: { role: 'link', name } });
  const take = { ...phoneTake(app.url, [{ do: 'click', target: { role: 'button', name: 'Back' } }, { do: 'hold', ms: 200 }, link('Two'), { do: 'hold', ms: 200 }]), setup: [link('One')] } as ReturnType<typeof phoneTake>;
  const { browser, page } = await openTake(take);
  try {
    await page.route('http://history.test/**', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width"><button onclick="history.back()">Back</button><a href="/one">One</a> <a href="/two">Two</a>' }));
    await page.goto('http://history.test/');
    await performSetup(page, take, fastClock());
    await page.waitForURL('**/one');
    const log = await perform(page, take, fastClock());
    const [opened, url] = log.urls!.at(-1)!;
    assert.equal(new URL(url).pathname, '/two');
    assert.deepEqual(log.backs!.map(([, lit]) => lit), [true], `only the last page has one before it: ${JSON.stringify(log.urls)}`);
    assert.ok(log.backs![0][0] - opened <= 1, `lit at ${log.backs![0][0]}, opened at ${opened}`);
  } finally {
    await browser.close();
  }
});

test('Safari\'s back button keeps its state for the moment one page gives way to the next', async () => {
  const answers = [null, 3, 4, null, 5, null, 3, null, 4];
  const send = async () => {
    const currentIndex = answers.shift()!;
    if (currentIndex === null) throw new Error('Not attached to an active page');
    return { currentIndex };
  };
  const phone = phoneTrack({ send } as unknown as CDPSession, { safari: true, keys: true, height: PHONE.innerHeight.open });
  for (let frame = 0; answers.length; frame++) await followHistory(phone, frame);
  assert.deepEqual(phone.backs, [[2, true], [6, false], [8, true]]);
});

const nextDraw = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

const bottomOf = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().bottom;

test('a page that scrolls ends at the bottom of Safari\'s window, open or folded, and its height never changes on the way', async () => {
  await onPhone(`<style>body { margin: 0 } div { height: 3000px }</style><div></div>`, async (page) => {
    for (const height of [714, 734, 754]) {
      await resizeSafariWindow(page, height);
      await page.evaluate(() => scrollTo(0, 1e6));
      assert.equal(await page.evaluate(bottomOf, 'div'), height);
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollHeight, scrollY + innerHeight]), [3000, 3000]);
    }
  });
  await onPhone(`<style>body { margin: 0 } div { height: 400px }</style><div></div>`, async (page) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), PHONE.innerHeight.open);
  });
});

test('html and body at height 100% are as tall as Safari\'s open window: a page that fits does not scroll, and a longer one does not stretch while the bar folds', async () => {
  const shell = 'html, body { height: 100%; margin: 0 }';
  await onPhone(`<style>${shell} main { height: 100%; display: flex; flex-direction: column; justify-content: space-between }</style><main><h1>Chat</h1><nav>Home</nav></main>`, async (page) => {
    await page.evaluate(() => scrollTo(0, 500));
    assert.deepEqual([await page.evaluate(() => scrollY), await page.evaluate(bottomOf, 'nav')], [0, 714], 'the tab bar sits above Safari\'s bar and nothing scrolls');
  });
  for (const style of [shell, 'html { min-height: 100% } body { margin: 0 } main { min-height: 714px }'])
    await onPhone(`<style>${style}</style><style>.hero { height: 100% }</style><main class="hero"></main>${rows(0, 60)}`, async (page) => {
      const seen = () => page.evaluate(() => [document.documentElement, document.body].map((el) => el.offsetHeight).concat(document.documentElement.clientHeight, document.documentElement.scrollHeight, Math.round(document.getElementById('r0')!.getBoundingClientRect().top + scrollY)));
      const open = await seen();
      assert.deepEqual(open.slice(2), [714, 714 + 60 * 45, 714]);
      for (const height of [734, 754]) {
        await resizeSafariWindow(page, height);
        await page.evaluate(nextDraw);
        assert.deepEqual(await seen(), open, `nothing on the page moves with the bar at ${height}`);
      }
      await page.evaluate(() => scrollTo(0, 1e6));
      assert.equal(await page.evaluate(bottomOf, '#r59'), 754, 'the page ends above Safari\'s bar');
      await page.evaluate(() => document.documentElement.setAttribute('style', 'height: auto; min-height: 0'));
      assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).minHeight), '0px', 'the site can still change it');
    });
});

test('a page a little wider than the phone stays at the scale it asks for, so its bottom bar is not pushed under Safari\'s; one that asks for none is shrunk to fit', async () => {
  const wide = '<style>body { margin: 0 } nav { position: fixed; left: 0; right: 0; bottom: 0; height: 50px } div { width: 460px; height: 3000px }</style><nav></nav><div></div>';
  const seen = async (scale: string) => {
    let found: number[] = [];
    await onPhone(`<meta name="viewport" content="width=device-width${scale}">${wide}`, async (page) => {
      found = await page.evaluate(() => { const bar = document.querySelector('nav')!.getBoundingClientRect(); return [innerWidth, innerHeight, bar.width, bar.bottom].map(Math.round); });
    }, { start: '<!doctype html>' });
    return found;
  };
  assert.deepEqual(await seen(', initial-scale=1'), [402, 714, 402, 714]);
  assert.deepEqual(await seen(', maximum-scale=1, initial-scale=1.0'), [402, 714, 402, 714]);
  const shrunk = await seen('');
  assert.ok([460, 817, 460, 817].every((safari, i) => Math.abs(shrunk[i] - safari) <= 1), `shrunk to fit, the window and its bar measure ${shrunk.join(' ')}, in Safari 460 817 460 817`);
});

test('everything sized or pinned to the window ends above Safari\'s bar and follows it as it folds', async () => {
  await onPhone(`<style>
      body { margin: 0; height: 3000px } nav { position: fixed; left: 0; right: 0; bottom: 0; height: 60px }
      .fab { position: fixed; right: 16px; bottom: 90px; width: 56px; height: 56px; translate: 4px 0 }
      .drawer { position: fixed; inset: 0 40px 0 0; display: flex; flex-direction: column; justify-content: space-between }
      .sheet { position: fixed; inset: 0; display: flex; align-items: flex-end } .full { position: fixed; top: 0; height: 100%; width: 10px }
      .toast { position: fixed; left: 20px; bottom: 24px; height: 40px; transition: all 0.3s }
      dialog { height: 100%; max-height: 100%; margin: 0; padding: 0; border: 0; box-sizing: border-box }
    </style><nav></nav><div class="fab"></div><div class="drawer"><b>Menu</b><button id="out">Log out</button></div><div class="sheet"><button id="pay">Pay now</button></div><div class="full"></div>
    <dialog><div style="height: 100%; display: flex; align-items: end"><button id="ok">OK</button></div></dialog><x-menu></x-menu>
    <script>document.querySelector('dialog').showModal();
      document.querySelector('x-menu').attachShadow({ mode: 'open' }).innerHTML = '<div style="position: fixed; inset: 0; display: flex; align-items: flex-end"><button>Inside</button></div>'</script>`, async (page) => {
    for (const height of [714, 734, 754]) {
      await resizeSafariWindow(page, height);
      for (const selector of ['nav', '.drawer', '#out', '.sheet', '#pay', '.full', 'dialog', '#ok']) assert.equal(await page.evaluate(bottomOf, selector), height, `${selector} ends at ${height}`);
      assert.equal(await page.evaluate(() => document.querySelector('x-menu')!.shadowRoot!.querySelector('button')!.getBoundingClientRect().bottom), height, 'also inside a web component');
      assert.deepEqual(await page.evaluate(() => { const r = document.querySelector('.fab')!.getBoundingClientRect(); return [r.left, r.bottom]; }), [402 - 16 - 56 + 4, height - 90]);
    }
    const toast = await page.evaluate(() => {
      const el = Object.assign(document.createElement('div'), { className: 'toast' });
      document.body.append(el);
      return { bottom: el.getBoundingClientRect().bottom, sliding: el.getAnimations().length };
    });
    assert.deepEqual(toast, { bottom: 754 - 24, sliding: 0 }, 'a toast is in place before it is first drawn, without sliding there');
  });
});

const shadeAt = (page: Page, picture: Buffer, at: [number, number]) => page.evaluate(async ([data, [x, y]]) => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const paint = new OffscreenCanvas(1, 1).getContext('2d')!;
  paint.drawImage(await createImageBitmap(new Blob([bytes])), -x, -y);
  return [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
}, [picture.toString('base64'), at] as [string, [number, number]]);

for (const scale of [1, 1.5]) test(`height, shape, turn and density queries see an iPhone's Safari window, and the picture keeps the size the take asks for, ${scale}×`, async () => {
  await onPhone(`<style>body { margin: 0; height: 3000px; background: linear-gradient(#fff 0 730px, #00f 730px 830px, #fff 830px) } p { display: none } @media (max-height: 714px) { p { display: block } }</style><p>short window</p>
    <script>window.heard = []; matchMedia('(min-height: 750px)').addEventListener('change', (e) => heard.push(e.matches))</script>`, async (page) => {
    const seen = () => page.evaluate(() => ({
      queries: ['(max-height: 714px)', '(max-height: 754px)', '(min-height: 715px)', '(aspect-ratio: 402/714)', '(orientation: portrait)', '(min-resolution: 3dppx)', '(device-height: 874px)'].map((q) => matchMedia(q).matches),
      css: getComputedStyle(document.querySelector('p')!).display,
      screen: [screen.width, screen.height, outerWidth, outerHeight, devicePixelRatio, screen.orientation.type, screen.orientation.angle],
    }));
    const iphone = [402, 874, 402, 874, 3, 'portrait-primary', 0];
    const open = { queries: [true, true, false, true, true, true, true], css: 'block', screen: iphone };
    assert.deepEqual(await seen(), open);
    await resizeSafariWindow(page, 754);
    await page.evaluate(nextDraw);
    assert.deepEqual([await seen(), await page.evaluate(() => innerHeight)], [open, 754], 'in Safari a query never notices the bar folding');
    assert.deepEqual(await page.evaluate(() => (window as unknown as { heard: boolean[] }).heard), []);
    const png = await photograph(page, { type: 'png' });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [402 * scale, 812 * scale]);
    assert.deepEqual(await shadeAt(page, png, [10, 790 * scale]), [0, 0, 255], 'the page goes on below the window, where Safari\'s glass shows it');
  }, { target: { scale } });
});

test('while the page glides to a link\'s target, what is pinned to the window stays put on every filmed frame', async () => {
  let cdp: CDPSession;
  await onPhone(`<style>html { scroll-behavior: smooth } body { margin: 0; height: 4000px } header { position: fixed; top: 0; left: 0; right: 0; height: 60px; background: #f00 } #far { position: absolute; top: 2000px }</style><header></header><a href="#far">Go</a><b id="far">Far</b>`, async (page) => {
    const { clock, finish } = await studio(page, path.join(tmp, 'glide'), cdp, [402, 812], 1, { mobile: true });
    await page.evaluate(() => document.querySelector('a')!.click());
    const seen: number[] = [];
    for (let i = 0; i < 120 && seen.at(-1) !== 2000; i++) {
      await clock.tick();
      seen.push(await page.evaluate(() => scrollY));
    }
    const { frames } = await finish();
    assert.ok(seen.some((y) => y > 0 && y < 2000) && seen.at(-1) === 2000, `the page glides to the link's target: ${seen.join(' ')}`);
    for (const frame of frames) {
      const jpeg = fs.readFileSync(path.join(tmp, 'glide', frame));
      const [[r], [, g]] = [await shadeAt(page, jpeg, [200, 4]), await shadeAt(page, jpeg, [200, 70])];
      assert.ok(r > 240 && g > 240, `the header left its place on ${frame}`);
    }
  }, { prepare: async (page) => (cdp = await freezePage(page, true)) });
});

test('the page sees Safari\'s window grow from 714 to 754 pt as the bar folds and shrink back as it opens', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://grow.test/', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">
      <style>body { margin: 0; height: 3000px } nav { position: fixed; left: 0; right: 0; bottom: 0; height: 60px }</style><nav></nav>
      <script>window.seen = []; addEventListener('resize', () => seen.push(innerHeight)); visualViewport.addEventListener('resize', () => seen.push('v' + visualViewport.height))</script>` }));
    await openSafariWindow(page, 1);
    await page.goto('http://grow.test/');
    const now = () => page.evaluate(() => [innerHeight, document.documentElement.clientHeight, visualViewport!.height, document.querySelector('nav')!.getBoundingClientRect().bottom]);
    assert.deepEqual(await now(), [714, 714, 714, 714]);
    await page.evaluate(nextDraw);
    await page.evaluate(() => ((window as unknown as { seen: unknown[] }).seen.length = 0));
    const fold = async (height: number) => (await resizeSafariWindow(page, height), await page.evaluate(nextDraw));
    await fold(734);
    assert.deepEqual(await now(), [734, 714, 734, 734], 'halfway through the fold');
    await fold(754);
    assert.deepEqual(await now(), [754, 714, 754, 754], 'folded, the bottom bar has slid down with the window');
    await fold(714);
    assert.deepEqual(await page.evaluate(() => (window as unknown as { seen: unknown[] }).seen), [734, 'v734', 754, 'v754', 714, 'v714'], 'the page hears each resize once, as in Safari');
  } finally {
    await browser.close();
  }
});

const STRICT = "default-src 'self'; style-src 'self' 'nonce-ok'; script-src 'self' 'nonce-ok'; font-src 'none'";

test('full-screen heights follow Safari: 100vh and 100lvh fill the folded window, 100svh the open one, and 100dvh the window as it is, on strict sites and in web components too', async () => {
  const heights = SAFARI_WINDOW;
  assert.equal(safariCss('.a { height: calc(100vh - 2rem); margin: -50svh 0 .5dvh; inset: 10lvh } @media (min-height: 50vh) { .b { background: url(a-100vh.png) } }', heights),
    '.a { height: calc(calc(100 * 7.54px) - 2rem); margin: calc(-50 * 7.14px) 0 .5dvh; inset: calc(10 * 7.54px) } @media (width >= calc(50vh * 402 / 714)) { .b { background: url(a-100vh.png) } }');
  const asWritten = `/* don't use 5vh */ .a { src: url(data:font/woff2;base64,AA+5vh/BB); background: url("a.svg#(5vh)"); content: 'it\\'s 5vh' }`;
  assert.equal(safariCss(`${asWritten} .b { height: 10vh }`, heights), `${asWritten} .b { height: calc(10 * 7.54px) }`, 'inlined fonts, addresses, texts and notes are not lengths');
  assert.equal(safariCss('.a { height: 100vh }', null), '.a { height: 100vh }', 'outside Safari\'s window the browser\'s own units are right');
  const html = `<link rel="stylesheet" href="/site.css"><style nonce="ok">.s { height: 100svh } .d { height: 100dvh } .l { height: 100lvh }</style><style nonce="ok" id="later"></style>
    <div class="v"></div><div class="s"></div><div class="d"></div><div class="l"></div><div class="i"></div><div class="r"></div><div id="barred" style="height: 100vh"></div><div class="w"></div><x-hero></x-hero><y-hero><template shadowrootmode="open"><b></b></template></y-hero>
    <script nonce="ok">document.querySelector('.i').style.height = '50vh'; document.querySelector('.w').animate([{ height: '0' }, { height: '100vh' }], { duration: 1, fill: 'forwards' }).finish();
      const shade = document.querySelector('x-hero').attachShadow({ mode: 'open' }), sheet = new CSSStyleSheet();
      sheet.replaceSync('p { margin: 0; height: 100vh }'); shade.adoptedStyleSheets = [sheet]; shade.innerHTML = '<p></p><i></i>'; shade.querySelector('i').style.cssText = 'display: block; height: 10vh';
      document.querySelector('y-hero').shadowRoot.querySelector('b').style.cssText = 'display: block; height: 100vh'</script>`;
  await onPhone(html, async (page) => {
    await sheetsTranslated(page);
    await page.evaluate(() => (document.getElementById('later') as HTMLStyleElement).sheet!.insertRule('.r { height: 20vh }'));
    const shown = () => page.evaluate(() => {
      const inside = (host: string, el: string) => document.querySelector(host)!.shadowRoot!.querySelector(el)!;
      return [...['v', 's', 'd', 'l', 'i', 'r', 'w'].map((c) => document.querySelector('.' + c)!), inside('x-hero', 'p'), inside('x-hero', 'i'), inside('y-hero', 'b')].map((el) => Math.round(el.getBoundingClientRect().height));
    });
    assert.deepEqual(await shown(), [754, 714, 714, 754, 377, 151, 754, 754, 75, 754]);
    assert.equal(await page.evaluate(() => document.getElementById('barred')!.offsetHeight), 0, 'a style the site\'s own policy blocks stays blocked');
    await resizeSafariWindow(page, 754);
    assert.deepEqual(await shown(), [754, 714, 754, 754, 377, 151, 754, 754, 75, 754], 'only 100dvh grows with the fold');
  }, { csp: STRICT, files: { '/site.css': '.v { height: 100vh }' } });
});

test('an embedded frame keeps its own window: its height, its vh and what is pinned to its bottom are its own', async () => {
  const embed = `<!doctype html><style>body { margin: 0; height: 900px } nav { position: fixed; bottom: 0; height: 40px } div { height: 100vh }</style><div></div><nav></nav>`;
  await onPhone(`<iframe src="/embed" style="width: 300px; height: 300px; border: 0"></iframe>`, async (page) => {
    await sheetsTranslated(page);
    for (const height of [714, 754]) {
      await resizeSafariWindow(page, height);
      const seen = await page.frames()[1].evaluate(() => [innerHeight, document.documentElement.clientHeight, document.documentElement.scrollHeight, document.querySelector('nav')!.getBoundingClientRect().bottom, document.querySelector('div')!.offsetHeight]);
      assert.deepEqual(seen, [300, 300, 900, 300, 300]);
    }
  }, { files: { '/embed': embed } });
});

const swipe = (by: [number, number]) => [{ do: 'scroll', by }, { do: 'hold', ms: 500 }];

test('a swipe moves what a finger would move: the page, a list with room left, a list inside an embedded frame, or nothing', async () => {
  const list = (style: string, inside = rows(100, 30)) => `<div id="list" style="position: fixed; inset: 0; overflow: auto; ${style}">${inside}</div>${rows(0, 60)}`;
  const swiped = async (html: string, by: [number, number] = [0, 300], files = {}, start?: string) => {
    let moved: number[] = [];
    await onPhone(`<style>body { margin: 0 }</style>${html}`, async (page, take) => {
      await perform(page, take, fastClock());
      moved = [await page.evaluate(() => scrollY), await page.evaluate(() => document.querySelector('#list')?.scrollTop ?? 0), page.frames()[1] ? await page.frames()[1].evaluate(() => scrollY) : 0].map(Math.round);
    }, { steps: swipe(by), files, start });
    return moved;
  };
  assert.deepEqual(await swiped(rows(0, 60)), [300, 0, 0], 'the page');
  assert.deepEqual(await swiped(list('')), [0, 300, 0], 'a list over the page');
  assert.deepEqual(await swiped(list('', rows(100, 3))), [300, 0, 0], 'a list with nothing to scroll lets the page go');
  assert.deepEqual(await swiped(list('touch-action: none; overflow: hidden')), [0, 0, 0], 'a layer that takes the touch itself holds the page');
  assert.deepEqual(await swiped(`<style>body { overflow: hidden }</style>${rows(0, 60)}`), [0, 0, 0], 'a locked page');
  assert.deepEqual(await swiped(rows(0, 60), [0, 300], {}, '<html style="overflow: auto"><body style="overflow: auto; height: 200px; margin-bottom: 2000px">'), [300, 0, 0], 'an old-style page where the browser names no scroller of its own, swiped below its list');
  const embed = '<iframe src="/embed" style="position: fixed; inset: 0; width: 100%; height: 100%; border: 0"></iframe>';
  assert.deepEqual(await swiped(embed + rows(0, 60), [0, 300], { '/embed': `<!doctype html><style>body { margin: 0 }</style>${rows(0, 60)}` }), [0, 0, 300], 'an embedded frame');
  assert.deepEqual(await swiped(embed + rows(0, 60), [0, 300], { '/embed': '<!doctype html><p>short</p>' }), [300, 0, 0], 'a short embedded frame lets the page go');
});

test('a page that snaps glides to its next section after the swipe instead of jumping there', async () => {
  await onPhone(`<style>html { scroll-snap-type: y mandatory } body { margin: 0 } section { height: 700px; scroll-snap-align: start }</style><section></section><section></section><section></section>`, async (page, take) => {
    const clock = fastClock();
    const seen: number[] = [];
    await perform(page, take, { fps: clock.fps, get frame() { return clock.frame; }, tick: async () => { await clock.tick(); seen.push(await page.evaluate(() => scrollY)); } });
    assert.equal(seen.at(-1), 700);
    const steps = seen.map((y, i) => y - (seen[i - 1] ?? 0));
    assert.ok(Math.max(...steps) < 60, `the biggest step in one frame is ${Math.max(...steps)} pt`);
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).scrollSnapType), 'none', 'the page snaps again afterwards');
  }, { steps: swipe([0, 450]) });
});

test('a full page load or a reload opens the folded Safari bar and the new page agrees with it; a page change without a load leaves it folded', async () => {
  const site = (body: string) => `<style>body { margin: 0 } nav { position: fixed; bottom: 0; height: 50px }</style>${body}${rows(0, 80)}<nav></nav>`;
  const button = (run: string) => `<button style="position: fixed; top: 100px; left: 100px; width: 100px; height: 50px" onclick="${run}">Go</button>`;
  const after = async (run: string) => {
    let end = { fold: -1, window: -1, nav: -1, folded: -1 };
    await onPhone(site(button(run)), async (page, take) => {
      const log = await perform(page, take, fastClock());
      end = { fold: safariAt(log, log.frames - 1, 0), window: await page.evaluate(() => innerHeight), nav: await page.evaluate(bottomOf, 'nav'), folded: Math.max(...log.folds!.map(([, fold]) => fold)) };
    }, { steps: [...swipe([0, 400]), { do: 'click', target: { role: 'button', name: 'Go' } }, { do: 'hold', ms: 800 }], files: { '/next': `<!doctype html><meta name="viewport" content="width=device-width">${site('')}` } });
    return end;
  };
  assert.deepEqual(await after("location.href = '/next'"), { fold: 0, window: 714, nav: 714, folded: 1 });
  assert.deepEqual(await after('location.reload()'), { fold: 0, window: 714, nav: 714, folded: 1 });
  assert.deepEqual(await after("history.pushState({}, '', '/next')"), { fold: 1, window: 754, nav: 754, folded: 1 });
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
    assert.equal(await page.evaluate(() => document.body.offsetHeight), 754, 'and the list reaches down to it');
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
    const clock = fastClock();
    const log = await perform(page, take, { fps: clock.fps, get frame() { return clock.frame; }, tick: async () => (await clock.tick(), void (await page.evaluate(nextDraw))) });
    const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
    const growing = seen.filter((h) => h > 714 && h < 754);
    assert.ok(growing.length >= frames(PHONE.fold.settle) / 2 && growing.every((h, i) => i === 0 || h >= growing[i - 1]), `the window grows a little each frame: ${seen.join(' ')}`);
    assert.equal(seen.at(-1), 754);
    assert.equal(safariAt(log, log.frames - 1, 0), 1, 'and the bar the video draws is folded too');
  } finally {
    await browser.close();
  }
});
