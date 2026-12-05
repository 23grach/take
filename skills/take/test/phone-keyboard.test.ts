import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { record } from '../src/drivers/web/record.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { keyboardAt } from '../src/compose/phone-keyboard.ts';
import { safariAt } from '../src/compose/phone-safari.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage } from '../src/take/phone-geometry.ts';
import type { Event, EventLog } from '../src/drivers/web/events.ts';
import { focusedField } from '../src/drivers/web/phone-follow.ts';
import { perform } from '../src/drivers/web/driver.ts';
import type { Clock } from '../src/drivers/web/clock.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { mediaTool } from '../src/media-tools.ts';
import { fastClock } from './fixtures.ts';
import { phoneTake, rows } from './phone-fixtures.ts';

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

const ABOVE_KEYBOARD = PHONE.keyboard.top - PHONE.pageTop;

function pacedClock(): Clock {
  let frame = 0;
  let start = 0;
  return {
    fps: 60,
    get frame() {
      return frame;
    },
    async tick() {
      if (frame === 0) start = performance.now();
      frame += 1;
      const wait = start + (frame * 1000) / 60 - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    },
  };
}

const middleOf = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;

const formPage = (before: number, after: number) => `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin: 0; font: 17px sans-serif">${rows(0, before)}<div style="padding: 16px"><input aria-label="Name" style="width: 100%; box-sizing: border-box; font-size: 17px; padding: 12px"><button style="margin-top: 12px; width: 100%; padding: 12px">Send</button></div>${rows(before, after)}</body>`;

