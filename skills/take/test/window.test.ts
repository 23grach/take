import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser, Page } from 'playwright-core';
import { launch } from '../src/drivers/web/browser.ts';
import { perform } from '../src/drivers/web/driver.ts';
import type { CaptureInfo } from '../src/drivers/web/capture.ts';
import { followWindow, windowTrack } from '../src/drivers/web/window-follow.ts';
import { CAPTURE_FORMAT, type EventLog } from '../src/drivers/web/events.ts';
import { barColors } from '../src/compose/bar-colors.ts';
import { barLook, layout, stageHtml, themeFor } from '../src/compose/stage.ts';
import { stageLayout } from '../src/compose/stage-layout.ts';
import { lookedAs, pageProblem } from '../src/compose/looked.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { historyAt, totalFrames } from '../src/compose/timeline.ts';
import { fastClock, servePage, validTake } from './fixtures.ts';

const { theme, dir } = loadTheme();
const [BLUE, CREAM] = ['rgb(31 111 235)', 'rgb(251 241 220)'];
let browser: Browser;
let page: Page;
before(async () => {
  const opened = await launch({ viewport: { width: 1440, height: 900 } });
  browser = opened.browser;
  page = await opened.context.newPage();
});
after(async () => browser.close());

function log(frames: number, extra: Partial<EventLog> = {}): EventLog {
  return {
    version: CAPTURE_FORMAT, title: 't', url: 'http://127.0.0.1/', address: '', fps: 60, device: 'desktop', frame: 'safari', viewport: [1440, 900], scale: 1, frames,
    cursors: [[0, 'default']], carets: [[0, null]], loop: 'crossfade-to-start', pointer: Array.from({ length: frames }, () => [100, 200] as [number, number]), events: [], steps: [], marks: {}, ...extra,
  };
}

const stageOf = (viewport: [number, number]) => page.setContent(stageHtml(theme, 'boards.app', layout(theme, viewport), {}, dir));

async function placed(selector: string) {
  return page.evaluate((selector) => {
    const from = document.querySelector('.window')!.getBoundingClientRect();
    const { left, right, top, height, width } = document.querySelector(selector)!.getBoundingClientRect();
    return { left: left - from.left, right: right - from.left, width, height, middle: top + height / 2 - from.top, window: from.width };
  }, selector);
}

test('the toolbar has Safari\'s buttons in Safari\'s places, all on one line', async () => {
  await stageOf([1440, 900]);
  const order = await page.evaluate(() => [...document.querySelectorAll('.dot, .tool, .address .icon')].map((el) => el.className));
  assert.deepEqual(order, ['dot close', 'dot minimize', 'dot zoom', 'tool sidebar', 'tool back off', 'tool forward off', 'icon page-menu', 'icon reload', 'tool share', 'tool newTab', 'tool tabs']);
  const [close, minimize, sidebar, nav] = [await placed('.close'), await placed('.minimize'), await placed('.glass.sidebar'), await placed('.glass.nav')];
  assert.deepEqual([close.left, close.width, minimize.left], [19, 14, 42]);
  assert.deepEqual([sidebar.left, sidebar.width, sidebar.height, nav.left], [96, 36, 36, 140]);
  for (const part of ['.close', '.glass.sidebar', '.glass.nav', '.glass.address', '.page-menu', '.reload', '.glass.actions']) assert.equal((await placed(part)).middle, 26, part);
  const [address, menu, reload] = [await placed('.glass.address'), await placed('.page-menu'), await placed('.reload')];
  assert.ok(Math.abs(menu.left - address.left - (address.right - reload.right)) < 0.1, 'the page menu mirrors the reload button');
});

