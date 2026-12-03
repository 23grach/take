import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch, openTake } from '../src/drivers/web/browser.ts';
import { record } from '../src/drivers/web/record.ts';
import { compose } from '../src/compose/compose.ts';
import { loadTheme, themeProblem } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { fingerAt } from '../src/compose/phone-finger.ts';
import { keyboardAt } from '../src/compose/phone-keyboard.ts';
import { chinAt, safariAt } from '../src/compose/phone-safari.ts';
import { bandAt, nextInk, pageTops, type Ink } from '../src/compose/phone-status-band.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight } from '../src/drivers/web/safari-bar.ts';
import { edgeLayers, phoneStageHtml } from '../src/compose/phone-stage.ts';
import { PHONE, phonePage, validateTake, type Take } from '../src/take/format.ts';
import type { Event, EventLog, PageTop } from '../src/drivers/web/events.ts';
import { pageChin } from '../src/drivers/web/page-chin.ts';
import { focusedField } from '../src/drivers/web/perform-state.ts';
import { pageTop } from '../src/drivers/web/page-top.ts';
import { resizeSafariWindow, rewriteSafariUnits, safariUnits, safariUnitsSettled } from '../src/drivers/web/safari-window.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { frames } from '../src/drivers/web/pacing.ts';
import type { Clock } from '../src/drivers/web/clock.ts';
import { mediaTool } from '../src/media-tools.ts';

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

const draft = (target: Record<string, unknown>, steps: unknown[] = [{ do: 'hold', ms: 100 }]) =>
  validateTake({ version: 0, title: 't', target: { kind: 'web', url: 'http://x.test/', ...target }, steps });

function phoneTake(steps: unknown[]): Take {
  const r = validateTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url: app.url, scale: 1 }, steps });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  return r.take;
}

test('a take is for a desktop unless it says phone; a phone page is 402×812, the screen below Safari\'s status band, and has no hover', () => {
  const desktop = draft({});
  assert.ok(desktop.ok && desktop.take.target.device === 'desktop');
  const phone = draft({ device: 'phone' });
  assert.ok(phone.ok);
  assert.deepEqual(phone.take.target.viewport, [402, 812]);
  const typo = draft({ device: 'phon' });
  assert.ok(!typo.ok && typo.errors.includes('target.device: must be "desktop" or "phone", got "phon" (did you mean "phone"?)'), JSON.stringify(typo));
  const sized = draft({ device: 'phone', viewport: [390, 844] });
  assert.ok(!sized.ok && sized.errors.some((e) => e.startsWith('target.viewport: a phone\'s page is always 402×812')));
  const hover = draft({ device: 'phone' }, [{ do: 'hover', target: { text: 'Pricing' } }]);
  assert.ok(!hover.ok && hover.errors.some((e) => e.startsWith('steps[0].do: a phone has no hover')));
  assert.match(themeProblem('plain', 'phone') ?? '', /no phone look/);
  assert.equal(themeProblem('default', 'phone'), undefined);
});

test('the finger shows only around a touch: it comes down, follows the touch, and lifts off', () => {
  const frames = 80;
  const events: Event[] = [
    { frame: 20, type: 'down', x: 100, y: 300 },
    { frame: 30, type: 'up', x: 100, y: 250 },
    { frame: 60, type: 'down', x: 200, y: 400 },
    { frame: 64, type: 'up', x: 200, y: 400 },
  ];
  const log = { device: 'phone', frames, pointer: Array.from({ length: frames }, (_, f) => [100, 300 - Math.max(0, f - 20) * 5]), events } as unknown as EventLog;
  const finger = (f: number) => fingerAt(log, look.finger, f);
  const { lead, lift } = look.finger;
  assert.equal(finger(20 - lead - 1), null);
  const coming = Array.from({ length: lead }, (_, i) => finger(20 - lead + i)!);
  assert.ok(coming.every((c, i) => c.x === 100 && c.y === 300 && c.opacity > 0 && c.opacity < 1 && (i === 0 || c.opacity > coming[i - 1].opacity && c.scale < coming[i - 1].scale)));
  assert.ok(coming[0].scale > 1.15 && coming[0].opacity < 0.5);
  assert.deepEqual(finger(20), { x: 100, y: 300, opacity: 1, scale: 1 });
  assert.deepEqual(finger(26), { x: 100, y: 270, opacity: 1, scale: 1 });
  const lifting = finger(31)!;
  assert.ok(lifting.x === 100 && lifting.y === 250 && lifting.opacity < 1 && lifting.scale > 1);
  assert.equal(finger(30 + lift - 1), null);
  assert.equal(finger(45), null);
  assert.ok(finger(60 - lead)!.opacity > 0);
});

