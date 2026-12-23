import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout, plainPhoneLayout } from '../src/compose/phone.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage } from '../src/take/phone-geometry.ts';
import { mediaTool } from '../src/media-tools.ts';
import { keyboardAt } from '../src/compose/phone-keyboard.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { keyboardShown } from './phone-fixtures.ts';

const { theme } = loadTheme();
const look = theme.phone!;
let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-glass-'));
});
after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

const KEYS_DOWN = keyboardShown({ up: 0, opacity: 0 });
const plain = (color: string) => `g.fillStyle = '${color}'; g.fillRect(0, 0, 402, 812);`;
const stripes = (width: number, every: number) => `${plain('#fff')} g.fillStyle = '#000'; for (let x = 0; x < 402; x += ${every}) g.fillRect(x, 0, ${width}, 812);`;

interface Bar {
  pill: { left: number; top: number; width: number; height: number };
  back: { left: number; top: number; width: number; height: number };
  tabs: { left: number; top: number; width: number; height: number };
  host: { left: number; right: number; size: number; text: string; fade: string };
  warning: { left: number; right: number; text: string; ink: string };
  icons: Record<'menu' | 'reload' | 'back' | 'tabs' | 'glass', number>;
  chevron: string;
}

async function onPhone(run: (phone: { draw: (state?: object, page?: string) => Promise<Bar>; shot: () => Promise<(x: number, y: number) => number[]> }) => Promise<void>) {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const phone = { ...theme, stage: { ...theme.stage, size: PHONE.screen, background: '#000' } };
  const box = { ...plainPhoneLayout({ size: PHONE.screen, output: PHONE.screen }, PHONE.screen), contentTop: PHONE.pageTop, pageTop: PHONE.pageTop };
  const [width, height] = PHONE.screen;
  const { browser, context } = await launch({ viewport: { width, height }, scale: PHONE.density });
  try {
    const page = await context.newPage();
    await page.setContent(phoneStageHtml(phone, look, theme.glass!, dir, box, viewport, 'example.com'));
    const draw = (state: object = {}, paint = plain('#fff')) =>
      page.evaluate(async ({ state, paint, density }) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = [402 * density, 812 * density];
        const g = canvas.getContext('2d')!;
        g.scale(density, density);
        new Function('g', paint)(g);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: '#fff' }] } },
          caret: null, finger: null, dark: 0, tone: 0, lift: 0, bar: 0, address: 'example.com', chin: null, ...state,
        });
        const at = (selector: string) => document.querySelector<HTMLElement>(selector)!;
        const boxOf = (el: HTMLElement) => (({ left, top, width, height, right }) => ({ left, top, width, height, right }))(el.getBoundingClientRect());
        const label = (selector: string) => {
          const text = at(selector), own = boxOf(text.parentElement!);
          return { left: own.left, right: own.right, text: text.textContent!, size: parseFloat(getComputedStyle(text).fontSize), fade: getComputedStyle(text.parentElement!).maskImage, ink: getComputedStyle(text).color };
        };
        const opacity = (selector: string) => Number(getComputedStyle(at(selector)).opacity);
        return {
          pill: boxOf(at('#field')), back: boxOf(at('#back')), tabs: boxOf(at('#tabs')),
          host: label('.host span'), warning: label('.warning span'),
          icons: { menu: opacity('#field .menu'), reload: opacity('#field .reload'), back: opacity('#back .icon'), tabs: opacity('#tabs .icon'), glass: opacity('#back .pane') },
          chevron: getComputedStyle(at('#back')).color,
        };
      }, { state: { keyboard: KEYS_DOWN, ...state }, paint, density: PHONE.density });
    const shot = async () => {
      const file = path.join(tmp, 'phone.png');
      fs.writeFileSync(file, await page.screenshot());
      const px = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 26 });
      return (x: number, y: number) => [...px.subarray(3 * (y * width * PHONE.density + x), 3 * (y * width * PHONE.density + x) + 3)];
    };
    await run({ draw, shot });
  } finally {
    await browser.close();
  }
}

const near = (got: number, want: number, by: number, what: string) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} instead of Safari's ${want}`);
const FOLDS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1];

