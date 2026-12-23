import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { openTake } from '../src/drivers/web/browser.ts';
import { record } from '../src/drivers/web/record.ts';
import { compose } from '../src/compose/compose.ts';
import { lookedAs } from '../src/compose/looked.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { phoneLayout } from '../src/compose/phone.ts';
import { fingerAt } from '../src/compose/phone-finger.ts';
import { validateTake } from '../src/take/format.ts';
import { PHONE } from '../src/take/phone-geometry.ts';
import type { Event, EventLog } from '../src/drivers/web/events.ts';
import { mediaTool } from '../src/media-tools.ts';
import { servePage } from './fixtures.ts';
import { phoneTake } from './phone-fixtures.ts';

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

test('a take is for a desktop unless it says phone; a phone page is 402×812, the screen below Safari\'s status band, and has no hover', () => {
  const desktop = draft({});
  assert.ok(desktop.ok && desktop.take.target.device === 'desktop');
  const phone = draft({ device: 'phone' });
  assert.ok(phone.ok);
  assert.deepEqual(phone.take.target.viewport, [402, 812]);
  const typo = draft({ device: 'phon' });
  assert.ok(!typo.ok && typo.errors.includes('target.device: must be "desktop" or "phone", got "phon" (did you mean "phone"?)'), JSON.stringify(typo));
  const sized = draft({ device: 'phone', viewport: [390, 844] });
  assert.ok(!sized.ok && sized.errors.some((e) => e.startsWith('target.viewport: a phone\'s page size comes from the look (402×812')));
  const hover = draft({ device: 'phone' }, [{ do: 'hover', target: { text: 'Pricing' } }]);
  assert.ok(!hover.ok && hover.errors.some((e) => e.startsWith('steps[0].do: a phone has no hover')));
});

test('in the plain look a phone page fills the whole 402×874 screen at 3×, and a take can turn the keyboard off', () => {
  const phone = draft({ device: 'phone' });
  assert.ok(phone.ok);
  const plain = lookedAs(phone.take, 'plain').target;
  assert.deepEqual([plain.viewport, plain.scale, plain.frame], [[402, 874], 3, 'plain']);
  assert.deepEqual(lookedAs(phone.take, 'default').target, phone.take.target);
  const desktop = draft({});
  assert.ok(desktop.ok);
  assert.deepEqual(lookedAs(desktop.take, 'plain').target, { ...desktop.take.target, frame: 'plain', viewport: [1920, 1080] });
  const off = draft({ device: 'phone', keyboard: false });
  assert.ok(off.ok && off.take.target.keyboard === false);
  const on = draft({ device: 'phone', keyboard: true });
  assert.ok(on.ok && !('keyboard' in on.take.target));
  const desk = draft({ keyboard: false });
  assert.ok(!desk.ok && desk.errors.some((e) => e.startsWith('target.keyboard: only a phone')));
  const odd = draft({ device: 'phone', keyboard: 'no' });
  assert.ok(!odd.ok && odd.errors.some((e) => e.startsWith('target.keyboard: must be true')));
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
  assert.equal(fingerAt({ ...log, noCursor: true }, look.finger, 26), null);
});

test('the finger stays where it touched the glass while the keyboard slides and the page moves under it', () => {
  const frames = 120;
  const up = (lift: number, atOnce = false) => ({ keys: 'text', lift, atOnce });
  const events: Event[] = [
    { frame: 20, type: 'down', x: 200, y: 500 },
    { frame: 27, type: 'up', x: 200, y: 500 },
    { frame: 80, type: 'down', x: 200, y: 580 },
    { frame: 87, type: 'up', x: 200, y: 580 },
  ];
  const log = { device: 'phone', frames, pointer: Array.from({ length: frames }, (_, f) => [200, f < 50 ? 500 : 580]), events, keyboard: [[28, up(300)], [88, up(30, true)], [88, null]] } as unknown as EventLog;
  const heights = (from: number, to: number) => new Set(Array.from({ length: to - from }, (_, i) => fingerAt(log, look.finger, from + i)).flatMap((finger) => (finger ? [finger.y] : [])));
  assert.deepEqual([...heights(0, 60)], [500], 'the page glides up after a tap on a field');
  assert.deepEqual([...heights(60, 120)], [280], 'the keyboard closes after a tap on a button');
});

test('the phone sits in the middle of the stage with the page filling its screen from 62 pt down, as in Safari', () => {
  const box = phoneLayout(theme, look, [402, 812]);
  const [W, H] = theme.stage.size;
  assert.ok(Math.abs(box.left * 2 + box.width - W) <= 3 && Math.abs(box.top * 2 + box.height - H) <= 3);
  assert.ok(Math.abs(box.top - theme.stage.padding) <= 1.5);
  for (const at of [box.screenLeft, box.screenTop]) assert.equal((at * theme.stage.output[0]) % W, 0, `the screen starts ${(at * theme.stage.output[0]) / W} pixels in`);
  assert.ok(Math.abs(box.pageTop - 62) < 0.5, `page starts ${box.pageTop} pt down`);
  assert.ok(Math.abs(box.contentTop - box.screenTop - 62 * box.k) < 0.5);
  assert.ok(Math.abs((box.k * 4) / 3 - 1.38) < 0.02, `${box.k} stage px per point`);
});

