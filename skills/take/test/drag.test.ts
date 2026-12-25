import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openTake } from '../src/drivers/web/browser.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { record } from '../src/drivers/web/record.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import { validateTake, type Take } from '../src/take/format.ts';
import { fastClock, realtimeClock, servePage, validTake, withShortFind, type TestSite } from './fixtures.ts';

const PAGE = `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 16px system-ui; } #pad { position: absolute; left: 0; top: 0; width: 800px; height: 600px; background: #eee; }
  #sentence, #echo { position: absolute; margin: 0; font: 20px/28px sans-serif; cursor: text; user-select: text; }
  #sentence { left: 40px; top: 760px; white-space: nowrap; } #echo { left: 40px; top: 820px; }
  #go { position: absolute; left: 1100px; top: 40px; width: 140px; height: 36px; font: 16px system-ui; }
  #handle { position: absolute; left: 900px; top: 100px; padding: 8px; background: #36f; color: #fff; cursor: grab; }
  #copy { position: absolute; left: 1100px; top: 200px; width: 140px; height: 36px; font: 16px system-ui; } #tip { display: none; position: absolute; left: 1100px; top: 240px; } #copy:hover + #tip { display: block; }
  #bin { position: absolute; left: 900px; top: 400px; width: 120px; height: 80px; border: 2px dashed #999; }
</style><canvas id="pad" width="800" height="600"></canvas><div id="handle">Card</div><div id="bin" aria-label="Done column">Done</div><p id="sentence">We started this morning and kept going.</p><p id="echo">started this morning</p><button id="go" type="button">New project</button><button id="copy" type="button">Copy link</button><span id="tip" role="tooltip">Copied</span><p id="log" style="position:absolute;top:620px"></p><script>
  const log = (t) => (document.getElementById('log').textContent += t + ';');
  let moves = 0, start;
  pad.addEventListener('pointerdown', (e) => { moves = 0; start = e.clientX + ',' + e.clientY; });
  pad.addEventListener('pointermove', (e) => { if (e.buttons) moves++; });
  pad.addEventListener('pointerup', (e) => log('stroke ' + start + ' > ' + e.clientX + ',' + e.clientY + ' (' + (moves > 10 ? 'many' : moves) + ' moves)'));
  handle.addEventListener('pointerdown', () => addEventListener('pointerup', (e) => {
    const b = bin.getBoundingClientRect();
    log(e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom ? 'dropped in done' : 'dropped elsewhere');
  }, { once: true }));
</script>`;

let server: TestSite;
let base: string;
before(async () => {
  server = await servePage(PAGE);
  base = server.url;
});
after(() => server.close());

function take(steps: unknown[]): Take {
  return validTake({ version: 0, title: 'drag', target: { kind: 'web', url: base, scale: 1 }, steps });
}

async function run(steps: unknown[]) {
  const t = take(steps);
  const { browser, page } = await openTake(t);
  try {
    const log = await perform(page, t, realtimeClock(60));
    return { log, text: await page.locator('#log').textContent() };
  } finally {
    await browser.close();
  }
}

test('drags between two points with the button held the whole way', async () => {
  const { log, text } = await run([{ do: 'drag', from: [200, 150], to: [500, 400] }]);
  assert.equal(text, 'stroke 200,150 > 500,400 (many moves);');
  const [down, up] = log.events;
  assert.equal(down.type, 'down');
  assert.equal(up.type, 'up');
  assert.ok(up.frame - down.frame > 30, `held for ${up.frame - down.frame} frames: long enough to see the drag`);
});

test('drags an element onto another element', async () => {
  const { log, text } = await run([{ do: 'drag', from: { text: 'Card' }, to: { label: 'Done column' } }]);
  assert.equal(text, 'dropped in done;');
  assert.ok(log.steps[0].target, 'the grabbed element is logged for the storyboard');
});

