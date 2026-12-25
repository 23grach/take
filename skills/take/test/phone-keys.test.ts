import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from 'playwright-core';
import { launch } from '../src/drivers/web/browser.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { keyboardAt } from '../src/compose/phone-keyboard.ts';
import { phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage } from '../src/take/phone-geometry.ts';
import type { Event, EventLog, KeyboardField, KeyboardLanguage, KeyboardUp } from '../src/drivers/web/events.ts';
import { fieldInFocus } from '../src/drivers/web/phone-field.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { keyboardShown, keyboardUp } from './phone-fixtures.ts';

const { theme } = loadTheme();
const look = theme.phone!;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-keys-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('the keyboard slides, starts a field in capitals as iOS does, presses the key being typed, shifts for capitals and switches to numbers', () => {
  const key = (frame: number, k: string): Event => ({ frame, type: 'key', key: k });
  const log = {
    frames: 200,
    events: [key(40, 'A'), key(45, 'b'), key(60, '4'), key(70, ' '), key(80, 'x')],
    keyboard: [[10, keyboardUp(10, { shift: true, lift: 30 })], [41, keyboardUp(10, { lift: 30 })], [100, null]],
  } as unknown as EventLog;
  const kb = (f: number) => keyboardAt(log, look.keyboard, f, 0);
  const slide = frames(PHONE.keyboard.slide);
  assert.equal(kb(9).up, 0);
  assert.ok(kb(15).up > 0 && kb(15).up < 1 && kb(15).opacity === 1);
  assert.deepEqual({ up: kb(10 + slide).up, lift: kb(10 + slide).lift }, { up: 1, lift: 30 });
  assert.deepEqual([kb(20).shift, kb(20).layout, kb(20).language], [true, 'letters', 'en'], 'an empty field opens in capitals, as iOS does');
  assert.deepEqual([kb(40).pressed, kb(40).shift, kb(40).layout], ['a', true, 'letters']);
  assert.equal(kb(48).shift, false, 'shift goes off after the first letter');
  assert.deepEqual([kb(52).layout, kb(56).layout, kb(60).pressed], ['letters', 'numbers', '4']);
  assert.deepEqual([kb(70).pressed, kb(80).pressed, kb(80).shift, kb(80).layout], ['space', 'x', false, 'letters']);
  assert.equal(kb(100 + slide).up, 0);
});

test('moving to a field with another keyboard changes its height at once, as in Safari, not in a glide', () => {
  const log = {
    frames: 200,
    events: [],
    keyboard: [[10, keyboardUp(10, { passwords: true })], [80, keyboardUp(80, { keys: 'email' })], [120, keyboardUp(120, { keys: 'phone' })], [160, null]],
  } as unknown as EventLog;
  const { passwordRow, pad } = PHONE.keyboard;
  assert.deepEqual([10, 79, 80, 119, 120, 159, 165].map((f) => keyboardAt(log, look.keyboard, f, 0).rise), [passwordRow, passwordRow, 0, 0, pad, pad, pad]);
});

test('every field starts on the first page of its own keys, whatever page the field before was left on, as on iOS', () => {
  const log = {
    frames: 200,
    events: [{ frame: 40, type: 'key', key: '4' }, { frame: 140, type: 'key', key: '7' }],
    keyboard: [[10, keyboardUp(10)], [60, keyboardUp(60, { keys: 'phone' })], [100, keyboardUp(100, { shift: true })], [120, keyboardUp(100)]],
  } as unknown as EventLog;
  const layouts = [20, 41, 59, 60, 99, 100, 125, 140, 160].map((f) => keyboardAt(log, look.keyboard, f, 0).layout);
  assert.deepEqual(layouts, ['letters', 'numbers', 'numbers', 'pad', 'pad', 'letters', 'letters', 'numbers', 'numbers']);
});