test('the address field takes 41% of the window, in the middle, and never touches a button', async () => {
  for (const viewport of [[1440, 900], [1024, 768], [800, 600], [610, 600], [700, 900]] as [number, number][]) {
    await stageOf(viewport);
    const [nav, address, actions] = [await placed('.glass.nav'), await placed('.glass.address'), await placed('.glass.actions')];
    assert.ok(address.left >= nav.right + 8 && address.right <= actions.left - 8, `${viewport}: ${nav.right} ${address.left}–${address.right} ${actions.left}`);
    assert.ok(address.width >= 248, `${viewport}: ${address.width}`);
    if (address.window < 1000) continue;
    assert.equal(address.width, Math.round(0.41 * address.window), String(viewport));
    assert.ok(Math.abs(address.left + address.right - address.window) <= 1, `${viewport}: centred`);
  }
});

test('a long address ends in dots inside the field', async () => {
  await page.setContent(stageHtml(theme, `boards.app/${'projects/'.repeat(30)}`, layout(theme, [800, 600]), {}, dir));
  const [text, menu, reload] = [await placed('.address-text'), await placed('.page-menu'), await placed('.reload')];
  assert.ok(text.left >= menu.right && text.right <= reload.left && text.height < 20, JSON.stringify([menu, text, reload]));
});

test('a page too narrow for a Mac window is turned away before recording, with what to do', () => {
  const take = (target: object, theme?: string) => lookedAs(validTake({ version: 0, title: 't', ...(theme ? { theme } : {}), target: { kind: 'web', url: 'http://localhost:3000/', ...target }, steps: [{ do: 'hold', ms: 100 }] }));
  const problem = pageProblem(take({ viewport: [390, 844] }));
  assert.match(problem ?? '', /^target\.viewport: a page 390×844 is too narrow for a Mac window: .* at least 556 wide.*"device": "phone".*"plain" theme/);
  assert.equal(pageProblem(take({ viewport: [556, 844] })), undefined);
  assert.equal(pageProblem(take({ viewport: [390, 844] }, 'plain')), undefined);
  assert.equal(pageProblem(take({ device: 'phone' })), undefined);
  assert.throws(() => stageLayout(log(10, { viewport: [390, 844] }), theme, 'default'), /too narrow for a Mac window/);
});

test('the toolbar takes the page\'s colour, and its glyphs and text turn light or dark to stay readable', async () => {
  const dark = themeFor(theme, 'dark');
  const plain = barLook(theme, 'light', null);
  assert.deepEqual([plain.tone, plain.colors.bar, plain.colors.divider], ['light', theme.window!.bar.background, theme.window!.bar.divider], 'no fixed header: the normal window');
  assert.deepEqual([barLook(theme, 'dark', null).tone, barLook(theme, 'dark', null).colors.bar], ['dark', dark.window!.bar.background]);
  const blue = barLook(theme, 'light', { color: BLUE, opacity: 1 });
  assert.deepEqual([blue.tone, blue.colors.bar, blue.colors.glyph, blue.colors.address], ['dark', BLUE, dark.window!.toolbar.glyph, dark.window!.address.color]);
  const cream = barLook(theme, 'dark', { color: CREAM, opacity: 1 });
  assert.deepEqual([cream.tone, cream.colors.bar, cream.colors.glyph], ['light', CREAM, theme.window!.toolbar.glyph], 'a light header lights the bar in dark mode too');
  assert.equal(barLook(theme, 'light', { color: 'rgb(127 127 127)', opacity: 1 }).tone, 'dark');
  assert.equal(barLook(theme, 'light', { color: 'rgb(128 128 128)', opacity: 1 }).tone, 'light');
  assert.equal(barLook(theme, 'light', { color: 'rgb(0 0 0)', opacity: 0.5 }).colors.bar, 'rgb(128 128 128)', 'a leaving colour fades into the window\'s own');

  await stageOf([1440, 900]);
  const src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"/>');
  const shown = (bar: object, history: object) => page.evaluate(async (state) => {
    await (window as unknown as { render: (s: unknown) => Promise<void> }).render(state);
    const color = (selector: string) => getComputedStyle(document.querySelector(selector)!).color;
    return { bar: getComputedStyle(document.querySelector('.bar')!).backgroundColor, back: color('.back'), forward: color('.forward'), share: color('.share'), text: color('.address-text') };
  }, { footage: { src, fade: null }, overlay: { x: 0, y: 0, cursors: [], opacity: 1, pressed: false, caret: null, keys: null }, address: 'boards.app', history, bars: [bar], dark: 0, at: 0 });
  const first = await shown(plain, { back: false, forward: false });
  assert.deepEqual([first.bar, first.text], ['rgb(255, 255, 255)', 'rgb(76, 76, 76)']);
  assert.equal(first.back, first.forward, 'both arrows are dim on the first page');
  assert.notEqual(first.back, first.share);
  const after = await shown(blue, { back: true, forward: false });
  assert.deepEqual([after.bar, after.text], ['rgb(31, 111, 235)', 'rgb(255, 255, 255)']);
  assert.equal(after.back, after.share, 'back lights up');
  assert.notEqual(after.forward, after.share);
});