test('the Safari bar folds from a 222 × 48 pt pill to one 32 pt tall, as wide as its address plus 18 pt each side, and its round buttons shrink beside it', async () => {
  await onPhone(async ({ draw }) => {
    for (const address of ['example.com', 'a-longer-address.example.org']) {
      const bars: Bar[] = [];
      for (const bar of FOLDS) bars.push(await draw({ bar, address }));
      const [open, folded] = [bars[0], bars.at(-1)!];
      assert.deepEqual([open.pill.left, open.pill.top, open.pill.width, open.pill.height], [90, 792, 222, 48]);
      near(folded.pill.top, 828, 0.05, `${address}: folded top`);
      near(folded.pill.height, 32, 0.05, `${address}: folded height`);
      near(folded.pill.width, folded.host.right - folded.host.left + 36, 0.67, `${address}: folded width`);
      FOLDS.forEach((fold, i) => {
        const { pill, back, tabs } = bars[i];
        const [middle, edge] = [pill.top + pill.height / 2, pill.left];
        near(middle, 816 + 28 * fold, 0.05, `${address} at ${fold}: the pill's centre`);
        near(pill.width, 222 + (folded.pill.width - 222) * fold, 0.05, `${address} at ${fold}: the pill's width`);
        for (const [name, button] of Object.entries({ back, tabs })) {
          near(button.height, pill.height, 0.05, `${address} at ${fold}: ${name} is as tall as the pill`);
          near(button.top + button.height / 2, middle, 0.05, `${address} at ${fold}: ${name} is level with the pill`);
        }
        near(edge - (back.left + back.width / 2), 32, 0.05, `${address} at ${fold}: back stays by the pill`);
        near(tabs.left + tabs.width / 2 - (pill.left + pill.width), 32, 0.05, `${address} at ${fold}: tabs stays by the pill`);
      });
      near(open.pill.left - (open.back.left + open.back.width), 8, 0.01, 'the gap to the back button');
    }
  });
});

test('the Safari bar has one address, which shrinks smoothly from 17 to 12 pt as it folds', async () => {
  await onPhone(async ({ draw }) => {
    for (const unfolds of [false, true]) {
      const sizes: number[] = [];
      for (const bar of FOLDS) {
        const { host } = await draw({ bar, unfolds, address: 'site.app' });
        assert.equal(host.text, 'site.app');
        assert.equal(host.fade, 'none', `at ${bar} nothing of it is cut`);
        near((host.left + host.right) / 2, 201, 0.5, `at ${bar} it is centred`);
        sizes.push(host.size);
      }
      assert.deepEqual([sizes[0], sizes.at(-1)], [17, 12]);
      assert.ok(sizes.every((size, i) => !i || (size <= sizes[i - 1] && sizes[i - 1] - size < 1)), `no jump on the way: ${sizes}`);
    }
  });
});

test('an address that just fits the open Safari bar stays whole while the bar folds and opens', async () => {
  await onPhone(async ({ draw }) => {
    let address = 'a.app';
    while ((await draw({ address: `a${address}` })).host.fade === 'none') address = `a${address}`;
    for (const unfolds of [false, true]) {
      const hosts: Bar['host'][] = [];
      for (const bar of FOLDS) hosts.push((await draw({ bar, unfolds, address })).host);
      assert.deepEqual(hosts.map(({ fade }) => fade), FOLDS.map(() => 'none'), `${address}, ${unfolds ? 'opening' : 'folding'}: its start is cut`);
      assert.ok(hosts.every(({ size }, i) => !i || size < hosts[i - 1].size + 0.05), `it only shrinks: ${hosts.map(({ size }) => size)}`);
    }
  });
});

test('a dragged Safari bar keeps the room beside its address, so the address shrinks with the pill, or loses more of its start', async () => {
  await onPhone(async ({ draw }) => {
    const long = await draw({ bar: 0.2, address: 'one-very-long-preview-name.example.com' });
    assert.equal(long.host.size, 12.75);
    near(long.host.left - long.pill.left, 50, 0.1, 'from the pill to a cut address');
    near(long.pill.left + long.pill.width - long.host.right, 44, 0.1, 'from the address to the end of the pill');
    const [open, dragged] = [await draw({ address: 'staging.example' }), await draw({ bar: 0.2, address: 'staging.example' })];
    near((dragged.host.right - dragged.host.left) / (open.host.right - open.host.left), (dragged.pill.width - 94) / (open.pill.width - 94), 0.05, 'the address against its room');
  });
});

