import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake } from '../src/drivers/web/browser.ts';
import { realtimeClock } from '../src/drivers/web/clock.ts';
import { perform, performSetup } from '../src/drivers/web/driver.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { pageNotes } from '../src/drivers/web/page-watch.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import { loggingPage as page, servePage, validTake, type TestSite } from './fixtures.ts';

const PAGES: Record<string, string> = {
  '/': page(`<meta name="viewport" content="width=device-width"><style>button, a, li, canvas { display: block; margin: 12px 40px; }</style><title>Files</title>
    <a href="/terms" target="_blank" rel="noopener">Terms</a>
    <a href="/terms" target="_blank" onclick="event.stopPropagation()">Quiet terms</a>
    <button onclick="window.open('/terms', '_blank', 'noopener')">Open terms</button>
    <button onclick="fetch('/terms').then(() => window.open('/terms'))">Fetch terms</button>
    <button onclick="window.open('/terms', 'signin', 'width=500,height=600')">Sign in</button>
    <a href="/inner" target="panel">Fill panel</a><iframe name="panel" title="Panel" style="height: 60px"></iframe>
    <button id="delete" onclick="log(confirm('Delete Moodboard?')); setTimeout(() => { alert('Deleted'); log('after'); }, 700)">Delete</button>
    <button onclick="log(prompt('Name?', 'Untitled'))">Rename</button>
    <ul id="rows"><li>Brief</li><li>Sketches</li></ul><canvas id="board" width="300" height="60" style="background: #ddd"></canvas>
    <button id="press">Pressable</button><input aria-label="Search" onkeydown="log(event.key)">`, `
    const rows = document.getElementById('rows');
    rows.addEventListener('contextmenu', (e) => { e.preventDefault(); log('menu ' + e.target.textContent); });
    rows.addEventListener('click', (e) => log(['meta', 'shift', 'alt', 'ctrl'].filter((k) => e[k + 'Key']).join('+') + ' ' + e.target.textContent));
    document.getElementById('board').addEventListener('wheel', (e) => { e.preventDefault(); window.zoomed = (window.zoomed ?? 0) + (e.metaKey ? e.deltaY : 0); });
    let down;
    document.getElementById('press').addEventListener('pointerdown', () => (down = setTimeout(() => log('held'), 600)));
    document.getElementById('press').addEventListener('pointerup', () => { clearTimeout(down); log('up'); });`),
  '/terms': page('<h1>Terms</h1>'),
  '/inner': page('<p>Inner</p>'),
};

let site: TestSite;
before(async () => {
  site = await servePage((req, res) => {
    const html = PAGES[req.url ?? ''];
    res.writeHead(html ? 200 : 404, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
});
after(() => site.close());

async function play(steps: unknown[], { device = 'desktop', setup }: { device?: 'desktop' | 'phone'; setup?: unknown[] } = {}) {
  const take = validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url, scale: 1, device, ...(device === 'phone' ? {} : { viewport: [800, 700] }) }, steps, ...(setup ? { setup } : {}) });
  const { browser, page } = await openTake(take);
  try {
    let events: EventLog | undefined;
    const started = performance.now();
    await performSetup(page, take, realtimeClock());
    const setupMs = performance.now() - started;
    const error = await perform(page, take, realtimeClock(), { watch: false }).then((log) => void (events = log), (e) => (e instanceof TakeError ? e.message : `not a TakeError: ${e}`));
    return { error, setupMs, events, url: new URL(page.url()).pathname, log: await page.locator('#log').textContent(), notes: [...(events?.steps.map((s) => s.note) ?? []), ...pageNotes(page)].filter(Boolean), page: await page.evaluate(() => ({ zoomed: (window as { zoomed?: number }).zoomed, panel: document.querySelector('iframe')?.contentDocument?.body.innerText.trim(), target: document.querySelector('a')?.getAttribute('target') })) };
  } finally {
    await browser.close();
  }
}

const button = (name: string, more = {}) => ({ do: 'click', target: { role: 'button', name, exact: true }, ...more });