test('the toolbar changes colour with the page, reads a picture where the page has no flat colour, and the loop brings the first colour back', async () => {
  const striped = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900"><rect width="1440" height="900" fill="#fff"/><rect width="1440" height="10" fill="#20c070"/></svg>');
  const edges = (top: string | { sampled: string } | null) => ({ page: 'rgb(255 255 255)', top, bottom: null });
  const recorded = log(60, { edges: [[0, edges(CREAM)], [20, edges({ sampled: 'rgb(255 255 255)' })], [40, edges(BLUE)]] });
  const info = { frames: Array.from({ length: 60 }, () => striped) } as unknown as CaptureInfo;
  const colorAt = barColors(recorded, info, page);
  assert.deepEqual(await colorAt(0, 0), { color: CREAM, opacity: 1 });
  assert.deepEqual(await colorAt(35, 0), { color: 'rgb(32 192 112)', opacity: 1 });
  assert.deepEqual(await colorAt(59, 0), { color: BLUE, opacity: 1 });
  assert.deepEqual(await colorAt(90, 1), { color: CREAM, opacity: 1 });
  assert.equal(await barColors(log(60), info, page)(10, 0), null, 'a capture without the log keeps the window\'s own colour');
});

test('the toolbar keeps the colour the page opened with once the page is clicked, typed in or scrolled, as on a Mac', async () => {
  const bar = (css = '') => `<header id="bar" style="position: fixed; top: 0; left: 0; right: 0; height: 60px; background: ${BLUE}; ${css}">Bar</header>`;
  const button = (js: string) => `<button style="position: absolute; left: 300px; top: 300px" onclick="${js}">Go</button>`;
  const later = `<div style="height: 200px">Intro</div><header style="position: sticky; top: 0; height: 60px; background: ${BLUE}">Bar</header>`;
  const click = { do: 'click', target: { role: 'button', name: 'Go' } };
  const scroll = { do: 'scroll', by: [0, 600] };
  let body = '';
  const site = await servePage((_, res) => void res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><style>body { margin: 0 }</style>${body}<div style="height: 4000px"></div>`));
  const topsOf = async (html: string, ...steps: object[]) => {
    body = html;
    await page.goto(site.url);
    const { edges } = await perform(page, validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url }, steps: [...steps, { do: 'hold', ms: 200 }] }), fastClock());
    return edges!.map(([, { top }]) => top).filter((top, i, tops) => top !== tops[i - 1]);
  };
  try {
    assert.deepEqual(await topsOf(bar() + button('bar.style.background = `green`'), click, scroll), [BLUE]);
    assert.deepEqual(await topsOf(`${bar()}<script>addEventListener('keydown', () => (bar.style.background = 'green'))</script>`, { do: 'press', key: 'a' }), [BLUE]);
    assert.deepEqual(await topsOf(button('shade.hidden = false') + '<div id="shade" hidden style="position: fixed; inset: 0; background: rgb(0 0 0 / 0.5)"></div>', click), [null], 'a dimmed page leaves the toolbar alone');
    assert.deepEqual(await topsOf(later, scroll, { do: 'scroll', by: [0, -600] }), [null], 'a header that sticks only later does not colour it');
    assert.deepEqual(await topsOf(`${later}<button style="position: fixed; left: 300px; top: 300px" onmouseenter="window.scrollTo(0, 500)">Go</button>`, { ...click, do: 'hover' }), [null, BLUE], 'pointing at the page is not touching it: the toolbar still follows');
    assert.deepEqual(await topsOf(bar() + button('bar.remove()'), click), [BLUE, null], 'a header that is gone takes its colour with it');
  } finally {
    await site.close();
  }
});

test('a desktop take logs the colour at the top of the page and which arrows Safari would light', async () => {
  const nav = '<a href="/">Home</a> <a href="/blue">Blue</a> <button onclick="history.back()">Return</button>';
  const site = await servePage((req, res) => {
    const css = req.url === '/blue' ? 'header { position: sticky; top: 0; background: rgb(31 111 235) }' : 'header { background: rgb(32 192 112) }';
    res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><style>body { margin: 0 } header { height: 60px } ${css}</style><header>${nav}</header><p style="height: 3000px">${req.url === '/blue' ? 'Blue page' : 'First page'}</p>`);
  });
  try {
    await page.goto(`${site.url}blue`);
    await page.goto(site.url);
    const take = validTake({
      version: 0, title: 't', target: { kind: 'web', url: site.url },
      steps: [{ do: 'hold', ms: 100 }, { do: 'click', target: { role: 'link', name: 'Blue' }, waitFor: { text: 'Blue page' } }, { do: 'hold', ms: 300 }, { do: 'click', target: { role: 'button', name: 'Return' }, waitFor: { text: 'First page' } }, { do: 'hold', ms: 300 }],
    });
    const recorded = await perform(page, take, fastClock());
    assert.deepEqual(recorded.edges!.map(([, { top }]) => top), [null, BLUE, null], 'a header that scrolls away leaves the window its own colour');
    assert.deepEqual(recorded.history!.map(([, now]) => now), [{ back: false, forward: false }, { back: true, forward: false }, { back: false, forward: true }], 'pages opened before filming do not light the arrow');
    assert.equal(recorded.history![0][0], 0);
    const looped = { ...recorded, loop: 'crossfade-to-start' as const };
    assert.deepEqual(historyAt(looped, theme, recorded.frames - 1), { back: false, forward: true });
    assert.deepEqual(historyAt(looped, theme, totalFrames(looped, theme) - 1), { back: false, forward: false }, 'the loop ends on the first page\'s arrows');
  } finally {
    await site.close();
  }
});

test('a page that gives way to the next while the window is read keeps the take going, with the colour of the new page', async () => {
  const site = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><style>body { margin: 0; height: 3000px } header { position: fixed; inset: 0 0 auto; height: 60px; background: ${req.url === '/next' ? CREAM : BLUE} }</style><header></header>`));
  try {
    await page.goto(site.url);
    const track = await windowTrack(page, 900, 0);
    const { cdp } = track;
    let leaving: Promise<unknown> | undefined;
    const send = (async (method: 'Page.getFrameTree') => {
      if (leaving) return cdp.send(method);
      leaving = page.goto(new URL('/next', site.url).href);
      throw new Error('Not attached to an active page');
    }) as typeof cdp.send;
    const seen = { ...track, cdp: { send } as typeof cdp };
    await followWindow(seen, page, 1, []);
    await leaving;
    await followWindow(seen, page, 2, []);
    assert.deepEqual([seen.edges[0][1].top, seen.edges.at(-1)![1].top, seen.history.at(-1)![1].back], [BLUE, CREAM, true]);
  } finally {
    await site.close();
  }
});
