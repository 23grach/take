import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../examples/demo-app/serve.mjs';
import { openTake } from '../src/drivers/web/browser.ts';
import { record } from '../src/drivers/web/record.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { keyboardAt } from '../src/compose/phone-keyboard.ts';
import { safariAt } from '../src/compose/phone-safari.ts';
import { PHONE } from '../src/take/phone-geometry.ts';
import { perform } from '../src/drivers/web/driver.ts';
import type { Clock } from '../src/drivers/web/clock.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import { fastClock, servePage } from './fixtures.ts';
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
    { do: 'click', target: { role: 'status' } },
  ]);
  const { events } = await record(take, { mode: 'studio', out: path.join(tmp, 'lift') });
  const opened = events.keyboard!.find(([, up]) => up)![0];
  const lifts = Array.from({ length: frames(PHONE.keyboard.slide) + 1 }, (_, i) => keyboardAt(events, look.keyboard, opened + i, 0).lift);
  assert.ok(lifts.every((l, i) => i === 0 || l >= lifts[i - 1] - 0.01), `the picture only rises while the keyboard comes up: ${lifts.map((l) => l.toFixed(0)).join(' ')}`);
  const [, , create, onToast] = events.steps;
  const tap = events.events.find((e) => e.type === 'down' && e.frame >= create.start)!;
  const lift = keyboardAt(events, look.keyboard, tap.frame, 0).lift;
  assert.ok(tap.type === 'down' && tap.y - lift < ABOVE_KEYBOARD, `Create is tapped ${tap.type === 'down' ? tap.y - lift : '?'} pt down, above the keyboard at ${ABOVE_KEYBOARD}`);
  const toast = onToast.target!;
  assert.ok(toast.y + toast.height <= PHONE.innerHeight.open, `the toast ends at ${toast.y + toast.height} pt, above Safari's bar`);
});