test('a long address in the Safari bar shrinks to three quarters, then loses its start in a short fade and keeps its end, open and folded', async () => {
  await onPhone(async ({ draw }) => {
    const small = await draw({ address: 'preview-1.localhost' });
    assert.ok(small.host.size < 17 && small.host.size > 12.75 && small.host.fade === 'none', `a little too long, it only shrinks: ${small.host.size} pt, ${small.host.fade}`);
    const long = 'one-very-long-preview-name-for-the-branch-number-12.and-another-long-part.example.com';
    for (const [bar, size, left, right] of [[0, 12.75, 140, 268], [1, 9, 52, 350]]) {
      const { host } = await draw({ bar, address: long });
      assert.equal(host.size, size);
      near(host.left, left, 0.1, `folded ${bar}: the address starts`);
      near(host.right, right, 0.1, `folded ${bar}: the address ends`);
      assert.match(host.fade, /^linear-gradient\(to right, rgba\(0, 0, 0, 0\), rgb\(0, 0, 0\) 10px\)$/);
    }
    const [open, folded] = [await draw({ address: long }), await draw({ address: long, bar: 1 })];
    assert.ok(open.pill.width === 222 && folded.pill.width === 334, `the folded pill stops at 334 pt: ${folded.pill.width}`);
  });
});

test('Safari\'s menu and reload icons are gone early in a fold, come back late as it opens, and its buttons follow their own curves', async () => {
  await onPhone(async ({ draw }) => {
    const safari: [boolean, number, number, number, number][] = [
      [false, 0.21, 0.35, 0.79, 1],
      [false, 0.42, 0, 0.58, 0.54],
      [false, 0.58, 0, 0.42, 0.2],
      [false, 0.86, 0, 0.14, 0],
      [true, 0.72, 0, 0, 0],
      [true, 0.45, 0.39, 0.42, 0.04],
      [true, 0.24, 0.68, 0.69, 0.32],
      [true, 0.1, 0.89, 0.89, 0.62],
    ];
    for (const [unfolds, bar, inside, buttons, glass] of safari) {
      const { icons } = await draw({ bar, unfolds });
      const when = `${unfolds ? 'opening' : 'folding'} at ${bar}`;
      near(icons.menu, inside, 0.08, `${when}: menu`);
      assert.equal(icons.reload, icons.menu);
      near(icons.tabs, buttons, 0.08, `${when}: tabs`);
      assert.equal(icons.back, icons.tabs);
      near(icons.glass, glass, 0.08, `${when}: the buttons' glass`);
    }
  });
});

test('Safari\'s back chevron is dim until there is a page to go back to', async () => {
  await onPhone(async ({ draw, shot }) => {
    const inkOf = async (back: number, tone: number) => {
      await draw({ back, tone });
      const at = await shot();
      return at(174, 2430)[0];
    };
    near(await inkOf(0, 0), 195, 4, 'dim chevron over white');
    near(await inkOf(1, 0), 15, 4, 'lit chevron over white');
    near(await inkOf(1, 1), 255, 1, 'lit chevron in dark mode');
    assert.notEqual((await draw({ back: 0 })).chevron, (await draw({ back: 1 })).chevron);
  });
});