async function typeOnPage(html: string, closeOn: string) {
  const take = phoneTake(app.url, [
    { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
    { do: 'click', target: { css: closeOn } },
    { do: 'hold', ms: 600 },
  ]);
  const { browser, page } = await openTake(take);
  try {
    await page.route('**/form.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto(new URL('form.html', app.url).href);
    const seen: { centre: number; scrollY: number; bottom: number }[] = [];
    const log = await perform(page, take, fastClock(), {
      onStep: async () => void seen.push(await page.evaluate(() => {
        const r = document.querySelector('input')!.getBoundingClientRect();
        return { centre: (r.top + r.bottom) / 2, scrollY, bottom: document.scrollingElement!.scrollHeight - scrollY };
      })),
    });
    const lift = log.keyboard!.filter(([frame]) => frame <= log.steps[0].end).at(-1)![1]!.lift;
    return { log, lift, typed: seen[0], after: seen.at(-1)! };
  } finally {
    await browser.close();
  }
}

test('a text field brings up the keyboard over the page: typing waits for it, the field sits in the middle of the room above it, as in Safari, and it goes when the field loses focus', async () => {
  const take = phoneTake(app.url, [
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
    { do: 'click', target: { role: 'button', name: 'Cancel' } },
    { do: 'hold', ms: 600 },
  ]);
  const { browser, page } = await openTake(take);
  try {
    const seen: number[][] = [];
    const log = await perform(page, take, pacedClock(), {
      onStep: async (step) => void (step.do === 'type' && seen.push(await page.evaluate(() => [innerWidth, innerHeight, visualViewport!.height, document.activeElement!.getBoundingClientRect().top, document.activeElement!.getBoundingClientRect().bottom]))),
    });
    const [[width, height, visible, top, bottom]] = seen;
    assert.deepEqual([width, height, visible], [402, 714, 714], 'the page keeps its size while the keyboard is up, as in Safari');
    const changes = log.keyboard!;
    const [click, type, cancel] = log.steps;
    const opened = changes.find(([, up]) => up)!;
    assert.ok(opened[0] >= click.start, 'the keyboard comes up once the field has focus');
    const keys = log.events.filter((e) => e.type === 'key');
    assert.ok(keys[0].frame >= opened[0] + frames(PHONE.keyboard.slide), `typing starts at ${keys[0].frame}, the keyboard was up at ${opened[0] + frames(PHONE.keyboard.slide)}`);
    const { lift } = changes.filter(([frame]) => frame <= type.end).at(-1)![1]!;
    const centre = middleOf({ top, bottom }) - lift;
    assert.ok(Math.abs(centre - ABOVE_KEYBOARD / 2) <= 3, `the dialog's field is centred ${centre} pt down, the middle of the room above the keyboard is ${ABOVE_KEYBOARD / 2}`);
    const [closed, gone] = changes.at(-1)!;
    assert.equal(gone, null);
    assert.ok(closed >= cancel.start && closed <= cancel.end + frames(100), 'the keyboard goes when the tap takes focus away');
    const tap = log.events.filter((e) => e.type === 'down' && e.frame >= cancel.start)[0];
    const liftAtTap = changes.filter(([frame]) => frame <= tap.frame).at(-1)![1]!.lift;
    assert.ok(tap.type === 'down' && tap.y - liftAtTap < ABOVE_KEYBOARD, 'the finger taps above the keyboard, never through it');
  } finally {
    await browser.close();
  }
});

test('on the demo the keyboard moves the picture in one glide, the finger never taps through it, and the toast lands above Safari\'s bar', async () => {
  const take = phoneTake(app.url, [
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Moodboard', cps: 30 },
    { do: 'click', target: { role: 'button', name: 'Create', exact: true }, waitFor: { visible: { role: 'status' } } },
  ]);
  const { events } = await record(take, { mode: 'studio', out: path.join(tmp, 'lift') });
  const opened = events.keyboard!.find(([, up]) => up)![0];
  const lifts = Array.from({ length: frames(PHONE.keyboard.slide) + 1 }, (_, i) => keyboardAt(events, look.keyboard, opened + i, 0).lift);
  assert.ok(lifts.every((l, i) => i === 0 || l >= lifts[i - 1] - 0.01), `the picture only rises while the keyboard comes up: ${lifts.map((l) => l.toFixed(0)).join(' ')}`);
  const [, , create] = events.steps;
  const tap = events.events.find((e) => e.type === 'down' && e.frame >= create.start)!;
  const lift = keyboardAt(events, look.keyboard, tap.frame, 0).lift;
  assert.ok(tap.type === 'down' && tap.y - lift < ABOVE_KEYBOARD, `Create is tapped ${tap.type === 'down' ? tap.y - lift : '?'} pt down, above the keyboard at ${ABOVE_KEYBOARD}`);
  const toast = create.waitedFor!;
  assert.ok(toast.y + toast.height <= PHONE.innerHeight.open, `the toast ends at ${toast.y + toast.height} pt, above Safari's bar`);
});

test('on a long page Safari scrolls the page itself so the field sits in the middle of the room above the keyboard, and leaves it there, with its bar open, when the keyboard goes', async () => {
  const { log, lift, typed, after } = await typeOnPage(formPage(16, 30), '#r14');
  assert.equal(lift, 0, 'nothing is panned: the page scrolls, so it runs on under the keyboard');
  assert.ok(typed.scrollY > 100, `the page scrolled ${typed.scrollY} pt`);
  assert.ok(Math.abs(typed.centre - ABOVE_KEYBOARD / 2) <= 2, `the field's centre is ${typed.centre} pt down, the middle of the room is ${ABOVE_KEYBOARD / 2}`);
  assert.equal(log.keyboard!.at(-1)![1], null);
  assert.equal(after.scrollY, typed.scrollY, 'the page stays where it was scrolled once the keyboard goes');
  assert.equal(safariAt(log, log.frames - 1, 0), 0, 'Safari\'s bar is open again after the keyboard');
});

test('at the end of a page Safari scrolls as far as the page goes and no further: its last line sits on the room\'s bottom edge, the field lower than the middle', async () => {
  const { typed, lift } = await typeOnPage(formPage(15, 0), '#r10');
  assert.ok(typed.scrollY > 0 && lift > 0, `the page scrolls to its end (${typed.scrollY} pt), then the picture moves up the rest (${lift} pt)`);
  assert.ok(Math.abs(typed.bottom - lift - ABOVE_KEYBOARD) <= 2, `the page ends ${typed.bottom - lift} pt down, the room ends at ${ABOVE_KEYBOARD}`);
  assert.ok(typed.centre - lift > ABOVE_KEYBOARD / 2 + 10, 'the field stays lower than the middle');
});

test('the keyboard slides, starts a field in capitals as iOS does, presses the key being typed, shifts for capitals and switches to numbers', () => {
  const key = (frame: number, k: string): Event => ({ frame, type: 'key', key: k });
  const log = {
    frames: 200,
    events: [key(40, 'A'), key(45, 'b'), key(60, '4'), key(70, ' '), key(80, 'x')],
    keyboard: [[10, { lift: 30, previous: true, next: true }], [50, { lift: 30, previous: true, next: true }], [100, null]],
  } as unknown as EventLog;
  const kb = (f: number) => keyboardAt(log, look.keyboard, f, 0);
  const slide = frames(PHONE.keyboard.slide);
  assert.equal(kb(9).up, 0);
  assert.ok(kb(15).up > 0 && kb(15).up < 1 && kb(15).opacity === 1);
  assert.deepEqual({ up: kb(10 + slide).up, lift: kb(10 + slide).lift }, { up: 1, lift: 30 });
  assert.deepEqual([kb(20).shift, kb(20).layout, kb(20).language], [true, 'letters', 'en'], 'an empty field opens in capitals, as iOS does');
  assert.deepEqual(kb(40), { up: 1, opacity: 1, lift: 30, layout: 'letters', language: 'en', shift: true, pressed: 'a', callout: true, previous: true, next: true });
  assert.equal(kb(48).shift, false, 'shift goes off after the first letter');
  assert.deepEqual([kb(52).layout, kb(56).layout, kb(60).pressed], ['letters', 'numbers', '4']);
  assert.deepEqual([kb(70).pressed, kb(70).callout, kb(80).pressed, kb(80).shift], ['space', false, 'x', false]);
  assert.equal(kb(100 + slide).up, 0);
});

test('the accessory greys its ↑ on the first field and its ↓ on the last, and keeps them while the keyboard slides away', () => {
  const log = {
    frames: 200,
    events: [],
    keyboard: [[10, { lift: 0, previous: false, next: true }], [50, { lift: 0, previous: true, next: true }], [80, { lift: 0, previous: true, next: false }], [120, null]],
  } as unknown as EventLog;
  const arrows = (f: number) => {
    const { previous, next } = keyboardAt(log, look.keyboard, f, 0);
    return [previous, next];
  };
  assert.deepEqual([arrows(20), arrows(60), arrows(100), arrows(125)], [[false, true], [true, true], [true, false], [true, false]]);
});

test('↑ and ↓ step through the fields Safari steps through: text, text areas, editable areas and selects, never buttons, checkboxes, links, disabled or read-only fields', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 800 } });
  try {
    const page = await context.newPage();
    await page.setContent(`<input id="a"><button>b</button><input type="checkbox"><select id="sel"><option>c</option></select><input disabled><input readonly>
      <input style="display:none"><a href="#x">f</a><div id="ce" contenteditable><span>g</span></div><textarea id="ta"></textarea><input id="z"><button>after</button>`);
    const arrows = async (id: string) => {
      await page.focus('#' + id);
      const field = await page.evaluate(focusedField);
      return [field!.previous, field!.next];
    };
    assert.deepEqual(await arrows('a'), [false, true], 'the first field has nothing above it: a button, a checkbox and the rest are skipped');
    assert.deepEqual(await arrows('ce'), [true, true]);
    assert.deepEqual(await arrows('z'), [true, false], 'the last field has nothing below it: the button after it is skipped');
    await page.setContent('<input id="only"><button>go</button>');
    assert.deepEqual(await arrows('only'), [false, false], 'a single field greys both');
  } finally {
    await browser.close();
  }
});