test('the accessory greys its ↑ on the first field and its ↓ on the last, and keeps them while the keyboard slides away', () => {
  const log = {
    frames: 200,
    events: [],
    keyboard: [[10, keyboardUp(10, { previous: false })], [50, keyboardUp(10)], [80, keyboardUp(10, { next: false })], [120, null]],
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
      const { look } = (await fieldInFocus(page))!;
      return [look.previous, look.next];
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
    keyboard: [[10, keyboardUp(10, { shift: true })], [41, keyboardUp(10)], [81, keyboardUp(10, { shift: true })], [101, keyboardUp(10)]],
  } as unknown as EventLog;
  const kb = (f: number) => keyboardAt(log, look.keyboard, f, 0);
  assert.deepEqual([kb(20).layout, kb(20).language, kb(20).shift], ['russian', 'ru', true]);
  assert.deepEqual([kb(50).pressed, kb(50).shift, kb(58).shift], ['р', false, false]);
  assert.deepEqual([kb(70).layout, kb(70).language, kb(70).pressed], ['numbers', 'ru', '.']);
  assert.deepEqual([kb(90).layout, kb(90).shift], ['russian', true], 'after a full stop and a space the next sentence starts in capitals');
  assert.deepEqual([kb(100).pressed, kb(110).shift], ['д', false]);
  const plain = keyboardAt({ frames: 50, events: [], keyboard: [[10, keyboardUp(10, { shift: true })]] } as unknown as EventLog, look.keyboard, 40, 0);
  assert.deepEqual([plain.layout, plain.language, plain.shift], ['letters', 'en', true], 'with nothing typed the keyboard waits in English capitals');
});

test('a German, French or Spanish site gets that keyboard, with accents typed on their plain letter, and Cyrillic or Latin letters decide on a Russian one', () => {
  const typed = (language: KeyboardLanguage, text: string, keys: KeyboardUp['keys'] = 'text') => {
    const events = [...text].map((key, i): Event => ({ frame: 40 + i * 30, type: 'key', key }));
    const log = { frames: 400, events, keyboard: [[10, keyboardUp(10, { language, keys })]] } as unknown as EventLog;
    return (text ? events : [{ frame: 40 }]).map(({ frame }) => {
      const { layout, pressed, language: now, bottom } = keyboardAt(log, look.keyboard, frame, 0);
      return `${now} ${layout} ${pressed} ${bottom}`;
    });
  };
  assert.deepEqual(typed('de', 'zßé1ü'), ['de german z plain', 'de german s plain', 'de german e plain', 'de numbers 1 plain', 'de german ü plain']);
  assert.deepEqual(typed('fr', "l'é"), ['fr french l plain', 'fr french ’ plain', 'fr french e plain']);
  assert.deepEqual(typed('es', 'ñá@', 'email'), ['es spanish ñ email', 'es spanish a email', 'es spanish @ email']);
  assert.deepEqual(typed('en', 'é'), ['en letters e plain']);
  assert.deepEqual([typed('de', '')[0], typed('ru', '')[0], typed('ru', 'a')[0]], ['de german null plain', 'ru russian null plain', 'en letters a plain']);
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
      const at = await page.evaluate(async ({ viewport, color, tone, x, y, keyboard }) => {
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
          keyboard,
          address: 'example.com',
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        const fill = getComputedStyle(document.querySelector('.layout[data-layout="letters"] .emoji-fill')!).opacity;
        return { x: screen.left + x * pt, y: screen.top + y * pt, fill };
      }, { viewport, color, tone, x, y, keyboard: keyboardShown() });
      const file = path.join(tmp, 'keyboard-tint.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: 1, height: 1 }, type: 'png' }));
      return { grey: execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])[0], fill: at.fill };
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
      const at = await page.evaluate(async ({ viewport, color, tone, left, top, keyboard }) => {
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
          keyboard,
          address: 'example.com',
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        return { x: screen.left + left * pt, y: screen.top + top * pt, w: 26 * pt, h: 24 * pt };
      }, { viewport, color, tone, left, top: PHONE.keyboard.accessory + 12, keyboard: keyboardShown({ previous: false }) });
      const file = path.join(tmp, 'accessory-arrow.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: Math.round(at.w), height: Math.round(at.h) }, type: 'png' }));
      const greys = [...execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])];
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