test('a link or button that opens a new tab opens in the same page, and a sign-in window still stops the take', async () => {
  for (const target of [{ role: 'link', name: 'Terms', exact: true }, { role: 'link', name: 'Quiet terms' }, { role: 'button', name: 'Open terms' }, { role: 'button', name: 'Fetch terms' }]) {
    const { error, url } = await play([{ do: 'click', target, waitFor: { visible: { role: 'heading', name: 'Terms' } } }]);
    assert.deepEqual([error, url], [undefined, '/terms'], JSON.stringify(target));
  }
  const phone = await play([{ do: 'click', target: { role: 'link', name: 'Terms', exact: true }, waitFor: { visible: { role: 'heading', name: 'Terms' } } }], { device: 'phone' });
  assert.deepEqual([phone.error, phone.url], [undefined, '/terms']);
  assert.match((await play([button('Sign in')])).error!, /^step 1: button "Sign in" opened a new window \(http.*\/terms\)\. Take films one page\. .*saved login/);
  assert.match((await play([{ do: 'click', target: { role: 'link', name: 'Terms', exact: true }, with: ['Meta'] }])).error!, /^step 1: link "Terms" opened a new window/);
});

test('a link aimed at a frame on the page still opens in that frame', async () => {
  const { error, url, page } = await play([{ do: 'click', target: { role: 'link', name: 'Fill panel' }, waitFor: { visible: { text: 'Inner' } } }]);
  assert.deepEqual([error, url, page.panel, page.target], [undefined, '/', 'Inner', '_blank']);
});

test('"confirm" answers OK to the windows a step opens, and says when none came', async () => {
  const deleted = await play([button('Delete', { confirm: 'ok' }), { do: 'hold', ms: 1000 }]);
  assert.match(deleted.error!, /^step 2: the page opened the browser's own alert window \("Deleted"\)\..* Give the step that opens it "confirm": "ok"/);
  const patient = await play([button('Delete', { confirm: 'ok', ms: 2000 }), { do: 'hold', ms: 300 }]);
  assert.deepEqual([patient.error, patient.log, patient.notes], [undefined, 'true;after;', []]);
  assert.equal((await play([button('Rename', { confirm: 'ok' })])).log, 'Untitled;');
  assert.deepEqual((await play([button('Pressable', { confirm: 'ok' }), { do: 'hold', ms: 100 }])).notes, ['step 1: no window opened, so its "confirm" did nothing']);
});

test('right-click, press and hold, and keys held during a click or a scroll reach the page as a person makes them', async () => {
  const row = (text: string, more: object) => ({ do: 'click', target: { text }, ...more });
  const { error, log, events, page } = await play([row('Brief', { button: 'right' }), row('Brief', { with: ['Meta'] }), row('Sketches', { with: ['Shift', 'Meta'] }), row('Brief', {}), button('Pressable'), button('Pressable', { hold: 900 }), { do: 'hover', target: { css: '#board' } }, { do: 'scroll', by: [0, 200], with: ['Meta'] }]);
  assert.equal(error, undefined);
  assert.equal(log, 'menu Brief;meta Brief;meta+shift Sketches; Brief;up;held;up;');
  assert.equal(page.zoomed, 200);
  assert.deepEqual(events!.events.flatMap((e) => (e.type === 'key' ? [e.key] : [])), ['Meta+click', 'Shift+Meta+click', 'Meta+scroll']);
  assert.match((await play([button('Pressable', { button: 'right' })])).error!, /^step 1: button "Pressable" opened the browser's own right-click menu/);
});

test('a finger can press and hold, and no right-click menu comes of it', async () => {
  const { error, log } = await play([button('Pressable', { hold: 900 }), { do: 'click', target: { text: 'Brief' }, hold: 900 }], { device: 'phone' });
  assert.equal(error, undefined);
  assert.match(log!, /^held;up;( Brief;)?$/);
});

test('a key pressed several times is pressed that often, spread over the length of the step', async () => {
  const { log, events } = await play([{ do: 'click', target: { label: 'Search' } }, { do: 'press', key: 'ArrowDown', times: 4 }, { do: 'press', key: 'ArrowUp', times: 3, ms: 2000 }, { do: 'hold', ms: 100 }]);
  assert.equal(log, 'ArrowDown;'.repeat(4) + 'ArrowUp;'.repeat(3));
  const at = events!.events.flatMap((e) => (e.type === 'key' && e.key === 'ArrowUp' ? [e.frame] : []));
  assert.ok(at[1] - at[0] >= 28 && at[2] - at[1] >= 28, `${at}`);
});

test('setup fills in a form without taking its time', async () => {
  const text = 'A long line that would take a person several seconds to type in';
  const { log, setupMs } = await play([{ do: 'hold', ms: 100 }], { setup: [{ do: 'type', target: { label: 'Search' }, text }, button('Pressable')] });
  assert.equal(log, `${[...text].join(';')};up;`);
  assert.ok(setupMs < 3500, `${setupMs}`);
});
