import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { bandAt, everyFrame, nextInk, type Ink } from '../src/compose/phone-status-band.ts';
import { edgeLayers } from '../src/compose/phone-stage.ts';
import { pageTop } from '../src/drivers/web/page-top.ts';
import { pageTopAt, WHITE } from './phone-fixtures.ts';

const { theme } = loadTheme();
const look = theme.phone!;

test('the status bar ink switches only on a clear change of shade, and fades over a few frames', () => {
  const rule = { toDark: 0.45, toLight: 0.6, fade: 4 };
  const inkSeries = (lumas: number[]) => lumas.reduce<Ink[]>((out, luma) => [...out, nextInk(out.at(-1), luma, rule)], []);
  const inks = inkSeries([0.9, 0.5, 0.46, 0.44, 0.5, 0.59, 0.6, 0.61, 0.61, 0.61, 0.61, 0.61]);
  assert.deepEqual(inks.map((i) => i.dark), [false, false, false, true, true, true, true, false, false, false, false, false]);
  assert.deepEqual(inks.map((i) => i.amount), [0, 0, 0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0, 0]);
  assert.ok(inkSeries([0.7, 0.5, 0.55, 0.5, 0.55, 0.46]).every((i) => !i.dark), 'a shade between the two thresholds never flickers');
  assert.deepEqual(inkSeries([0.1]), [{ dark: true, amount: 1 }]);
});

const white = (n: number) => Array.from({ length: n }, () => WHITE);

test('at rest the status bar takes the colour of the page', () => {
  const tops = [pageTopAt(0), pageTopAt(0)];
  assert.deepEqual(bandAt(tops, [WHITE, 'rgb(16 16 20)'], 0), { pieces: [{ top: 0, height: 62, color: WHITE }] });
  assert.deepEqual(bandAt(tops, [WHITE, 'rgb(16 16 20)'], 1), { pieces: [{ top: 0, height: 62, color: 'rgb(16 16 20)' }] });
});

test('content that has scrolled up past the page shows behind the status bar, taken from the nearest earlier frame it was on screen', () => {
  const tops = everyFrame([[0, pageTopAt(0)], [1, pageTopAt(30)], [2, pageTopAt(100)], [4, pageTopAt(1000)]], 5);
  assert.deepEqual(bandAt(tops, white(5), 1), { pieces: [{ top: 0, height: 32, color: WHITE }, { top: 32, height: 30, frame: 0, row: 0 }] });
  assert.deepEqual(bandAt(tops, white(5), 3), { pieces: [{ top: 0, height: 62, frame: 1, row: 8 }] }, 'still the same rows once the page stops');
  assert.deepEqual(bandAt(tops, white(5), 4).pieces, [{ top: 0, height: 62, color: WHITE }], 'rows never on screen take the page colour');
});

test('rows filmed behind the status bar are shown as filmed, below the end of the page only', () => {
  const tops = [pageTopAt(0), pageTopAt(30), pageTopAt(100)];
  assert.deepEqual(bandAt(tops, white(3), 1, 'above.jpg').pieces, [{ top: 0, height: 32, color: WHITE }, { top: 32, height: 30, file: 'above.jpg', row: 32 }]);
  assert.deepEqual(bandAt(tops, white(3), 2, 'above.jpg').pieces, [{ top: 0, height: 62, file: 'above.jpg', row: 0 }]);
});

test('rows above the page keep showing when the page grows, and move with what was added above them', () => {
  const longer = [pageTopAt(100), pageTopAt(200), pageTopAt(200, { scrollHeight: 2300 })];
  assert.deepEqual(bandAt(longer, white(3), 2).pieces, bandAt(longer, white(3), 1).pieces);
  const pushed = [pageTopAt(100), pageTopAt(200), pageTopAt(500, { content: 200 })];
  assert.deepEqual(bandAt(pushed, white(3), 2).pieces, bandAt(pushed, white(3), 1).pieces);
});

test('rows filmed under a pinned header, on another page or over another page colour are never reused', () => {
  const flat = [{ top: 0, height: 62, color: WHITE }];
  const at = [{ top: 0, height: 32, color: WHITE }];
  assert.deepEqual(bandAt([pageTopAt(0, { depth: 62 }), pageTopAt(30)], white(2), 1).pieces, flat);
  assert.deepEqual(bandAt([pageTopAt(100), pageTopAt(200, { page: 2 })], white(2), 1).pieces, flat);
  assert.deepEqual(bandAt([pageTopAt(0), pageTopAt(30)], ['rgb(0 0 0)', WHITE], 1).pieces.slice(0, 1), [{ ...at[0], height: 62 }]);
});

test('the page says how far its content moved and how deep the bars over it reach', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const read = (newPage = 1) => page.evaluate(pageTop, newPage);
    await page.setContent('<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } p { height: 100px; margin: 0 } header { position: fixed; top: 0; left: 0; right: 0; height: 56px; background: red }</style><div id="list">' + '<p>row</p>'.repeat(40) + '</div>');
    assert.deepEqual(await read(), { page: 1, scrollY: 0, scrollHeight: 4000, content: 0, depth: 0 });
    await page.evaluate(() => scrollTo(0, 1000));
    assert.equal((await read()).content, 1000);
    await page.evaluate(() => {
      document.getElementById('list')!.insertAdjacentHTML('afterbegin', '<p>new</p><p>new</p>');
      scrollTo(0, 1200);
    });
    const pushed = await read(9);
    assert.deepEqual([pushed.page, pushed.scrollY, pushed.content], [1, 1200, 1000], 'two rows added above move the rows, not the picture');
    await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<header></header>'));
    assert.equal((await read()).depth, 56);
    await page.evaluate(() => (document as unknown as { startViewTransition(change: () => void): { ready: Promise<void> } }).startViewTransition(() => {}).ready);
    assert.equal((await read()).transition, true, 'a page transition covers the window only, so nothing is filmed above it meanwhile');
  } finally {
    await browser.close();
  }
});

test('content scrolled under the clock is blurred like Safari: fully down to 14 pt, then less and less until it is sharp at 46 pt', () => {
  const blur = (y: number) => Math.sqrt(edgeLayers(look.edge).filter((l) => y < l.clearAt).reduce((sum, l) => sum + (y <= l.solidTo ? 1 : (l.clearAt - y) / (l.clearAt - l.solidTo)) * l.blur ** 2, 0));
  for (const y of [0, 7, 14]) assert.ok(Math.abs(blur(y) - 4.6) < 0.05, `${y} pt: ${blur(y)}`);
  for (const [y, safari] of [[22, 3.6], [30, 2.4], [36, 1.4], [40, 0.8]]) assert.ok(Math.abs(blur(y) - safari) < 0.45, `${y} pt: ${blur(y)} vs Safari's ${safari}`);
  assert.equal(blur(46), 0);
});