test('Russian text is typed on the Russian keyboard, which starts a sentence in capitals and keeps its language on the numbers', () => {
  const key = (frame: number, k: string): Event => ({ frame, type: 'key', key: k });
  const log = {
    frames: 200,
    events: [key(40, 'П'), key(50, 'р'), key(60, 'и'), key(70, '.'), key(80, ' '), key(100, 'Д'), key(110, 'а')],
    keyboard: [[10, { lift: 0 }]],
  } as unknown as EventLog;
  const kb = (f: number) => keyboardAt(log, look.keyboard, f, 0);
  assert.deepEqual([kb(20).layout, kb(20).language, kb(20).shift], ['russian', 'ru', true]);
  assert.deepEqual([kb(50).pressed, kb(50).shift, kb(58).shift], ['р', false, false]);
  assert.deepEqual([kb(70).layout, kb(70).language, kb(70).pressed], ['numbers', 'ru', '.']);
  assert.deepEqual([kb(90).layout, kb(90).shift], ['russian', true], 'after a full stop and a space the next sentence starts in capitals');
  assert.deepEqual([kb(100).pressed, kb(110).shift], ['д', false]);
  const plain = keyboardAt({ frames: 50, events: [], keyboard: [[10, { lift: 0 }]] } as unknown as EventLog, look.keyboard, 40, 0);
  assert.deepEqual([plain.layout, plain.language, plain.shift], ['letters', 'en', true], 'with nothing typed the keyboard waits in English capitals');
});

