import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { check, formatCheckReport, type Report } from '../src/check/check.ts';
import { contactSheet } from '../src/check/contact.ts';
import { CAPTURE_FORMAT } from '../src/drivers/web/events.ts';
import { checkOpening } from '../src/check/opening.ts';
import { filmedFor } from '../src/check/inspect.ts';
import { checkPhone, momentsOf, phoneSheet } from '../src/check/phone.ts';
import { compose } from '../src/compose/compose.ts';
import { phoneCapture, WHITE } from './phone-fixtures.ts';
import { ffmpegPath } from '../src/media-tools.ts';

let dir: string;
before(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-check-'))));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function video(name: string, { filter = '', rate = 60, extra = [] as string[], faststart = true } = {}): string {
  const out = path.join(dir, `${name}.mp4`);
  execFileSync(ffmpegPath(), ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=${rate}:duration=2`,
    '-vf', `${filter ? `${filter},` : ''}format=yuv420p`, '-c:v', 'libx264', '-crf', '18', '-color_range', 'tv',
    ...(faststart ? ['-movflags', '+faststart'] : []), ...extra, out]);
  return out;
}
const status = (r: Report, name: string) => r.findings.find((f) => f.name === name)?.status;

test('a clean video passes', async () => {
  const file = video('clean');
  const r = await check(file, { loop: false });
  assert.equal(r.ok, true, formatCheckReport(r));
  assert.deepEqual([r.width, r.height, r.fps, r.frames], [640, 360, 60, 120]);
});

test('a loop that jumps back is caught; one that returns smoothly passes', async () => {
  const pan = video('pan', { filter: 'scroll=horizontal=0.002' });
  assert.equal(status(await check(pan), 'loop seam'), 'fail');
  const back = path.join(dir, 'back.mp4');
  execFileSync(ffmpegPath(), ['-v', 'error', '-y', '-i', pan, '-filter_complex', '[0]split[a][b];[b]reverse[r];[a][r]concat=n=2:v=1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-crf', '18', back]);
  assert.equal(status(await check(back), 'loop seam'), 'pass');
});

test('a doubled frame mid-motion is caught, with its time', async () => {
  const r = await check(video('doubled', { filter: 'loop=loop=1:size=1:start=30,setpts=N/60/TB' }), { loop: false });
  assert.equal(r.ok, false);
  assert.deepEqual(r.hitches, [30]);
  assert.match(formatCheckReport(r), /✗ smoothness +1 doubled frame: motion stalls for one frame at 0\.50 s \(frame 30\)/);
});

test('motion at half the frame rate is caught; things that only pop in and out, like keys while typing, are not motion', async () => {
  const halved = await check(video('halved', { filter: 'fps=30,fps=60' }), { loop: false });
  assert.ok(halved.hitches.length > 40, `${halved.hitches.length} doubled frames`);
  const pops = video('pops', { filter: "loop=loop=119:size=1,trim=end_frame=120,setpts=N/60/TB,drawbox=x=80:y=80:w=160:h=160:c=white:t=fill:enable='between(n,30,36)+between(n,38,44)'" });
  assert.deepEqual((await check(pops, { loop: false })).hitches, []);
});

test('a doubled frame in a studio recording is the page standing still: a warning, not a failure', async () => {
  const r = await check(video('doubled', { filter: 'loop=loop=1:size=1:start=30,setpts=N/60/TB' }), { loop: false, exactFrames: true });
  assert.equal(r.ok, true);
  assert.equal(status(r, 'smoothness'), 'warn');
  assert.match(formatCheckReport(r), /⚠ smoothness +1 doubled frame: .*the page itself stood still there/);
});

test('one part of a studio picture holding for a frame while the rest moves on is no stall, as when the space between scrolled lines passes', async () => {
  const file = video('part', { filter: 'split[a][b];[a]loop=loop=1:size=1:start=30,setpts=N/60/TB[held];[b]crop=640:90:0:0,scroll=horizontal=0.02[strip];[held][strip]overlay=0:270:shortest=1' });
  assert.ok((await check(file, { loop: false })).hitches.includes(30));
  assert.deepEqual((await check(file, { loop: false, exactFrames: true })).hitches, []);
});

test('wrong frame rate, pixel format and missing fast start are flagged', async () => {
  const r = await check(video('off', { rate: 30, extra: ['-pix_fmt', 'yuv444p'], faststart: false }), { loop: false });
  assert.equal(status(r, 'frame rate'), 'warn');
  assert.equal(status(r, 'pixel format'), 'warn');
  assert.equal(status(r, 'fast start'), 'warn');
});

test('the contact sheet is written', async () => {
  const file = video('sheet', { filter: 'loop=loop=1:size=1:start=30,setpts=N/60/TB' });
  const r = await check(file, { loop: false });
  const out = path.join(dir, 'sheet.jpg');
  await contactSheet(r, out, { loop: false });
  assert.ok(fs.statSync(out).size > 50_000);
});

test('a phone video whose strips or clock are not what the page gave is caught; a correct one never is', async () => {
  const [BLUE, DARK] = ['rgb(31 111 235)', 'rgb(20 24 28)'];
  const capture = path.join(dir, 'phone', 'capture');
  const video = path.join(dir, 'phone', 'phone.mp4');
  const log = phoneCapture(capture, 40, "color=c=0x14181c,drawbox=y=0:h=120:c=0x1f6feb:t=fill:enable='lt(n,20)'", {
    edges: [[0, { page: DARK, top: BLUE, bottom: null }], [10, { page: DARK, top: BLUE, bottom: { sampled: DARK } }], [20, { page: DARK, top: null, bottom: WHITE }]],
  });
  await compose({ capture, out: video });
  const report = await check(video, { loop: false });
  const beside = { video, ...filmedFor(capture, report)! };
  const verdict = (more: Partial<Parameters<typeof checkPhone>[0]> = {}) => Object.fromEntries(checkPhone({ ...beside, ...more }).map((f) => [f.name, f]));
  assert.deepEqual(momentsOf(log), [0, 13, 16, 23, 26, 39]);
  const right = verdict();
  assert.deepEqual([right.strips.status, right.clock.status], ['pass', 'pass'], JSON.stringify(right));

  const said = (edges: NonNullable<typeof log.edges>) => verdict({ log: { ...log, edges } }).strips;
  const kept = said([log.edges![0], log.edges![1], [20, { page: DARK, top: null, bottom: 'rgb(200 30 30)' }]]);
  assert.equal(kept.status, 'fail');
  assert.match(kept.detail, /^the strip under Safari's bar has a colour the page never gave it at 0\.38 s, 0\.43 s, 0\.65 s: /);
  assert.match(said([[0, { page: DARK, top: null, bottom: null }], [5, { page: DARK, top: 'rgb(32 192 112)', bottom: null }]]).detail, /the strip behind the clock .* at 0\.13 s/);

  const stale = path.join(dir, 'phone', 'stale');
  const never = { page: DARK, top: BLUE, bottom: null };
  phoneCapture(stale, 40, "color=c=0x14181c,drawbox=y=0:h=120:c=0x1f6feb:t=fill:enable='lt(n,20)'", { edges: [[0, never]] });
  const left = path.join(dir, 'stale.mp4');
  await compose({ capture: stale, out: left });
  const old = verdict({ video: left, log: { ...log, edges: [[0, never], [20, { ...never, top: null }]] } }).strips;
  assert.match(old.detail, /behind the clock .* at 0\.43 s, 0\.65 s/, 'a strip that stays after its header left is caught');

  const { screen, device } = phoneSheet(beside)!;
  const settled = (steps: [number, number][]) => phoneSheet({ ...beside, log: { ...log, steps: steps.map(([start, end], index) => ({ index, do: 'waitFor', start, end })) } })!.steps;
  assert.deepEqual(settled([[0, 0], [0, 10], [25, 30]]), [0, 24, 39], 'each step is pictured once what it opened has settled, right before the next one');
  assert.ok(Math.abs(screen.width / screen.height - 402 / 874) < 0.003 && device.x < screen.x && device.x + device.width > screen.x + screen.width);
  const painted = (name: string, box: string) => {
    const file = path.join(dir, name);
    execFileSync(ffmpegPath(), ['-v', 'error', '-y', '-i', video, '-vf', `drawbox=${box}:t=fill`, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', file]);
    return verdict({ video: file });
  };
  assert.equal(painted('blank-clock.mp4', `x=${screen.x}:y=${screen.y + 20}:w=180:h=50:c=0x1f6feb`).clock.status, 'fail');
  assert.match(painted('half-strip.mp4', `x=${screen.x}:y=${screen.y + screen.height - 40}:w=${screen.width}:h=40:c=0x20c070`).strips.detail, /under Safari's bar/, 'a strip that is wrong only at its end is caught');
  assert.match(painted('green-top.mp4', `x=${screen.x}:y=${screen.y}:w=${screen.width}:h=30:c=0x20c070:enable='gte(n,20)'`).strips.detail, /behind the clock .* at 0\.43 s, 0\.65 s/, 'a colour above a page that gave none is caught');

  assert.equal(filmedFor(capture, { ...report, width: 1206, height: 2622 }), undefined, 'the same capture in another look is not measured by this one');
  const sheet = path.join(dir, 'phone.jpg');
  await contactSheet(report, sheet, { loop: false, phone: phoneSheet(beside) });
  assert.ok(fs.statSync(sheet).size > 50_000);
});

test('a step that looks different from its rehearsal is caught; one that matches is not', async () => {
  const { compareWithRehearsal, STEP_LIMIT } = await import('../src/check/rehearsal.ts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'take-rehearsal-'));
  try {
    const probe = path.join(dir, 'probe');
    const capture = path.join(dir, 'capture');
    fs.mkdirSync(probe);
    fs.mkdirSync(path.join(capture, 'frames'), { recursive: true });
    const img = (file: string, panel: boolean) =>
      execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=320x200', ...(panel ? ['-vf', 'drawbox=x=0:y=0:w=320:h=100:color=black:t=fill'] : []), '-frames:v', '1', '-y', file]);
    img(path.join(probe, 'step-00.png'), false);
    img(path.join(probe, 'step-01.png'), false);
    img(path.join(probe, 'step-02.png'), true);
    const frames = Array.from({ length: 30 }, (_, i) => `frames/f${String(i).padStart(5, '0')}.jpg`);
    for (const f of frames) img(path.join(capture, f), false);
    fs.writeFileSync(path.join(probe, 'probe.json'), JSON.stringify({ ok: true, title: 't', viewport: [320, 200], seconds: 1,
      shots: [0, 1, 2].map((step) => ({ step, label: '', at: 0, file: `step-0${step}.png`, outline: '', pointer: [0, 0], cursor: 'default' })) }));
    const log = { version: CAPTURE_FORMAT, title: 't', url: '', address: '', fps: 60, viewport: [320, 200], scale: 1, frames: 30, pointer: [], cursors: [], carets: [], events: [], marks: {}, loop: 'none',
      steps: [{ index: 0, do: 'click', start: 0, end: 9 }, { index: 1, do: 'click', start: 10, end: 19 }] };
    const m = compareWithRehearsal({ log: log as never, frames, captured: (f) => path.join(capture, frames[f]) }, probe)!;
    assert.deepEqual(m.map((s) => s.differs > STEP_LIMIT), [false, false, true]);
    assert.ok(m[2].frame >= 19 && m[2].frame <= 29, `compared frame ${m[2].frame}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a video that opens on empty blocks which fill in by themselves is flagged; a changing photo, a video in the page and a click are not', async () => {
  const pictures = (name: string, first: string) => {
    const folder = path.join(dir, name);
    fs.mkdirSync(folder);
    const draw = (file: string, source: string) => execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', `${source}`, '-frames:v', '1', '-y', path.join(folder, file)]);
    draw('before.jpg', `${first},pad=800:600:200:100:white`);
    draw('after.jpg', 'testsrc=s=400x300,pad=800:600:200:100:white');
    return (f: number) => path.join(folder, f < 30 ? 'before.jpg' : 'after.jpg');
  };
  const log = (more: object) => ({ fps: 60, frames: 90, viewport: [800, 600], events: [], steps: [], ...more }) as never;
  const skeleton = pictures('skeleton', 'color=0xe4e4e4:s=400x300');
  const found = checkOpening(log({}), skeleton);
  assert.equal(found.status, 'warn');
  assert.match(found.detail, /^the video opens before the page is finished: parts of it are empty in the first picture and fill in by themselves around 0\.\d s\. .*"ready"/);
  assert.equal(checkOpening(log({ events: [{ frame: 20, type: 'down', x: 1, y: 1 }] }), skeleton).status, 'pass', 'what a click brings is the story');
  assert.equal(checkOpening(log({ steps: [{ index: 0, do: 'hover', start: 10, end: 60 }] }), skeleton).status, 'pass', 'so is a menu that opens under the pointer');
  assert.equal(checkOpening(log({ videos: [[0, [{ x: 200, y: 100, width: 400, height: 300 }]]] }), skeleton).status, 'pass');
  assert.equal(checkOpening(log({}), pictures('carousel', 'testsrc2=s=400x300')).status, 'pass');
});