async function onPhone<T>(html: string, use: (page: Page) => Promise<T>): Promise<T> {
  const { browser, context } = await launch({ viewport: { width: 402, height: 714 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin: 0; font: 17px system-ui">${html}` }));
    await page.goto('http://phone.test/');
    return await use(page);
  } finally {
    await browser.close();
  }
}

const tap = (page: Page, css: string) => page.locator(css).tap();

test('the keyboard comes up for a tapped text field, and stays down where Safari keeps it down', async () => {
  await onPhone(`<input id="plain"><input id="readonly" readonly value="x"><input id="none" inputmode="none"><input id="date" type="date"><input id="time" type="time"><input id="disabled" disabled>
    <button id="opens" onclick="target.focus()">a</button><button id="promise" onclick="Promise.resolve().then(() => target.focus())">b</button><button id="later" onclick="setTimeout(() => target.focus(), 20)">c</button><input id="target"><input id="other">`, async (page) => {
    const settled = () => page.evaluate(() => new Promise<unknown>((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))), 30)));
    const after = async (act: () => Promise<unknown>) => {
      await page.evaluate(() => (document.activeElement as HTMLElement).blur());
      await settled();
      await act();
      await settled();
      const field = await fieldInFocus(page);
      return field && (field.silent ?? 'up');
    };
    assert.equal(await after(() => tap(page, '#plain')), 'up');
    assert.equal(await after(() => tap(page, '#readonly')), 'readonly');
    assert.equal(await after(() => tap(page, '#none')), 'inputmode');
    assert.equal(await after(() => tap(page, '#date')), 'picker');
    assert.equal(await after(() => tap(page, '#time')), 'picker');
    assert.equal(await after(() => page.locator('#disabled').tap({ force: true })), null);
    assert.equal(await after(() => page.evaluate(() => document.getElementById('target')!.focus())), 'untapped', 'focused by a script, with no tap');
    assert.equal(await after(() => tap(page, '#target')), 'up', 'tapping a field that already has focus brings it up');
    assert.equal(await after(() => tap(page, '#opens')), 'up', 'the page focuses a field while it handles the tap');
    assert.equal(await after(() => tap(page, '#promise')), 'up', 'the same in a promise');
    assert.equal(await after(() => tap(page, '#later')), 'untapped', 'a timer is too late');
    assert.equal(await after(() => tap(page, '#plain')), 'up');
    await page.evaluate(() => document.getElementById('other')!.focus());
    assert.equal((await fieldInFocus(page))!.silent, null, 'a script moving the focus on keeps the open keyboard');
    await page.evaluate(() => {
      const other = document.getElementById('other')!;
      const drawnAgain = other.cloneNode() as HTMLElement;
      other.replaceWith(drawnAgain);
      drawnAgain.focus();
    });
    assert.equal((await fieldInFocus(page))!.silent, null, 'so does a field the page draws again while it is typed into');
    await page.evaluate(() => new Promise<void>((done) => {
      const other = document.getElementById('other')!;
      const drawnAgain = other.cloneNode() as HTMLElement;
      other.replaceWith(drawnAgain);
      drawnAgain.focus();
      requestAnimationFrame(() => {
        drawnAgain.remove();
        requestAnimationFrame(() => {
          document.getElementById('plain')!.focus();
          done();
        });
      });
    }));
    await settled();
    assert.equal((await fieldInFocus(page))!.silent, null, 'and a focus that comes a frame after a field drawn again has gone');
    assert.equal(await page.evaluate(() => (document.getElementById('plain')!.style.display = 'none')) && (await fieldInFocus(page)), null, 'a field hidden while it has focus is no field');
    await settled();
    await page.evaluate(() => document.getElementById('target')!.focus());
    assert.equal((await fieldInFocus(page))!.silent, 'untapped', 'once the field is gone the keyboard has to be asked for again');
  });
});