test('Safari\'s keyboard is tinted like Safari\'s over a black and a white page, in light and dark, with a filled emoji key in dark', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const grey = async (color: string, tone: number, [x, y]: [number, number]) => {
      const at = await page.evaluate(async ({ viewport, color, tone, x, y }) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = viewport;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, canvas.width, canvas.height);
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
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        const fill = getComputedStyle(document.querySelector('.layout[data-layout="letters"] .emoji-fill')!).opacity;
        return { x: screen.left + x * pt, y: screen.top + y * pt, fill };
      }, { viewport, color, tone, x, y });
      const file = path.join(tmp, 'keyboard-tint.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: 1, height: 1 }, type: 'png' }));
      return { grey: execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])[0], fill: at.fill };
    };
    const back: [number, number] = [200, 812];
    const key: [number, number] = [33, 636];
    const safari: [string, number, [number, number], number][] = [
      ['#000000', 0, back, 196], ['#ffffff', 0, back, 228], ['#000000', 0, key, 248], ['#ffffff', 0, key, 255],
      ['#000000', 1, back, 32], ['#ffffff', 1, back, 55], ['#000000', 1, key, 68], ['#ffffff', 1, key, 87],
    ];
    for (const [color, tone, at, want] of safari) {
      const { grey: got } = await grey(color, tone, at);
      assert.ok(Math.abs(got - want) <= 4, `${tone ? 'dark' : 'light'} keyboard ${at === key ? 'key' : 'background'} over ${color}: ${got} instead of Safari's ${want}`);
    }
    assert.equal((await grey('#ffffff', 0, back)).fill, '0', 'light mode draws the emoji key as an outline');
    assert.equal((await grey('#ffffff', 1, back)).fill, '1', 'dark mode draws it filled, as Safari does');
  } finally {
    await browser.close();
  }
});

test('Safari greys an accessory arrow with nowhere to go to a third of its ink in light and a quarter in dark', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const ink = async (color: string, tone: number, left: number) => {
      const at = await page.evaluate(async ({ viewport, color, tone, left }) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = viewport;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, canvas.width, canvas.height);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color }] } },
          caret: null,
          finger: null,
          dark: 1 - tone,
          tone,
          lift: 0,
          bar: 0,
          keyboard: { up: 1, opacity: 1, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: false, next: true },
          address: 'example.com',
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        return { x: screen.left + left * pt, y: screen.top + 527 * pt, w: 26 * pt, h: 24 * pt };
      }, { viewport, color, tone, left });
      const file = path.join(tmp, 'accessory-arrow.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: Math.round(at.w), height: Math.round(at.h) }, type: 'png' }));
      const greys = [...execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])];
      return tone ? [Math.min(...greys), Math.max(...greys)] : [Math.max(...greys), Math.min(...greys)];
    };
    for (const [color, tone, want] of [['#ffffff', 0, 0.33], ['#000000', 1, 0.24]] as const) {
      const [glass, on] = await ink(color, tone, 82);
      const [, off] = await ink(color, tone, 28);
      const strength = (off - glass) / (on - glass);
      assert.ok(Math.abs(strength - want) <= 0.06, `${tone ? 'dark' : 'light'}: the greyed ↑ has ${strength.toFixed(2)} of the ↓'s ink instead of Safari's ${want}`);
    }
  } finally {
    await browser.close();
  }
});