test('the phone sits in the middle of the stage with the page filling its screen from 62 pt down, as in Safari', () => {
  const box = phoneLayout(theme, look, [402, 812]);
  const [W, H] = theme.stage.size;
  assert.ok(Math.abs(box.left * 2 + box.width - W) <= 1 && Math.abs(box.top * 2 + box.height - H) <= 1);
  assert.ok(Math.abs(box.top - theme.stage.padding) <= 1);
  assert.ok(Math.abs(box.pageTop - 62) < 0.5, `page starts ${box.pageTop} pt down`);
  assert.ok(Math.abs(box.contentTop - box.screenTop - 62 * box.k) < 0.5);
  assert.ok(Math.abs((box.k * 4) / 3 - 1.38) < 0.02, `${box.k} stage px per point`);
});

test('a phone opens the iPhone layout in Safari\'s 714 pt window, as Safari with its bar open', async () => {
  const take = phoneTake([{ do: 'hold', ms: 100 }]);
  const { browser, page } = await openTake(take);
  try {
    const seen = await page.evaluate(() => ({
      width: innerWidth,
      height: innerHeight,
      client: document.documentElement.clientHeight,
      visible: visualViewport!.height,
      agent: navigator.userAgent,
      hints: 'userAgentData' in navigator,
      touch: matchMedia('(pointer: coarse)').matches,
      nav: getComputedStyle(document.querySelector('.nav')!).display,
    }));
    assert.deepEqual({ ...seen, agent: /iPhone.*Version\/\S+ Mobile\/\S+ Safari/.test(seen.agent) }, { width: 402, height: 714, client: 714, visible: 714, agent: true, hints: false, touch: true, nav: 'none' });
  } finally {
    await browser.close();
  }
});