test('a field in an iframe or a shadow root brings up the keyboard too, measured where it stands on the page', async () => {
  await onPhone(`<div style="height: 100px"></div><iframe id="frame" style="border: 5px solid; margin: 0; width: 300px; height: 80px" srcdoc="<body style='margin: 10px'><input id='inner' type='email' style='display: block; box-sizing: border-box; height: 40px'>"></iframe><div id="host"></div>
    <script>host.attachShadow({ mode: 'open' }).innerHTML = '<input id="deep" type="tel">'</script>`, async (page) => {
    await page.frameLocator('#frame').locator('#inner').tap();
    const inner = (await fieldInFocus(page))!;
    assert.deepEqual([inner.silent, inner.look.keys, inner.span], [null, 'email', [115, 155]]);
    await tap(page, '#deep');
    const deep = (await fieldInFocus(page))!;
    assert.deepEqual([deep.silent, deep.look.keys], [null, 'phone']);
  });
});

test('type and inputmode choose the keyboard, the case it starts in and whether it offers saved passwords, as in Safari', async () => {
  const cases: [string, Partial<KeyboardField>][] = [
    ['<input>', { keys: 'text', passwords: false, shift: true }],
    ['<textarea></textarea>', { keys: 'text', passwords: false, shift: true, enter: 'return' }],
    ['<div contenteditable>Hi.&nbsp;</div>', { keys: 'text', passwords: false, shift: true }],
    ['<input value="Moss gr">', { keys: 'text', passwords: false, shift: false }],
    ['<input autocapitalize="off">', { shift: false, passwords: false }],
    ['<input autocapitalize="characters" value="AB">', { shift: true }],
    ['<input autocapitalize="words" value="Anna ">', { shift: true }],
    ['<input autocorrect="off">', { passwords: false, shift: true }],
    ['<input type="email">', { keys: 'email', passwords: false, shift: false }],
    ['<input type="url">', { keys: 'url', passwords: false, shift: false }],
    ['<input type="tel">', { keys: 'phone', passwords: false }],
    ['<input type="number">', { keys: 'number', passwords: false }],
    ['<input type="search">', { keys: 'text', passwords: false, shift: true }],
    ['<input type="password">', { keys: 'password', passwords: true, shift: false }],
    ['<input autocomplete="username">', { passwords: true }],
    ['<input inputmode="email">', { keys: 'email', passwords: false }],
    ['<input inputmode="url">', { keys: 'url', passwords: false }],
    ['<input inputmode="tel">', { keys: 'phone', passwords: false }],
    ['<input inputmode="search">', { keys: 'search', passwords: false, enter: 'go' }],
    ['<input inputmode="numeric">', { keys: 'digits', passwords: false }],
    ['<input inputmode="decimal" type="number">', { keys: 'decimal', passwords: false }],
    ['<input pattern="[0-9]*">', { keys: 'digits', passwords: false }],
    ['<form><input id="first" name="login"><input type="password"></form>', { keys: 'text', passwords: true }],
  ];
  await onPhone('', async (page) => {
    for (const [html, want] of cases) {
      await page.evaluate((h) => (document.body.innerHTML = h), html);
      await page.evaluate(() => (document.querySelector('#first, input, textarea, [contenteditable]') as HTMLElement).focus());
      await page.keyboard.press('End');
      const { look } = (await fieldInFocus(page))!;
      assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, look[k as keyof KeyboardField]])), want, html);
    }
  });
});

