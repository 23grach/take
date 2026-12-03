import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { bandAt, nextInk, pageTops, type Ink } from '../src/compose/phone-status-band.ts';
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

test('at rest the status bar takes the colour of the top of the page', () => {
  const tops = [pageTopAt(0), pageTopAt(0, { color: 'rgb(16 16 20 / 1)' })];
  assert.deepEqual(bandAt(tops, 0), { pieces: [{ top: 0, height: 62, color: WHITE }] });
  assert.deepEqual(bandAt(tops, 1), { pieces: [{ top: 0, height: 62, color: 'rgb(16 16 20 / 1)' }] });
});

test('content that has scrolled up past the page shows behind the status bar, taken from the nearest earlier frame it was on screen', () => {
  const tops = pageTops([[0, pageTopAt(0, { color: 'rgb(1 2 3 / 1)' })], [1, pageTopAt(30)], [2, pageTopAt(100)], [4, pageTopAt(1000)]], 5);
  assert.deepEqual(bandAt(tops, 1), { pieces: [{ top: 0, height: 32, color: 'rgb(1 2 3 / 1)' }, { top: 32, height: 30, frame: 0, row: 0 }] });
  assert.deepEqual(bandAt(tops, 3), { pieces: [{ top: 0, height: 62, frame: 1, row: 8 }] }, 'still the same rows once the page stops');
  assert.deepEqual(bandAt(tops, 4).pieces, [{ top: 0, height: 62, color: WHITE }], 'rows never on screen take the colour at the top of the page');
  assert.deepEqual(bandAt([pageTopAt(200), pageTopAt(0, { scrollHeight: 2300 }), pageTopAt(200, { scrollHeight: 2300 })], 2).pieces, [{ top: 0, height: 62, frame: 1, row: 138 }], 'frames from before the page grew or shrank are never used');
});

test('a header pinned to the top fills the status band flat with its colour, whatever scrolls behind it', () => {
  const header = 'rgb(24 24 29 / 1)';
  const tops = [pageTopAt(0), pageTopAt(200), pageTopAt(200, { cover: header, depth: 56 })];
  assert.deepEqual(bandAt(tops, 2), { pieces: [{ top: 0, height: 62, color: header }] });
  assert.deepEqual(bandAt([pageTopAt(0, { cover: header, depth: 60 }), pageTopAt(30)], 1).pieces, [{ top: 0, height: 62, color: WHITE }], 'rows filmed under a pinned header are never reused');
});

test('a see-through or blurred header shows flat in the status band: its colour over the page\'s, as in Safari', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const top = async (header: string, body = '') => {
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; ${body} } header { position: fixed; top: 0; left: 0; right: 0; height: 56px; ${header} }</style><p style="height: 3000px; background: repeating-linear-gradient(#000 0 20px, #f00 20px 40px)"></p><header></header>`);
      return (await page.evaluate(pageTop)).cover;
    };
    assert.equal(await top('background: rgb(31 111 235)'), 'rgb(31 111 235 / 1)');
    assert.equal(await top('background: rgb(31 111 235 / 0.5)'), 'rgb(143 183 245 / 1)');
    assert.equal(await top('background: rgb(255 255 255 / 0.6); backdrop-filter: blur(20px)'), 'rgb(255 255 255 / 1)');
    assert.equal(await top('background: rgb(255 0 0 / 0.5)', 'background: rgb(0, 0, 0)'), 'rgb(128 0 0 / 1)');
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

test('content scrolling inside a box rather than the page leaves the status bar its colour', () => {
  const inside = 'rgb(9 9 9 / 1)';
  const tops = [pageTopAt(0), pageTopAt(300), pageTopAt(300, { inner: 40, color: inside }), pageTopAt(0, { inner: 80 })];
  assert.deepEqual(bandAt(tops, 2).pieces, [{ top: 0, height: 62, color: inside }]);
  assert.deepEqual(bandAt(tops, 3).pieces, [{ top: 0, height: 62, color: WHITE }]);
});