test('a phone opens the iPhone layout in Safari\'s 714 pt window, as Safari with its bar open', async () => {
  const take = phoneTake(app.url, [{ do: 'hold', ms: 100 }]);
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
  const take = phoneTake(app.url, [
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
  const edges = events.edges!.map(([, e]) => e);
  assert.deepEqual([edges[0].top, tops[0].depth, edges[0].page], [null, 0, 'rgb(246 245 242)'], 'at rest the top of the screen is the page behind the header, not the header');
  assert.ok(Math.max(...tops.map((t) => t.scrollY)) >= 250 && tops.some((t) => t.scrollY === 0 && t !== tops[0]), 'the page scrolls down and back up');
  const dimmed = edges.find((e) => e.top !== null);
  assert.ok(dimmed && dimmed.top !== 'rgb(255 255 255)' && dimmed.top === dimmed.bottom, `the dialog's see-through backdrop colours both strips, flat over the page: ${JSON.stringify(dimmed)}`);
  const typed = events.events.filter((e) => e.type === 'key').map((e) => (e.type === 'key' ? e.key : ''));
  assert.deepEqual(typed, ['A', 'b']);
  const video = path.join(tmp, 'phone.mp4');
  const c = await compose({ capture: out, out: video, range: [0, 5] });
  assert.deepEqual(c.size, [2560, 1440]);
  const probe = execFileSync(mediaTool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  assert.match(probe, /^2560,1440/);
});

test('the Safari bar in the video shows what the recording knows: the host the app runs on, history for the back button, a public site on plain http', async () => {
  const out = path.join(tmp, 'bar-capture');
  const { events } = await record(phoneTake(app.url, [{ do: 'hold', ms: 100 }]), { mode: 'studio', out });
  const { k, screenLeft, screenTop } = phoneLayout(theme, look, [402, 812]);
  const still = path.join(tmp, 'bar.mp4');
  const scale = theme.stage.output[0] / theme.stage.size[0];
  const bar = async (more: Partial<EventLog> = {}, address?: string) => {
    fs.writeFileSync(path.join(out, 'events.json'), JSON.stringify({ ...events, ...more }));
    await compose({ capture: out, out: still, address, range: [0, 1] });
    const [pill, back] = [[106, 190], [49, 14]].map(([x, width]) => execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', still,
      '-vf', `format=gray,crop=${[width * k, 24 * k, screenLeft + x * k, screenTop + 804 * k].map((at) => Math.round(at * scale)).join(':')}`, '-frames:v', '1', '-f', 'rawvideo', '-']));
    return { pill, back };
  };
  const apart = (a: Buffer, b: Buffer) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  const [plain, named, lit] = [await bar(), await bar({}, '127.0.0.1'), await bar({ backs: [[0, true]] })];
  assert.ok(apart(plain.pill, named.pill) < 4, 'with no address the bar shows the host without its port');
  assert.ok(Math.min(...lit.back) < Math.min(...plain.back) - 60, 'the back chevron is dark once there is a page to go back to');
  const [http, https] = [await bar({ urls: [[0, 'http://boards.app/']] }), await bar({ urls: [[0, 'https://boards.app/']] })];
  assert.ok(apart(http.pill, https.pill) > 12, 'plain http is marked Not Secure');
});

test('a plain phone take records the whole screen with no Safari parts and composes to a 1206×2622 video', async () => {
  const take = lookedAs(phoneTake(app.url, [
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Ab', cps: 30 },
  ], { scale: 1.5 }), 'plain');
  const out = path.join(tmp, 'plain-capture');
  const { events, capture } = await record(take, { mode: 'studio', out });
  assert.deepEqual(events.viewport, [402, 874]);
  assert.deepEqual(capture.size, [1206, 2622]);
  assert.deepEqual([events.tops, events.folds, events.edges], [undefined, undefined, undefined], 'no Safari bar, strips or status band to follow');
  assert.ok(events.keyboard?.length, 'the keyboard still comes up for typing');
  const video = path.join(tmp, 'plain.mp4');
  const c = await compose({ capture: out, out: video, theme: 'plain', range: [0, 5] });
  assert.deepEqual(c.size, [1206, 2622]);
  const probe = execFileSync(mediaTool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  assert.match(probe, /^1206,2622/);
  await assert.rejects(compose({ capture: out, out: path.join(tmp, 'safari.mp4'), range: [0, 5] }), /recorded for the plain phone look/);
});

test('a plain phone is held upright while it films', async () => {
  const site = await servePage('<!doctype html><meta name="viewport" content="width=device-width"><h1></h1><script>setInterval(() => { document.querySelector("h1").textContent = `${screen.orientation.type} ${screen.orientation.angle} ${matchMedia("(orientation: portrait)").matches}`; }, 20)</script>');
  try {
    const take = lookedAs(phoneTake(site.url, [{ do: 'wait', for: { visible: { role: 'heading', name: 'portrait-primary 0 true' } }, timeout: 1000 }]), 'plain');
    const { events } = await record(take, { mode: 'studio', out: path.join(tmp, 'upright') });
    assert.equal(events.steps.length, 1);
  } finally {
    await site.close();
  }
});