test('enterkeyhint, the form and the field choose the return key', async () => {
  const cases: [string, KeyboardField['enter']][] = [
    ['<input>', 'return'],
    ['<form><input></form>', 'return'],
    ['<form action="/go"><input></form>', 'go'],
    ['<form action="/go"><input type="search"></form>', 'search'],
    ['<form action="/go"><textarea></textarea></form>', 'return'],
    ['<form action="/go"><input enterkeyhint="enter"></form>', 'return'],
    ...(['done', 'go', 'next', 'search', 'send'] as const).map((hint): [string, KeyboardField['enter']] => [`<textarea enterkeyhint="${hint}"></textarea>`, hint]),
  ];
  await onPhone('', async (page) => {
    for (const [html, want] of cases) {
      await page.evaluate((h) => (document.body.innerHTML = h), html);
      await page.evaluate(() => (document.querySelector('input, textarea') as HTMLElement).focus());
      assert.equal((await fieldInFocus(page))!.look.enter, want, html);
    }
  });
});

test('the accessory bar offers AutoFill Contact for fields about a person, in the words Safari looks for', async () => {
  const yes = ['<label>Full name <input></label>', '<input placeholder="Email">', '<input type="email" placeholder="Mail">', '<input aria-label="Phone">', '<input name="first_name">', '<input name="firstName">', '<textarea placeholder="Address"></textarea>', '<label>Телефон <input></label>'];
  const no = ['<input>', '<input placeholder="Message">', '<input placeholder="Search by name">', '<label>Username <input></label>', '<input name="nickname">', '<input type="password" name="name">'];
  await onPhone('', async (page) => {
    for (const [list, want] of [[yes, true], [no, false]] as const)
      for (const html of list) {
        await page.evaluate((h) => (document.body.innerHTML = h), html);
        await page.evaluate(() => (document.querySelector('input, textarea') as HTMLElement).focus());
        assert.equal((await fieldInFocus(page))!.look.autofill, want, html);
      }
  });
});

test('a focused field wears Safari\'s blue halo, unless the site draws its own ring or the field is read-only', async () => {
  await onPhone(`<style>#own:focus { outline: 2px dashed red } #none:focus { outline: none } #offset { outline-offset: 4px }</style>
    <input id="plain"><input id="own"><input id="none"><input id="offset"><input id="readonly" readonly><input id="date" type="date"><button id="button">b</button>`, async (page) => {
    const ring = (id: string) => page.evaluate((i) => {
      const s = getComputedStyle(document.getElementById(i)!);
      return s.outlineStyle === 'none' ? 'none' : `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor} ${s.outlineOffset}`;
    }, id);
    const halo = 'solid 3px rgba(0, 136, 255, 0.5)';
    await tap(page, '#plain');
    assert.equal(await ring('plain'), `${halo} 0px`);
    await tap(page, '#own');
    assert.equal(await ring('own'), 'dashed 2px rgb(255, 0, 0) 0px');
    await tap(page, '#none');
    assert.equal(await ring('none'), 'none');
    await tap(page, '#offset');
    assert.equal(await ring('offset'), `${halo} 4px`);
    await tap(page, '#readonly');
    assert.equal(await ring('readonly'), 'none');
    await tap(page, '#date');
    assert.equal(await ring('date'), 'none', 'a tapped date field opens its picker without a ring');
    await tap(page, '#button');
    assert.equal(await ring('button'), 'none', 'a tapped button gets no ring');
    await page.evaluate(() => document.getElementById('plain')!.focus());
    assert.equal(await ring('plain'), `${halo} 0px`, 'a field focused by a script still shows it');
  });
});