test('over a plain http site Safari writes a grey "Not Secure" before the address and leaves the address its end', async () => {
  await onPhone(async ({ draw }) => {
    const { host, warning } = await draw({ address: 'intranet.example.com', insecure: true });
    assert.equal(warning.text, 'Not Secure — ');
    assert.equal(warning.ink, 'color(srgb 0 0 0 / 0.4)');
    near(warning.left, 140, 0.1, 'the warning starts');
    near(host.right, 268, 0.1, 'the address ends');
    near(host.left, warning.right, 0.1, 'the address follows the warning');
    near(host.size, 12.75, 0.1, 'the address is squeezed');
    assert.match(host.fade, /^linear-gradient\(to right/, 'its start fades out');
    assert.equal((await draw({ address: 'intranet.example.com' })).warning.text, '');
  });
});

test('when a looping take ends with the keyboard open, the address pill rides back down with the bar', async () => {
  await onPhone(async ({ draw }) => {
    const log = { frames: 100, events: [], keyboard: [[10, { lift: 0 }]] } as unknown as EventLog;
    const pills: Bar['pill'][] = [];
    for (const loop of [0, 0.25, 0.5, 0.75, 1]) pills.push((await draw({ keyboard: keyboardAt(log, look.keyboard, 99, loop) })).pill);
    assert.deepEqual([pills[0].top, pills[0].height], [473, 32]);
    assert.deepEqual([pills.at(-1)!.top, pills.at(-1)!.width, pills.at(-1)!.height], [792, 222, 48]);
    assert.ok(pills.every(({ top }, i) => !i || top - pills[i - 1].top > 50), `it moves the whole way: ${pills.map(({ top }) => top)}`);
  });
});

test('when the keyboard lifts the end of the page above the bar, the glass shows the page\'s last row under it, not black', async () => {
  await onPhone(async ({ draw, shot }) => {
    const page = `${plain('#ffffff')} g.fillStyle = '#1f6feb'; g.fillRect(0, 780, 402, 32);`;
    const over = async (lift: number, paint: string) => {
      await draw({ lift, keyboard: { ...KEYS_DOWN, up: 1, opacity: 1, lift } }, paint);
      const at = await shot();
      return { pill: at(480, 1490), accessory: at(724, 1617) };
    };
    assert.deepEqual(await over(410, page), await over(0, plain('#1f6feb')));
  });
});

test('the edge of Safari\'s glass matches real Safari over white, grey, black and coloured pages: a thin line outside, a soft light inside', async () => {
  const safari: [string, number[][], number[][]][] = [
    ['#ffffff', [[241, 241, 241], [231, 231, 231], [255, 255, 255], [255, 254, 254], [253, 253, 253]], [[215, 215, 215], [176, 176, 176], [249, 249, 249]]],
    ['#808080', [[114, 114, 114], [104, 104, 104], [229, 229, 229], [210, 210, 210], [195, 195, 195]], [[89, 89, 89], [52, 52, 52], [191, 191, 191]]],
    ['#000000', [[0, 0, 0], [0, 0, 0], [175, 175, 175], [152, 152, 152], [133, 133, 133]], [[0, 0, 0], [0, 0, 0], [129, 129, 129]]],
    ['#1f6feb', [[26, 98, 220], [23, 89, 210], [133, 230, 255], [123, 209, 255], [115, 191, 255]], [[18, 75, 194], [6, 41, 154], [113, 187, 255]]],
    ['#d93025', [[202, 41, 32], [191, 36, 28], [255, 171, 159], [255, 155, 143], [255, 140, 130]], [[174, 29, 22], [133, 11, 7], [255, 137, 127]]],
    ['#188038', [[20, 114, 48], [18, 104, 43], [124, 250, 164], [116, 227, 150], [110, 208, 140]], [[14, 89, 34], [4, 52, 13], [107, 204, 137]]],
  ];
  await onPhone(async ({ draw, shot }) => {
    for (const [color, top, side] of safari) {
      await draw({}, plain(color));
      const at = await shot();
      const down = [2374, 2375, 2376, 2378, 2490].map((y) => at(450, y));
      const across = [268, 269, 270].map((x) => at(x, 2448));
      const off = [...down, ...across].map((px, i) => Math.max(...px.map((c, n) => Math.abs(c - [...top, ...side][i][n]))));
      assert.ok(Math.max(...off) <= 5, `over ${color}: from the top ${JSON.stringify(down)}, from the side ${JSON.stringify(across)}`);
    }
  });
});

test('the ends of Safari\'s pill ease into its straight sides like an Apple corner, not a half circle', async () => {
  await onPhone(async ({ draw, shot }) => {
    await draw({}, plain('#000000'));
    const at = await shot();
    for (const [x, light] of [[344, 25], [350, 63], [356, 91], [362, 114], [368, 136], [380, 175]])
      near(at(x, 2376)[0], light, 8, `the pill's first row, ${((x + 0.5) / 3 - 90).toFixed(1)} pt in`);
  });
});

test('Safari\'s glass keeps wide stripes sharp but pale, and bends them near its rim', async () => {
  await onPhone(async ({ draw, shot }) => {
    await draw({}, stripes(6, 12));
    const at = await shot();
    const row = Array.from({ length: 400 }, (_, i) => at(400 + i, 2500)[0]);
    near(Math.min(...row), 192, 4, 'black stripes through the glass');
    near(Math.max(...row), 225, 4, 'white stripes through the glass');
  });
});

test('in dark mode bright strokes the size of text light Safari\'s glass only a little', async () => {
  await onPhone(async ({ draw, shot }) => {
    await draw({ tone: 1, dark: 1 }, `${plain('#111111')} g.fillStyle = '#1a1a1a'; g.fillRect(0, 731, 402, 44); g.fillStyle = '#eeeeee'; for (const x of [16, 22, 29, 34, 38, 42, 51, 57, 62]) g.fillRect(x, 751, 2, 11);`);
    const at = await shot();
    for (const [x, y, light] of [[143, 2440, 65], [143, 2420, 62], [200, 2470, 62], [210, 2440, 60], [450, 2490, 55]])
      near(at(x, y)[0], light, 4, `the glass at ${x}, ${y}`);
  });
});

test('the phone\'s signal bars are all as wide as each other, and the status icons sit where Safari has them', async () => {
  await onPhone(async ({ draw, shot }) => {
    await draw();
    const at = await shot();
    const inked = (x: number, y: number) => 1 - at(x, y)[0] / 255;
    const spans: [number, number][] = [];
    for (let x = 800, open = false; x < 1100; x++) {
      const ink = Math.max(...Array.from({ length: 50 }, (_, i) => inked(x, 72 + i))) > 0.5;
      if (ink && !open) spans.push([x, x]);
      if (ink) spans.at(-1)![1] = x + 1;
      open = ink;
    }
    const bars = spans.slice(0, 4);
    assert.deepEqual(new Set(bars.map(([from, to]) => to - from)), new Set([10]), `widths in pixels: ${bars.map(([from, to]) => to - from)}`);
    const starts = spans.map(([from]) => from / 3);
    for (const [i, want] of [277.3, 283, 288.7, 294.3, 305.7, 333].entries()) near(starts[i], want, 0.4, `status icon ${i + 1} starts`);
  });
});

test('Safari\'s glass frosts the page under it: thin dark lines melt into a bright, nearly even surface', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const glass = await page.evaluate(async ({ viewport, keyboard }) => {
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
        keyboard,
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
    }, { viewport, keyboard: KEYS_DOWN });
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
      const strip = await page.evaluate(async ({ viewport, bar, keyboard }) => {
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
          keyboard,
          address: 'example.com',
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        return { x: screen.left + 100 * pt, y: screen.top + 866 * pt, width: 48 * pt };
      }, { viewport, bar, keyboard: KEYS_DOWN });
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
      page.evaluate(async ({ color, tone, dark, keyboard }) => {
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
          keyboard,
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
      }, { color, tone, dark, keyboard: KEYS_DOWN });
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
    assert.equal(lightOverBlack.glyph, '0 0 0', 'light mode keeps dark icons over a black page');
    assert.equal(lightOverBlack.ink, '255 255 255', 'while the clock turns white over it');
    const darkOverWhite = await glass('#ffffff', 1, 0);
    assert.equal(darkOverWhite.glyph, '255 255 255', 'dark mode keeps white icons over a white page');
    assert.equal(darkOverWhite.ink, '0 0 0', 'while the clock stays black over it');
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass shades smoothly from top to bottom, the same on the bar and above the keyboard: a shallow dip near the top, a soft rim', async () => {
  const typing = { keyboard: { ...KEYS_DOWN, up: 1, opacity: 1 } };
  const safari: [string, string, object, number, [number, number], number[]][] = [
    ['the folded pill on white', '#ffffff', { bar: 1 }, 590, [828, 32], [252, 250, 249, 249, 251, 253, 253, 253]],
    ['the accessory on white', '#ffffff', typing, 724, [515, 48], [250, 249, 249, 251, 253, 253, 253, 252]],
    ['the dark open pill on a dark page', '#1a1a1a', { tone: 1 }, 396, [792, 48], [55, 53, 54, 55, 56, 55, 57, 59]],
  ];
  await onPhone(async ({ draw, shot }) => {
    for (const [name, color, state, x, [top, height], want] of safari) {
      await draw({ address: '127.0.0.1', ...state }, plain(color));
      const at = await shot();
      const got = [0.1, 0.17, 0.25, 0.33, 0.5, 0.8, 0.9, 0.95].map((down) => at(x, Math.floor((top + down * height) * PHONE.density))[0]);
      assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 2), `${name}, at 10% … 95% down: ${got} instead of Safari's ${want}`);
    }
  });
});