test('a drag target that is missing stops with its name', async () => {
  await assert.rejects(withShortFind(() => run([{ do: 'drag', from: { text: 'Card' }, to: { label: 'Archive column' } }])), (e: unknown) =>
    e instanceof TakeError && /can't find .*Archive column/.test(e.message));
});

test('a drag across words selects them, with the pointer staying on the line', async () => {
  const t = take([{ do: 'select', text: 'kept going' }]);
  const { browser, page } = await openTake(t);
  try {
    const log = await perform(page, t, fastClock());
    assert.equal(await page.evaluate(() => getSelection()?.toString()), 'kept going');
    const [down, up] = log.events.filter((e) => e.type === 'down' || e.type === 'up');
    assert.equal(down.type, 'down');
    assert.equal(up.type, 'up');
    const travel = log.pointer.slice(down.frame, up.frame + 1);
    const ys = travel.map((p) => p[1]);
    assert.ok(Math.max(...ys) - Math.min(...ys) < 4, `the pointer left the line: ${Math.min(...ys)} to ${Math.max(...ys)}`);
    assert.ok(travel.at(-1)![0] > travel[0][0] + 20, 'the pointer moved across the words');
  } finally {
    await browser.close();
  }
});

test('select stops when the words are missing or shown twice', async () => {
  await assert.rejects(() => runFast([{ do: 'select', text: 'nowhere' }]), (e: unknown) => e instanceof TakeError && /can't find the text "nowhere"/.test((e as Error).message));
  await assert.rejects(() => runFast([{ do: 'select', text: 'started this morning' }]), (e: unknown) => e instanceof TakeError && /2 places show "started this morning"/.test((e as Error).message));
});

test('the closing hold moves the cursor off the words it was covering, within its own length', async () => {
  const { log } = await runFast([{ do: 'click', target: [1170, 58] }, { do: 'hold', ms: 800 }]);
  assert.deepEqual(log.steps.map((step) => step.note), [undefined, undefined]);
  const end = log.pointer.at(-1)!;
  assert.ok(Math.hypot(end[0] - 1170, end[1] - 58) > 12, `cursor stayed at ${end.join(', ')}`);
  assert.equal(log.frames - log.steps[1].start, 48);
});

test('the closing hold leaves the cursor still when moving it would close what the video shows', async () => {
  for (const step of [{ do: 'hover', target: [1170, 58] }, { do: 'click', target: [1170, 218] }]) {
    const { log } = await runFast([step, { do: 'hold', ms: 800 }]);
    assert.deepEqual(log.pointer.at(-1), step.target, step.do);
  }
});

test('a closing hold too short for the cursor to move aside keeps its length', async () => {
  const { log } = await runFast([{ do: 'click', target: [1170, 58] }, { do: 'hold', ms: 200 }]);
  assert.equal(log.frames - log.steps[1].start, 12);
  assert.match(log.steps[1].note ?? '', /covers the words/);
});

test('the cursor is said to cover words only where it rests on ones that are not what it points at', async () => {
  const notes = async (at: [number, number]) => (await runFast([{ do: 'click', target: at }, { do: 'hold', ms: 800 }, { do: 'click', target: [600, 500] }, { do: 'hold', ms: 600 }])).log.steps[1].note;
  assert.equal(await notes([1170, 58]), undefined, 'the label of the button it clicked');
  assert.match((await notes([140, 776])) ?? '', /covers the words/);
});

test('a hold on empty page leaves the cursor where it is', async () => {
  const { log } = await runFast([{ do: 'hold', ms: 100 }]);
  assert.deepEqual(log.pointer.at(-1), log.pointer[0]);
  assert.equal(log.covered, undefined);
});

test('select names the words to drag across', () => {
  const r = validateTake({ version: 0, title: 's', target: { kind: 'web', url: 'http://x.test/' }, steps: [{ do: 'select' }, { do: 'select', text: '' }] });
  assert.equal(r.ok, false);
  const errors = r.ok ? [] : r.errors;
  assert.ok(errors.some((e) => e.startsWith('steps[0]: missing "text"')));
  assert.ok(errors.some((e) => e.startsWith('steps[1].text:')));
});

async function runFast(steps: unknown[]) {
  const t = take(steps);
  const { browser, page } = await openTake(t);
  try {
    return { log: await perform(page, t, fastClock()) };
  } finally {
    await browser.close();
  }
}

test('drag points are checked against the page size', () => {
  const r = validateTake({ version: 0, title: 'd', target: { kind: 'web', url: 'http://x.test/', viewport: [1440, 900] }, steps: [
    { do: 'drag', from: [10, 10], to: [2000, 10] },
    { do: 'drag', from: 'here', to: [1, 2, 3] },
    { do: 'drag', to: [1, 1] },
  ] });
  assert.equal(r.ok, false);
  const errors = r.ok ? [] : r.errors;
  assert.ok(errors.some((e) => e === 'steps[0].to: point [2000, 10] is outside the 1440×900 page'), errors.join('\n'));
  assert.ok(errors.some((e) => e.startsWith('steps[1].from: must be an object')), errors.join('\n'));
  assert.ok(errors.some((e) => e.startsWith('steps[1].to: must be a target such as')), errors.join('\n'));
  assert.ok(errors.some((e) => e.startsWith('steps[2]: missing "from"')), errors.join('\n'));
});

test('a finger is where the page sees it in every frame of a recording, so a sheet follows it', async () => {
  let seen = '';
  const site = await servePage((req, res) => {
    if (req.url!.startsWith('/seen?')) seen = decodeURIComponent(req.url!.slice(6));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><div role="button" aria-label="Sheet" style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#eee;touch-action:none"></div><script>
      const sheet = document.querySelector('div'); const all = [];
      for (const type of ['pointerdown', 'pointermove']) sheet.addEventListener(type, (e) => all.push([e.clientY, e.screenY, e.movementY]));
      sheet.addEventListener('pointerup', () => fetch('/seen?' + encodeURIComponent(JSON.stringify(all))));
    </script>`);
  });
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'take-finger-'));
  try {
    const take = validTake({ version: 0, title: 'Sheet', target: { kind: 'web', device: 'phone', url: site.url }, loop: 'none', steps: [{ do: 'drag', from: { role: 'button', name: 'Sheet' }, to: [200, 200] }, { do: 'hold', ms: 200 }] });
    const { events } = await record(take, { out: path.join(out, 'capture') });
    const [from] = events.events.flatMap((e) => (e.type === 'down' ? [e.y] : []));
    const finger: [number, number, number][] = JSON.parse(seen);
    assert.ok(finger.length > 30, `${finger.length}`);
    assert.ok(Math.abs(finger[0][0] - from) < 1 && Math.abs(finger.at(-1)![0] - 200) < 1, `${finger[0]} ${finger.at(-1)}`);
    assert.ok(finger.every(([y], i) => !i || y <= finger[i - 1][0]), 'it never jumps back');
    assert.ok(finger.every(([y, screen]) => y === screen));
    assert.ok(Math.abs(finger.reduce((sum, [, , moved]) => sum + moved, 0) - (200 - from)) < 3);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
    await site.close();
  }
});