test('the halo rounds the corners of a square field as Safari does, and leaves an unstyled field as it was drawn', async () => {
  await onPhone(`<style>input { display: block; margin: 20px; width: 200px; height: 40px; box-sizing: border-box; caret-color: transparent }</style>
    <input id="square" style="border: 1px solid #888"><input id="unstyled">`, async (page) => {
    const pixels = async (id: string) => {
      const box = (await page.locator('#' + id).boundingBox())!;
      const file = path.join(tmp, 'halo.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: box.x - 3, y: box.y - 3, width: 10, height: 10 }, scale: 'css', type: 'png' }));
      const grey = execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      return (x: number, y: number) => grey[y * 10 + x];
    };
    await tap(page, '#square');
    const square = await pixels('square');
    assert.ok(square(0, 0) > 245 && Math.abs(square(6, 0) - square(0, 6)) <= 1 && square(6, 0) < 200, `the ring's corner is cut (${square(0, 0)}), its sides are not (${square(6, 0)})`);
    assert.ok(square(3, 3) < 160, 'the field keeps its square corner');
    const before = await pixels('unstyled');
    await tap(page, '#unstyled');
    const after = await pixels('unstyled');
    for (const at of [4, 5, 7, 9]) assert.equal(after(9, at), before(9, at), `the unstyled field looks the same ${at - 3} pt down`);
  });
});

test('symbols are typed on the page of keys they are on, #+= included, with the key lit and quotes curled as iOS curls them', () => {
  const typed = [...'a#"4[’.€ b'];
  const log = {
    frames: 400,
    events: typed.map((key, i): Event => ({ frame: 40 + i * 30, type: 'key', key })),
    keyboard: [[10, keyboardUp(10)]],
  } as unknown as EventLog;
  const seen = typed.map((_, i) => {
    const { layout, pressed } = keyboardAt(log, look.keyboard, 40 + i * 30, 0);
    return `${layout} ${pressed}`;
  });
  assert.deepEqual(seen, ['letters a', 'symbols #', 'numbers ”', 'numbers 4', 'symbols [', 'symbols ’', 'symbols .', 'symbols €', 'symbols space', 'letters b']);
  const onPad = keyboardAt({ frames: 50, events: [{ frame: 40, type: 'key', key: '+' }], keyboard: [[10, keyboardUp(10, { keys: 'phone' })]] } as unknown as EventLog, look.keyboard, 40, 0);
  assert.deepEqual([onPad.layout, onPad.pressed], ['padSymbols', '+'], 'the phone pad has its own second page');
});

interface StageState {
  color?: string;
  tone?: number;
  lift?: number;
  keyboard: object;
}

async function onStage(use: (page: Page, draw: (state: StageState) => Promise<void>) => Promise<void>) {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(phoneStageHtml(theme, look, theme.glass!, dir, phoneLayout(theme, look, viewport), viewport, 'example.com'));
    await use(page, ({ color = '#ffffff', tone = 0, lift = 0, keyboard }) =>
      page.evaluate(async ({ viewport, color, tone, lift, keyboard }) => {
        const canvas = document.createElement('canvas');
        [canvas.width, canvas.height] = viewport;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, canvas.width, canvas.height);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color }] } },
          caret: null, finger: null, dark: 1 - tone, tone, lift, bar: 0, keyboard, address: 'example.com', chin: null,
        });
      }, { viewport, color, tone, lift, keyboard }));
  } finally {
    await browser.close();
  }
}

test('the keyboard, its accessory bar and the address sit at Safari\'s heights: higher with a row for saved passwords, and a point up for a number pad', async () => {
  await onStage(async (page, draw) => {
    const heights: [Partial<KeyboardField>, object, number[]][] = [
      [{}, {}, [473, 515, 573]],
      [{ keys: 'password', passwords: true }, { rise: PHONE.keyboard.passwordRow, bottom: 'wide' }, [446, 488, 546]],
      [{ keys: 'phone' }, { rise: PHONE.keyboard.pad, layout: 'pad' }, [472, 514, 572]],
    ];
    for (const [field, more, want] of heights) {
      await draw({ keyboard: keyboardShown({ ...field, ...more }) });
      const got = await page.evaluate(() => {
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        return ['field', 'accessory', 'keyboard'].map((id) => ((document.getElementById(id)!.getBoundingClientRect().top - screen.top) / screen.width) * 402);
      });
      assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 0.5), `${JSON.stringify(field)}: address, accessory and keyboard at ${got.map((v) => v.toFixed(1))} instead of Safari's ${want}`);
    }
  });
});