test('in a sheet that fades in around its field the caret comes when the fade is over, before the first letter', async () => {
  const site = await servePage('<!doctype html><meta name="viewport" content="width=device-width"><style>#sheet { opacity: 0; transition: opacity 0.2s } #sheet.open { opacity: 1 }</style><button onclick="sheet.classList.add(\'open\'); field.focus()">Open</button><div id="sheet"><input id="field" aria-label="Name"></div>');
  try {
    const { events } = await record(phoneTake(site.url, [{ do: 'click', target: { role: 'button', name: 'Open' } }, { do: 'type', text: 'a' }]), { mode: 'studio', out: path.join(tmp, 'sheet') });
    const [shown] = events.carets.find(([, caret]) => caret)!;
    const opened = events.keyboard!.find(([, up]) => up)![0];
    const typed = events.events.find((e) => e.type === 'key')!.frame;
    assert.ok(shown >= opened + frames(200) && shown <= typed, `the keyboard comes at ${opened}, the caret at ${shown}, the first letter at ${typed}`);
  } finally {
    await site.close();
  }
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

test('the caret stays in its field on every frame while the page glides up for the keyboard', async () => {
  const site = await servePage(`<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; height: 3000px } input { position: absolute; left: 20px; top: 600px; width: 300px; height: 44px }</style><input aria-label="City">`);
  const { browser, page } = await openTake(phoneTake(site.url, [{ do: 'type', target: { label: 'City' }, text: 'Oslo' }]));
  try {
    const log = await perform(page, phoneTake(site.url, [{ do: 'type', target: { label: 'City' }, text: 'Oslo' }]), fastClock());
    const at = <T,>(list: [number, T][], f: number) => list.findLast(([from]) => from <= f)?.[1];
    const inField = new Set<number>();
    for (let f = 0; f < log.frames; f++) {
      const caret = at(log.carets, f);
      if (caret) inField.add(Math.round(caret.y + at(log.tops!, f)!.scrollY));
    }
    assert.equal(inField.size, 1, `the caret stands ${[...inField].join(', ')} pt down the page`);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('at the end of a page Safari scrolls as far as the page goes and no further: its last line sits on the room\'s bottom edge, the field lower than the middle', async () => {
  const { typed, lift } = await typeOnPage(formPage(15, 0), '#r10');
  assert.ok(typed.scrollY > 0 && lift > 0, `the page scrolls to its end (${typed.scrollY} pt), then the picture moves up the rest (${lift} pt)`);
  assert.ok(Math.abs(typed.bottom - lift - ABOVE_KEYBOARD) <= 2, `the page ends ${typed.bottom - lift} pt down, the room ends at ${ABOVE_KEYBOARD}`);
  assert.ok(typed.centre - lift > ABOVE_KEYBOARD / 2 + 10, 'the field stays lower than the middle');
});

async function filmForm(body: string, steps: unknown[]) {
  const take = phoneTake(app.url, steps);
  const { browser, page } = await openTake(take);
  try {
    await page.route('**/form.html', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; font: 17px sans-serif } input { display: block; height: 44px; margin: 0 16px 12px; font-size: 17px }</style><body>${body}</body>` }));
    await page.goto(new URL('form.html', app.url).href);
    const filmed: { page: number; list: number; middle: number }[] = [];
    const clock = fastClock();
    const { tick } = clock;
    const log = await perform(page, take, Object.assign(Object.create(clock), {
      async tick() {
        filmed[clock.frame] = await page.evaluate(() => {
          const r = document.activeElement!.getBoundingClientRect();
          return { page: scrollY, list: document.getElementById('list')?.scrollTop ?? 0, middle: (r.top + r.bottom) / 2 };
        });
        await tick.call(clock);
      },
    }) as Clock);
    const shown = filmed.map((f, i) => ({ ...f, lift: keyboardAt(log, look.keyboard, i, 0).lift }));
    return { log, shown, typed: shown[log.steps[0].end] };
  } finally {
    await browser.close();
  }
}

const NAME_AND_CLOSE = [{ do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 }, { do: 'hold', ms: 100 }, { do: 'press', key: 'Tab' }];
const PAN = Math.round(PHONE.innerHeight.open - ABOVE_KEYBOARD);

test('a list with its own scroll stays as it was while its field is typed into: the whole window moves up, as far as Safari moves it and no further', async () => {
  const field = '<input aria-label="Name">';
  const list = (style: string, content: string) => `<div id="list" style="overflow: auto; ${style}">${content}</div>`;
  const shell = await filmForm(`<div style="position: fixed; inset: 0; height: 714px; display: flex; flex-direction: column"><header style="height: 50px">Head</header>${list('flex: 1', rows(0, 9) + field + rows(9, 20))}</div>`, NAME_AND_CLOSE.slice(0, 2));
  assert.deepEqual([shell.typed.list, shell.typed.page], [0, 0], 'neither the list nor the page scrolls');
  assert.ok(Math.abs(shell.typed.middle - shell.typed.lift - ABOVE_KEYBOARD / 2) <= 1, `the field sits in the middle of the room: ${JSON.stringify(shell.typed)}`);
  const sheet = await filmForm(`${rows(0, 40)}<div style="position: fixed; left: 0; right: 0; top: 514px; height: 200px; background: #eef">${list('height: 200px', `<div style="height: 130px"></div>${field}<div style="height: 200px"></div>`)}</div>`, NAME_AND_CLOSE.slice(0, 2));
  assert.deepEqual([sheet.typed.list, sheet.typed.lift], [0, PAN], 'a field low in a sheet: up to the end of the window');
});

test('a pinned header goes up with the page while the keyboard is up and is back at once when it goes, the page staying where it was, as in Safari', async () => {
  const { log, shown, typed } = await filmForm(`<header style="position: sticky; top: 0; height: 50px; background: #fc0">Head</header>${rows(0, 9)}<input aria-label="Name">${rows(9, 40)}`, [
    ...NAME_AND_CLOSE.slice(0, 2),
    { do: 'click', target: { css: '#r10' } },
    { do: 'hold', ms: 600 },
  ]);
  assert.ok(typed.page === 0 && typed.lift > 100, `the picture moves, header included: ${JSON.stringify(typed)}`);
  assert.ok(Math.abs(typed.middle - typed.lift - ABOVE_KEYBOARD / 2) <= 1);
  const closed = log.keyboard!.at(-1)![0];
  const lifted = shown[closed - 1].lift;
  assert.deepEqual([shown[closed].lift, shown[closed].page], [0, lifted], 'in one frame the page takes over the move');
  assert.deepEqual([shown.at(-1)!.lift, shown.at(-1)!.page], [0, lifted]);
});

test('moving to another field glides the page until that field is in the middle, and typing waits for it', async () => {
  for (const header of ['', '<header style="position: fixed; top: 0; left: 0; right: 0; height: 50px; background: #fc0">Head</header>']) {
    const { log, shown } = await filmForm(`${header}${rows(0, 9)}<input aria-label="Name">${rows(9, 2)}<input aria-label="Mail">${rows(11, 40)}`, [
      { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
      { do: 'type', target: { label: 'Mail' }, text: 'Ab', cps: 30 },
      { do: 'hold', ms: 100 },
    ]);
    const second = log.events.findLast((e) => e.type === 'up')!.frame;
    const typing = log.events.find((e) => e.type === 'key' && e.frame > second)!.frame;
    const moved = shown.map((s) => s.page + s.lift).slice(second - 12, typing + 1);
    const steps = moved.slice(1).map((y, i) => y - moved[i]);
    assert.ok(moved.at(-1)! - moved[0] > 80, `the page moves on by ${moved.at(-1)! - moved[0]} pt`);
    assert.ok(steps.every((d) => d >= -1) && Math.max(...steps) < (moved.at(-1)! - moved[0]) / 4, `in small steps: ${steps.map((d) => d.toFixed(0)).join(' ')}`);
    const { middle, lift } = shown[typing];
    assert.ok(Math.abs(middle - lift - ABOVE_KEYBOARD / 2) <= 1, `the second field is in the middle when its first letter comes: ${middle - lift}`);
  }
});

test('with the keyboard up a swipe moves the page and wins over the centring, so a field further up or down can be reached', async () => {
  for (const header of ['', '<header style="position: fixed; top: 0; left: 0; right: 0; height: 50px; background: #fc0">Head</header>'])
    for (const [first, second] of [['Name', 'Mail'], ['Mail', 'Name']]) {
      const { shown, log } = await filmForm(`${header}${rows(0, 9)}<input aria-label="Name">${rows(9, 11)}<input aria-label="Mail">${rows(20, 40)}`, [
        { do: 'type', target: { label: first }, text: 'Ab', cps: 30 },
        { do: 'type', target: { label: second }, text: 'Ab', cps: 30 },
      ]);
      const { middle, lift } = shown[log.steps[1].end - 1];
      assert.ok(Math.abs(middle - lift - ABOVE_KEYBOARD / 2) <= 1, `${second} after ${first} sits ${middle - lift} pt down`);
    }
});

test('a sign-in field rests where any other field does: Safari does not count the row for saved passwords', async () => {
  for (const field of ['<input aria-label="Name">', '<input aria-label="Name" autocomplete="username">', '<input aria-label="Name" type="password">']) {
    const { typed } = await filmForm(`${rows(0, 9)}${field}${rows(9, 40)}`, [{ do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 }]);
    assert.ok(Math.abs(typed.middle - typed.lift - ABOVE_KEYBOARD / 2) <= 1, `${field} sits ${typed.middle - typed.lift} pt down`);
  }
});

test('typing where no keyboard would come up fails in the rehearsal already, saying why, with the same words as in the recording', async () => {
  const form = '<h1>Notes</h1><input aria-label="Code" readonly><input aria-label="Amount" inputmode="none"><input aria-label="Day" type="date"><button onclick="document.querySelector(`[type=date]`).focus()">Pick</button><input aria-label="Search" autofocus>';
  const cases: [Record<string, unknown> | Record<string, unknown>[], RegExp, recorded?: true][] = [
    [{ do: 'type', target: { text: 'Notes' }, text: 'a' }, /the keyboard didn't come up: text "Notes" doesn't take text/, true],
    [{ do: 'type', target: { label: 'Code' }, text: 'a' }, /the field in focus is read-only/],
    [{ do: 'type', target: { label: 'Amount' }, text: '1' }, /inputmode="none"\): tap the page's own keys instead/],
    [{ do: 'type', target: { label: 'Day' }, text: '1' }, /opened the phone's own date picker/],
    [[{ do: 'click', target: { role: 'button', name: 'Pick' } }, { do: 'type', text: '1' }], /Apple's picker, which Take doesn't draw/],
    [{ do: 'type', text: 'a' }, /the page moved the focus there by itself.*give the step a "target"/, true],
    [{ do: 'press', key: 'Enter' }, /the page moved the focus there by itself/],
  ];
  const { browser, page } = await openTake(phoneTake(app.url, [{ do: 'hold', ms: 100 }]));
  try {
    await page.route('**/form.html', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width">${form}` }));
    for (const [step, want, recorded] of cases) {
      const said: string[] = [];
      for (const watch of recorded ? [false, true] : [false]) {
        await page.goto(new URL('form.html', app.url).href);
        said.push(await perform(page, phoneTake(app.url, [step].flat()), fastClock(), { watch }).then(() => 'nothing', (e: Error) => e.message));
      }
      assert.match(said[0], want);
      assert.equal(new Set(said).size, 1, 'the rehearsal and the recording say the same');
    }
  } finally {
    await browser.close();
  }
});