test('a phone take swipes, taps and types like a finger, and composes into the phone on the 2560×1440 video', async () => {
  const take = phoneTake([
    { do: 'scroll', by: [0, 300] },
    { do: 'scroll', by: [0, -300] },
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
  ]);
  const out = path.join(tmp, 'capture');
  const { events, capture } = await record(take, { mode: 'studio', out });
  assert.equal(events.device, 'phone');
  assert.deepEqual(events.viewport, [402, 812]);
  assert.deepEqual(capture.size, [402, 812]);
  assert.deepEqual(events.cursors, [[0, 'default']]);
  const touches = events.events.filter((e) => e.type === 'down' || e.type === 'up');
  assert.deepEqual(touches.map((e) => e.type), ['down', 'up', 'down', 'up', 'down', 'up', 'down', 'up']);
  for (const [i, sign] of [[0, 1], [2, -1]] as const) {
    const [down, up] = [touches[i], touches[i + 1]];
    assert.ok(down.type === 'down' && up.type === 'up');
    const moved = events.events.filter((e) => e.type === 'scroll' && e.frame >= down.frame && e.frame <= up.frame).reduce((sum, e) => sum + (e.type === 'scroll' ? e.dy : 0), 0);
    assert.ok(sign * (down.y - up.y) > 60 && Math.abs(down.y - up.y - moved) <= 1.5, `finger moved ${down.y - up.y}, content ${moved}`);
    const above = PHONE.innerHeight.open;
    assert.ok(down.y - (down.y - up.y) / 2 > above * 0.4 && down.y - (down.y - up.y) / 2 < above * 0.6, 'swipes run in the middle of the page above Safari\'s bar');
    assert.ok(Math.max(down.y, up.y) < above, 'the finger never touches Safari\'s bar');
    const glide = events.events.filter((e) => e.type === 'scroll' && e.frame > up.frame && e.frame < touches[i + 2].frame);
    assert.ok(glide.length > 5, 'the content glides on after the finger lifts');
  }
  const tops = events.tops!.map(([, t]) => t);
  assert.deepEqual([tops[0].cover, tops[0].depth, tops[0].color], [null, 0, 'rgb(255 255 255 / 1)'], 'at rest the top of the page is its white header');
  assert.ok(Math.max(...tops.map((t) => t.scrollY)) >= 250 && tops.some((t) => t.scrollY === 0 && t !== tops[0]), 'the page scrolls down and back up');
  const backdrop = tops.find((t) => t.depth === 812);
  assert.ok(backdrop?.cover && backdrop.cover !== 'rgb(255 255 255 / 1)' && backdrop.cover.endsWith('/ 1)'), `the dialog's see-through backdrop covers the whole page and shows flat over it: ${backdrop?.cover}`);
  const typed = events.events.filter((e) => e.type === 'key').map((e) => (e.type === 'key' ? e.key : ''));
  assert.deepEqual(typed, ['A', 'b']);
  const video = path.join(tmp, 'phone.mp4');
  const c = await compose({ capture: out, out: video, range: [0, 5] });
  assert.deepEqual(c.size, [2560, 1440]);
  const probe = execFileSync(mediaTool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  assert.match(probe, /^2560,1440/);
});

function fastClock(): Clock {
  let frame = 0;
  return { fps: 60, get frame() { return frame; }, async tick() { frame++; await new Promise((r) => setImmediate(r)); } };
}

const ABOVE_KEYBOARD = PHONE.keyboard.top - PHONE.pageTop;
const middleOf = (r: { top: number; bottom: number }) => (r.top + r.bottom) / 2;

test('a text field brings up the keyboard over the page: typing waits for it, the field sits in the middle of the room above it, as in Safari, and it goes when the field loses focus', async () => {
  const take = phoneTake([
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
    { do: 'click', target: { role: 'button', name: 'Cancel' } },
    { do: 'hold', ms: 600 },
  ]);
  const { browser, page } = await openTake(take);
  try {
    const seen: number[][] = [];
    const log = await perform(page, take, fastClock(), {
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
  const take = phoneTake([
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

const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => `<p id="r${from + i}" style="margin: 0; height: 44px; border-bottom: 1px solid #ccc">row ${from + i}</p>`).join('');
const formPage = (before: number, after: number) => `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin: 0; font: 17px sans-serif">${rows(0, before)}<div style="padding: 16px"><input aria-label="Name" style="width: 100%; box-sizing: border-box; font-size: 17px; padding: 12px"><button style="margin-top: 12px; width: 100%; padding: 12px">Send</button></div>${rows(before, after)}</body>`;

async function typeOnPage(html: string, closeOn: string) {
  const take = phoneTake([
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

test('the status bar ink switches only on a clear change of shade, and fades over a few frames', () => {
  const rule = { toDark: 0.45, toLight: 0.6, fade: 4 };
  const inkSeries = (lumas: number[]) => lumas.reduce<Ink[]>((out, luma) => [...out, nextInk(out.at(-1), luma, rule)], []);
  const inks = inkSeries([0.9, 0.5, 0.46, 0.44, 0.5, 0.59, 0.6, 0.61, 0.61, 0.61, 0.61, 0.61]);
  assert.deepEqual(inks.map((i) => i.dark), [false, false, false, true, true, true, true, false, false, false, false, false]);
  assert.deepEqual(inks.map((i) => i.amount), [0, 0, 0, 0.25, 0.5, 0.75, 1, 0.75, 0.5, 0.25, 0, 0]);
  assert.ok(inkSeries([0.7, 0.5, 0.55, 0.5, 0.55, 0.46]).every((i) => !i.dark), 'a shade between the two thresholds never flickers');
  assert.deepEqual(inkSeries([0.1]), [{ dark: true, amount: 1 }]);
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

const WHITE = 'rgb(255 255 255 / 1)';
const at = (scrollY: number, more: Partial<PageTop> = {}): PageTop => ({ scrollY, scrollHeight: 2000, inner: 0, cover: null, depth: 0, color: WHITE, ...more });

test('at rest the status bar takes the colour of the top of the page', () => {
  const tops = [at(0), at(0, { color: 'rgb(16 16 20 / 1)' })];
  assert.deepEqual(bandAt(tops, 0), { pieces: [{ top: 0, height: 62, color: WHITE }] });
  assert.deepEqual(bandAt(tops, 1), { pieces: [{ top: 0, height: 62, color: 'rgb(16 16 20 / 1)' }] });
});

test('content that has scrolled up past the page shows behind the status bar, taken from the nearest earlier frame it was on screen', () => {
  const tops = pageTops([[0, at(0, { color: 'rgb(1 2 3 / 1)' })], [1, at(30)], [2, at(100)], [4, at(1000)]], 5);
  assert.deepEqual(bandAt(tops, 1), { pieces: [{ top: 0, height: 32, color: 'rgb(1 2 3 / 1)' }, { top: 32, height: 30, frame: 0, row: 0 }] });
  assert.deepEqual(bandAt(tops, 3), { pieces: [{ top: 0, height: 62, frame: 1, row: 8 }] }, 'still the same rows once the page stops');
  assert.deepEqual(bandAt(tops, 4).pieces, [{ top: 0, height: 62, color: WHITE }], 'rows never on screen take the colour at the top of the page');
  assert.deepEqual(bandAt([at(200), at(0, { scrollHeight: 2300 }), at(200, { scrollHeight: 2300 })], 2).pieces, [{ top: 0, height: 62, frame: 1, row: 138 }], 'frames from before the page grew or shrank are never used');
});

test('a header pinned to the top fills the status band flat with its colour, whatever scrolls behind it', () => {
  const header = 'rgb(24 24 29 / 1)';
  const tops = [at(0), at(200), at(200, { cover: header, depth: 56 })];
  assert.deepEqual(bandAt(tops, 2), { pieces: [{ top: 0, height: 62, color: header }] });
  assert.deepEqual(bandAt([at(0, { cover: header, depth: 60 }), at(30)], 1).pieces, [{ top: 0, height: 62, color: WHITE }], 'rows filmed under a pinned header are never reused');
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
  const tops = [at(0), at(300), at(300, { inner: 40, color: inside }), at(0, { inner: 80 })];
  assert.deepEqual(bandAt(tops, 2).pieces, [{ top: 0, height: 62, color: inside }]);
  assert.deepEqual(bandAt(tops, 3).pieces, [{ top: 0, height: 62, color: WHITE }]);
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
  const take = phoneTake([{ do: 'scroll', by: [0, 400] }, { do: 'hold', ms: 500 }]);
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
  const take = phoneTake([{ do: 'scroll', by: [0, 400] }, { do: 'hold', ms: 500 }]);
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

const CHIN = 'rgb(20 20 21 / 1)';

test('any wide bar pinned to the bottom by its CSS is the Safari chin, in its background colour over the page, and a floating bar is not', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    const chin = async (css: string, body = '') => {
      await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; ${body} } nav { ${css} }</style><p style="height: 2000px"></p><nav></nav>`);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      return page.evaluate(pageChin);
    };
    const solid = 'position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)';
    assert.equal(await chin(solid), CHIN);
    assert.equal(await page.evaluate(() => document.querySelector('nav')!.getBoundingClientRect().bottom), PHONE.innerHeight.open, 'the bar sits at the bottom of Safari\'s window, and the chin still comes from its CSS');
    assert.equal(await chin('position: fixed; left: 0; right: 0; bottom: 16px; height: 60px; background: rgb(20, 20, 21)'), CHIN);
    assert.equal(await chin(`${solid}; backdrop-filter: blur(20px)`), CHIN, 'a blurred bar counts by its colour alone');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(31 111 235 / 0.5)'), 'rgb(143 183 245 / 1)', 'a see-through bar is its colour over the white page, flat');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(255 0 0 / 0.5)', 'background: rgb(0, 0, 0)'), 'rgb(128 0 0 / 1)', 'over a black page');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background-image: linear-gradient(red, blue)'), 'rgb(255 255 255 / 1)', 'a gradient bar has no background colour, so the chin is the page');
    assert.equal(await chin(`${solid}; translate: 0 200px`), CHIN, 'a bar slid off screen still counts');
    assert.equal(await chin('position: sticky; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)'), CHIN, 'a sticky bar counts whether or not it is stuck');
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 70%; height: 60px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin('position: fixed; left: 0; bottom: 0; width: 100%; height: 8px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin('position: fixed; left: 0; top: 0; width: 100%; height: 60px; background: rgb(20, 20, 21)'), null);
    assert.equal(await chin(`${solid}; display: none`), null);
    assert.equal(await chin(`${solid}; opacity: 0.05`), null);
    assert.equal(await chin(`${solid}; visibility: hidden`), null);
    assert.equal(await chin(''), null);
  } finally {
    await browser.close();
  }
});

test('chinAt shows a chin from the frame its bar appears and fades it out over about 0.07 s once the bar is gone', () => {
  const log = { chins: [[0, null], [10, CHIN], [40, null], [60, 'rgb(1 2 3 / 1)'], [70, CHIN]] } as unknown as EventLog;
  const fade = frames(PHONE.chinFade);
  assert.equal(chinAt(log, 9), null);
  assert.deepEqual(chinAt(log, 10), { color: CHIN, opacity: 1 });
  assert.deepEqual(chinAt(log, 39), { color: CHIN, opacity: 1 });
  const out = Array.from({ length: fade }, (_, i) => chinAt(log, 40 + i));
  assert.ok(out.every((c, i) => c?.color === CHIN && c.opacity < (i ? out[i - 1]!.opacity : 1) && c.opacity > 0), JSON.stringify(out));
  assert.equal(chinAt(log, 40 + fade), null);
  assert.deepEqual(chinAt(log, 70), { color: CHIN, opacity: 1 }, 'a new colour comes in at once');
  assert.equal(chinAt({} as EventLog, 5), null);
});

test('a phone records the chin colour while it films', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 812 }, device: 'phone' });
  try {
    const page = await context.newPage();
    await page.route('http://chin.test/', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0 } nav { position: fixed; left: 0; bottom: 0; width: 100%; height: 60px; background: rgb(20, 20, 21) }</style><nav></nav>',
    }));
    await page.goto('http://chin.test/');
    const parsed = validateTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url: 'http://chin.test/', scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
    assert.ok(parsed.ok, parsed.ok ? '' : parsed.errors.join('\n'));
    const log = await perform(page, parsed.take, fastClock());
    assert.deepEqual(log.chins, [[0, CHIN]]);
  } finally {
    await browser.close();
  }
});

test('the phone stage paints that chin from the bottom of Safari\'s window down, behind the glass, and leaves a floating page clear', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const pixel = async (at: { x: number; y: number }) => {
      const file = path.join(tmp, 'chin-pixel.png');
      fs.writeFileSync(file, await page.screenshot({ clip: { x: Math.round(at.x), y: Math.round(at.y), width: 2, height: 2 }, type: 'png' }));
      const raw = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
      return [raw[0], raw[1], raw[2]];
    };
    const sample = async (color: string | null, bar = 0, ys = [800, 775, 770], opacity = 1) => {
      const chin = color && { color, opacity };
      const spot = await page.evaluate(async ({ chin, bar, ys }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const g = canvas.getContext('2d')!;
        g.fillStyle = 'red';
        g.fillRect(0, 0, 8, 8);
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: canvas.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
          caret: null,
          finger: null,
          dark: 0,
          tone: 0,
          lift: 0,
          bar,
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address: 'example.com',
          chin,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const at = (px: number, py: number) => ({ x: screen.left + (px / 402) * screen.width, y: screen.top + (py / 874) * screen.height });
        const lens = document.querySelector('#field canvas') as HTMLCanvasElement;
        const px = lens.getContext('2d')!.getImageData(lens.width >> 1, lens.height >> 1, 1, 1).data;
        return { spots: ys.map((y) => at(16, y)), lens: [px[0], px[1], px[2]] };
      }, { chin, bar, ys });
      const [gap, seam, above] = await Promise.all(spot.spots.map(pixel));
      return { gap, seam, above, lens: spot.lens };
    };
    const solid = await sample('rgb(0 0 255 / 1)');
    assert.deepEqual(solid.gap, [0, 0, 255], 'the bottom band is the chin colour');
    assert.deepEqual(solid.seam, [0, 0, 255], 'the chin overlaps the page so no hairline shows');
    assert.deepEqual(solid.above, [255, 0, 0], 'the page above the band stays visible');
    assert.ok(solid.lens[2] > solid.lens[0] + 40, `the glass shows the page (${solid.lens.join(' ')}) instead of the chin`);
    const floating = await sample(null);
    assert.deepEqual(floating.gap, [255, 0, 0]);
    assert.ok(floating.lens[0] > floating.lens[2] + 40, `the glass hides the page (${floating.lens.join(' ')})`);
    const fading = await sample('rgb(0 0 255 / 1)', 0, [800, 775, 770], 0.5);
    assert.ok(Math.abs(fading.gap[0] - 128) <= 3 && Math.abs(fading.gap[2] - 128) <= 3, `a fading chin lets the page through: ${fading.gap}`);
    const folded = await sample('rgb(0 0 255 / 1)', 1, [840, 815, 810]);
    assert.deepEqual([folded.gap, folded.seam, folded.above], [[0, 0, 255], [0, 0, 255], [255, 0, 0]], 'with the bar folded the window is taller and the chin starts lower');
  } finally {
    await browser.close();
  }
});

test('the folded Safari bar is a pill 33 pt tall centred 30 pt above the bottom, as wide as its address plus 18 pt each side, and its address shrinks into it without fading out', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const pill = (address: string, bar = 1) =>
      page.evaluate(async ({ address, bar }) => {
        const blank = document.createElement('canvas');
        blank.width = blank.height = 8;
        await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
          footage: { src: blank.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
          caret: null,
          finger: null,
          dark: 0,
          tone: 0,
          lift: 0,
          bar,
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address,
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        const ink = [...document.querySelectorAll('#field .address')].map((el) => {
          const r = document.createRange();
          r.selectNodeContents(el);
          const box = r.getBoundingClientRect();
          return { width: box.width / pt, opacity: Number(getComputedStyle(el).opacity) };
        });
        const field = document.getElementById('field')!.getBoundingClientRect();
        const text = document.createRange();
        text.selectNodeContents(document.querySelector('#field .address.small')!);
        return { left: (field.left - screen.left) / pt, top: (field.top - screen.top) / pt, width: field.width / pt, height: field.height / pt, text: text.getBoundingClientRect().width / pt, ink };
      }, { address, bar });
    for (const address of ['example.com', 'a-much-longer-address.example.org']) {
      const p = await pill(address);
      assert.ok(Math.abs(p.height - 33) < 0.5 && Math.abs(p.top - 827.5) < 0.5, `${address}: ${p.height} pt tall from ${p.top} pt`);
      assert.ok(Math.abs(p.width - p.text - 36) < 1.5, `${address}: ${p.width} pt wide around ${p.text} pt of text`);
      assert.ok(Math.abs(p.left + p.width / 2 - 201) < 0.5, `${address}: centred`);
      const [open, half] = [await pill(address, 0), await pill(address, 0.5)];
      const [big, small] = half.ink;
      assert.ok(Math.abs(big.width - small.width) < 0.5, `${address}: halfway, the two labels are one size: ${JSON.stringify(half.ink)}`);
      assert.ok(small.width > p.ink[1].width + 1 && small.width < open.ink[0].width - 1, `${address}: halfway between the open and folded sizes`);
      for (const at of [0.25, 0.5, 0.75]) {
        const [big, small] = (await pill(address, at)).ink;
        assert.equal(Math.max(big.opacity, small.opacity), 1, `${address}: at ${at} one label is fully inked, so the address never turns grey: ${big.opacity} ${small.opacity}`);
      }
    }
  } finally {
    await browser.close();
  }
});

test('Safari\'s bar leaves "www." off the domain, before and after the page moves to another site', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'www.example.com/iphone');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const labels = () => page.$$eval('#field .address', (els) => els.map((el) => el.textContent));
    assert.deepEqual(await labels(), ['example.com', 'example.com']);
    await page.evaluate(async () => {
      const blank = document.createElement('canvas');
      blank.width = blank.height = 8;
      await (window as unknown as { render: (s: unknown) => Promise<void> }).render({
        footage: { src: blank.toDataURL(), band: { pieces: [{ top: 0, height: 62, color: 'rgb(255 255 255 / 1)' }] } },
        caret: null,
        finger: null,
        dark: 0,
        tone: 0,
        lift: 0,
        bar: 0,
        keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
        address: 'www.other.org/pricing',
        chin: null,
      });
    });
    assert.deepEqual(await labels(), ['other.org', 'other.org']);
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass frosts the page under it: thin dark lines melt into a bright, nearly even surface', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const glass = await page.evaluate(async (viewport) => {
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
        keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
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
    }, viewport);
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    for (const bar of [0, 1]) {
      const strip = await page.evaluate(async ({ viewport, bar }) => {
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
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
          address: 'example.com',
          chin: null,
        });
        const screen = document.getElementById('screen')!.getBoundingClientRect();
        const pt = screen.width / 402;
        return { x: screen.left + 100 * pt, y: screen.top + 866 * pt, width: 48 * pt };
      }, { viewport, bar });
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const glass = (color: string, tone: number, dark: number) =>
      page.evaluate(async ({ color, tone, dark }) => {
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
          keyboard: { up: 0, opacity: 0, lift: 0, layout: 'letters', language: 'en', shift: false, pressed: null, callout: false, previous: true, next: true },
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
      }, { color, tone, dark });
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
    assert.equal(lightOverBlack.glyph, '27 27 27', 'light mode keeps dark icons over a black page');
    assert.equal(lightOverBlack.ink, '255 255 255', 'while the clock turns white over it');
    const darkOverWhite = await glass('#ffffff', 1, 0);
    assert.equal(darkOverWhite.glyph, '255 255 255', 'dark mode keeps white icons over a white page');
    assert.equal(darkOverWhite.ink, '0 0 0', 'while the clock stays black over it');
  } finally {
    await browser.close();
  }
});

test('Safari\'s glass shades smoothly from top to bottom, the same on the bar and above the keyboard: a shallow dip near the top in light, a rim in dark', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
  const { browser, context } = await launch({ viewport: { width: theme.stage.size[0], height: theme.stage.size[1] } });
  try {
    const page = await context.newPage();
    await page.setContent(html);
    const rows = (color: string, tone: number, glass: string) =>
      page.evaluate(async ({ color, tone, glass }) => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const g = canvas.getContext('2d')!;
        g.fillStyle = color;
        g.fillRect(0, 0, 8, 8);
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
        const lens = document.querySelector(`#${glass} canvas`) as HTMLCanvasElement;
        const column = lens.getContext('2d')!.getImageData(Math.round(lens.width * 0.6), 0, 1, lens.height).data;
        const box = lens.getBoundingClientRect(), own = document.getElementById(glass)!.getBoundingClientRect();
        return [0.1, 0.17, 0.25, 0.33, 0.5, 0.8, 0.9, 0.95].map((at) => column[4 * Math.round(((own.top - box.top + at * own.height) / box.height) * lens.height)]);
      }, { color, tone, glass });
    const safari: [string, number, number[]][] = [
      ['#ffffff', 0, [250, 249, 249, 251, 253, 253, 253, 253]],
      ['#000000', 1, [34, 31, 31, 32, 32, 32, 34, 37]],
    ];
    for (const [color, tone, want] of safari) for (const glass of ['field', 'accessory']) {
      const got = await rows(color, tone, glass);
      assert.ok(got.every((v, i) => Math.abs(v - want[i]) <= 1), `${tone ? 'dark' : 'light'} ${glass} glass over ${color}, at 10% … 95% down: ${got} instead of Safari's ${want}`);
    }
  } finally {
    await browser.close();
  }
});

test('Safari\'s keyboard is tinted like Safari\'s over a black and a white page, in light and dark, with a filled emoji key in dark', async () => {
  const { dir } = loadTheme();
  const viewport = phonePage();
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
  const html = phoneStageHtml(theme, look, dir, phoneLayout(theme, look, viewport), viewport, 'example.com');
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