test('the microphone is there for text and email, and not for web addresses and passwords', async () => {
  await onStage(async (page, draw) => {
    for (const [keys, want] of [['text', true], ['email', true], ['search', true], ['url', false], ['password', false], ['phone', false]] as const) {
      await draw({ keyboard: keyboardShown({ keys }) });
      assert.equal(await page.evaluate(() => (document.querySelector('.kb-icon.mic') as HTMLElement).offsetWidth > 0), want, keys);
    }
  });
});

test('a pressed character lights its key with a tile above it that stays on the screen; space, delete and return darken instead', async () => {
  await onStage(async (page, draw) => {
    const press = async (pressed: string, more: object = {}) => {
      await draw({ keyboard: keyboardShown({ pressed, ...more }) });
      return page.evaluate(() => {
        const [screen, tile] = ['screen', 'callout'].map((id) => document.getElementById(id)!.getBoundingClientRect());
        const lit = [...document.querySelectorAll('.key.held, .key.down')].map((e) => `${e.classList.contains('held') ? 'held' : 'down'} ${(e as HTMLElement).dataset.key}`);
        const key = document.querySelector('.key.held')?.getBoundingClientRect();
        return { lit, tile: tile.width > 0 && document.getElementById('callout')!.textContent, inside: tile.left >= screen.left && tile.right <= screen.right, above: !!key && tile.bottom <= key.top + 1 };
      });
    };
    assert.deepEqual(await press('#', { layout: 'symbols' }), { lit: ['held #'], tile: '#', inside: true, above: true });
    assert.deepEqual(await press('q', { shift: true }), { lit: ['held q'], tile: 'Q', inside: true, above: true });
    assert.deepEqual(await press('p'), { lit: ['held p'], tile: 'p', inside: true, above: true });
    for (const name of ['space', 'delete', 'return']) assert.deepEqual((({ lit, tile }) => ({ lit, tile }))(await press(name)), { lit: [`down ${name}`], tile: false });
    assert.deepEqual((await press('5', { keys: 'phone', rise: PHONE.keyboard.pad, layout: 'pad' })).lit, ['down 5'], 'a number pad has no tile');
  });
});

test('under a lifted page the accessory glass stays as light as over the page, and no line shows where the page ends', async () => {
  await onStage(async (page, draw) => {
    const look = async (color: string, tone: number, lift: number) => {
      await draw({ color, tone, lift, keyboard: keyboardShown({ keys: 'email', bottom: 'email', lift }) });
      const { clip, glass } = await page.evaluate((accessory) => {
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        const lens = document.querySelector('#accessory canvas') as HTMLCanvasElement;
        const { data } = lens.getContext('2d')!.getImageData(Math.round(lens.width / 2), 0, 1, lens.height);
        return {
          clip: { x: Math.round(screen.left + 12 * pt), y: Math.round(screen.top + 300 * pt), width: 1, height: Math.round((accessory - 6 - 300) * pt) },
          glass: [0.3, 0.5, 0.7, 0.9].map((at) => data[4 * Math.round(at * lens.height)]),
        };
      }, PHONE.keyboard.accessory);
      const file = path.join(tmp, 'lifted.png');
      fs.writeFileSync(file, await page.screenshot({ clip, type: 'png' }));
      const column = [...execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'])];
      return { glass, column };
    };
    for (const [color, tone] of [['#ffffff', 0], ['#808080', 1]] as const) {
      const still = await look(color, tone, 0);
      for (const lift of [330, 367, 390, 401, 410]) {
        const { glass, column } = await look(color, tone, lift);
        assert.ok(glass.every((v, i) => Math.abs(v - still.glass[i]) <= 2), `${color} lifted ${lift} pt: the glass is ${glass} instead of ${still.glass}`);
        assert.ok(column.every((v, i) => Math.abs(v - still.column[i]) <= 2), `${color} lifted ${lift} pt: the page's column runs from ${Math.min(...column)} to ${Math.max(...column)}`);
      }
    }
  });
});
