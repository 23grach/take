import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { serve } from '../examples/demo-app/serve.mjs';
import { openTake } from '../src/drivers/web/browser.ts';
import { record } from '../src/drivers/web/record.ts';
import { holds } from '../src/drivers/web/targets.ts';
import { probe } from '../src/probe/probe.ts';
import { describeStep } from '../src/probe/script.ts';
import { shortOutline } from '../src/probe/outline.ts';
import { storyboard, storyboardHtml } from '../src/probe/storyboard.ts';
import type { Take } from '../src/take/format.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { servePage, validTake, withShortFind } from './fixtures.ts';
import { phoneTake } from './phone-fixtures.ts';

let app: { url: string; close: () => Promise<unknown> };
let tmp: string;
before(async () => {
  app = await serve(0);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-probe-'));
});
after(async () => {
  await app.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

function take(steps: unknown[]): Take {
  return validTake({ version: 0, title: 'Quick', target: { kind: 'web', url: app.url, viewport: [800, 600] }, steps });
}

test('steps are described in plain words', () => {
  const t = take([
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog' } } },
    { do: 'type', target: { label: 'Name' }, text: 'Moodboard' },
    { do: 'press', key: 'Enter' },
    { do: 'scroll', by: [0, 400] },
    { do: 'hold', ms: 1500 },
  ]);
  assert.deepEqual(t.steps.map(describeStep), [
    'Click button "New project", then wait for a dialog to show',
    'Type "Moodboard" into field labelled "Name"',
    'Press Enter',
    'Scroll by 0, 400 px',
    'Hold 1.5 s',
  ]);
});

test('a wait for something the app times itself lasts in the rehearsal as long as in the video', async () => {
  const r = await probe(take([
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'A', cps: 30 },
    { do: 'click', target: { role: 'button', name: 'Create', exact: true }, waitFor: { visible: { role: 'heading', name: 'A', exact: true } } },
    { do: 'wait', for: { hidden: { role: 'status' } } },
  ]), path.join(tmp, 'app-timed'));
  assert.equal(r.ok, true, r.error ?? '');
  const toastGone = r.script!.steps.at(-1)!.length;
  assert.ok(toastGone > 2.2 && toastGone < 2.4, `the toast stays 2.5 s after the save, 0.45 s of it in the pause after Create: ${toastGone} s`);
});

const APP_TIMED = '<!doctype html><button onclick="setTimeout(() => done.textContent = `Ready`, 1600)">Go</button><p id="done"></p>';

test('a rehearsal waits exactly as long as the recording: a wait the app takes too long for fails in both, and "timeout" gives it longer', async () => {
  const site = await servePage(APP_TIMED);
  try {
    const go = (timeout: number) => validTake({ version: 0, title: 'Go', target: { kind: 'web', url: site.url, viewport: [640, 400], scale: 1 }, steps: [{ do: 'click', target: { role: 'button', name: 'Go' }, waitFor: { text: 'Ready' }, timeout }] });
    const short = await probe(go(1000), path.join(tmp, 'too-short'));
    assert.match(short.error!, /^step 1: waited 1 s for text "Ready" to show\. If the app needs longer, give the step a longer "timeout", in milliseconds$/);
    await assert.rejects(record(go(1000), { out: path.join(tmp, 'too-short-video') }), { message: short.error });
    const long = await probe(go(2000), path.join(tmp, 'long-enough'));
    assert.equal(long.ok, true, long.error);
  } finally {
    await site.close();
  }
});

test('a wait with nothing to wait for is pointed out: something that was there all along, or a name that never showed', async () => {
  const site = await servePage(`<!doctype html><h1>Projects</h1><button onclick="saved.textContent = 'Saved'; setTimeout(() => saved.textContent = '', 500)">Save</button><p id="saved"></p>`);
  try {
    const save = { do: 'click', target: { role: 'button', name: 'Save' } };
    const notes = async (name: string, steps: unknown[]) => {
      const r = await probe(validTake({ version: 0, title: name, target: { kind: 'web', url: site.url, viewport: [640, 400] }, steps }), path.join(tmp, name));
      assert.equal(r.ok, true, r.error);
      return r.shots.slice(1).map((s) => s.note);
    };
    assert.deepEqual(await notes('real-waits', [{ ...save, waitFor: { text: 'Saved' } }, { do: 'wait', for: { hidden: { text: 'Saved' } } }]), [undefined, undefined]);
    assert.deepEqual(await notes('already-there', [{ ...save, waitFor: { visible: { role: 'heading', name: 'Projects' } } }]), ['heading "Projects" was on the page before this happened, so nothing was waited for: name something only this brings']);
    assert.deepEqual(await notes('never-there', [save, { do: 'wait', for: { hidden: { text: 'Saving' } } }]), [undefined, `text "Saving" wasn't on the page when the wait for it to go began, so nothing was waited for: check its name, or wait for what shows instead`]);
  } finally {
    await site.close();
  }
});

test('what is fully transparent does not count as showing, a styled checkbox does, and "exact" text is not found inside a longer one', async () => {
  const site = await servePage('<!doctype html><div style="opacity: 0"><p>Faded</p></div><p>Saved drafts</p><label><input type="checkbox" style="opacity: 0"> Agree</label>');
  const { browser, page } = await openTake(validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url }, steps: [{ do: 'hold', ms: 100 }] }));
  try {
    assert.equal(await holds(page, { text: 'Faded' }), false);
    assert.equal(await holds(page, { hidden: { text: 'Faded' } }), true);
    assert.equal(await holds(page, { visible: { role: 'checkbox', name: 'Agree' } }), true);
    assert.deepEqual([await holds(page, { text: 'Saved' }), await holds(page, { text: 'Saved', exact: true })], [true, false]);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a rehearsal picture waits for a menu inside a web component to finish opening', async () => {
  const site = await servePage(`<!doctype html><button>Menu</button><x-menu></x-menu><script>
    const root = document.querySelector('x-menu').attachShadow({ mode: 'open' });
    root.innerHTML = '<style>nav { opacity: 0; transition: opacity 1.2s } nav.on { opacity: 1 }</style><nav></nav>';
    const nav = root.querySelector('nav');
    document.querySelector('button').onclick = () => nav.classList.add('on');
    nav.ontransitionend = () => (nav.innerHTML = '<h2>Fully open</h2>');
  </script>`);
  try {
    const dir = path.join(tmp, 'web-component');
    const open = validTake({ version: 0, title: 'Menu', target: { kind: 'web', url: site.url, viewport: [800, 600] }, steps: [{ do: 'click', target: { role: 'button', name: 'Menu' } }] });
    const r = await probe(open, dir);
    assert.equal(r.ok, true, r.error ?? '');
    assert.match(fs.readFileSync(path.join(dir, 'step-01.outline.yml'), 'utf8'), /Fully open/);
  } finally {
    await site.close();
  }
});

test('probe screenshots the first screen and every step, and makes a storyboard', async () => {
  const out = path.join(tmp, 'ok');
  const r = await probe(take([
    { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { visible: { role: 'dialog', name: 'New project' } } },
    { do: 'type', target: { label: 'Name' }, text: 'A', cps: 30 },
    { do: 'click', target: { role: 'button', name: 'Create', exact: true }, waitFor: { visible: { role: 'heading', name: 'A', exact: true } } },
  ]), out);
  assert.equal(r.ok, true, r.error ?? "");
  assert.deepEqual(r.shots.map((s) => s.step), [0, 1, 2, 3]);
  for (const s of r.shots) assert.ok(fs.existsSync(path.join(out, s.file)) && fs.existsSync(path.join(out, s.outline)), s.file);
  assert.match(fs.readFileSync(path.join(out, r.shots[1].outline), 'utf8'), /dialog "New project"/, 'the outline after step 1 shows the open dialog');
  assert.ok(r.shots[1].target, 'the New project button is still on screen: outlined');
  assert.ok(r.shots[1].waitedFor, 'the dialog it waited for is outlined');
  assert.equal(r.shots[2].cursor, 'text', 'the cursor is a text cursor on the field');
  assert.equal(r.shots[3].target, undefined, 'Create closed with its dialog: nothing to outline');
  assert.ok(r.shots.every((s, i) => i === 0 || s.at >= r.shots[i - 1].at), 'times only go forward');
  assert.ok(r.script);
  assert.ok(r.script.steps.length === 3 && r.script.steps.every((s) => s.length > 0));
  const sheet = await storyboard(r, out, path.join(out, 'storyboard.jpg'));
  assert.ok(fs.statSync(sheet).size > 10_000);
});

test('a page with a file that never arrives is rehearsed anyway, and the note names the file', async () => {
  const server = await servePage((req, res) => {
    if (req.url === '/never.js') return void res.writeHead(200, { 'content-type': 'text/javascript' }).write('');
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><button>Go</button><script async src="/never.js"></script>');
  });
  try {
    const started = Date.now();
    const r = await probe(validTake({ version: 0, title: 'Endless', target: { kind: 'web', url: server.url, viewport: [800, 600] }, steps: [{ do: 'click', target: { role: 'button', name: 'Go' } }] }), path.join(tmp, 'endless'));
    assert.equal(r.ok, true, r.error ?? '');
    assert.match(r.notes!.join(), /^the page never finished loading, so Take went on without http:.*\/never\.js: /);
    assert.ok(Date.now() - started < 25_000, `took ${Date.now() - started} ms`);
  } finally {
    await server.close();
  }
});

test('probe stops at a step that fails and shows why', async () => {
  const out = path.join(tmp, 'bad');
  const r = await withShortFind(() => probe(take([
    { do: 'click', target: { role: 'button', name: 'New project' } },
    { do: 'click', target: { role: 'button', name: 'Save' } },
    { do: 'hold', ms: 100 },
  ]), out));
  assert.equal(r.ok, false);
  assert.match(r.error ?? '', /^step 2: can't find button "Save"/);
  assert.deepEqual(r.shots.map((s) => s.step), [0, 1, 2]);
  assert.match(r.shots[2].error ?? '', /^can't find button "Save"/);
  assert.ok(r.shots[1].length! > 0.5 && r.shots[1].length! < 5, `the step that worked has its length: ${r.shots[1].length}`);
  assert.ok(JSON.parse(fs.readFileSync(path.join(out, 'probe.json'), 'utf8')).error);
});

test('outlines keep what targets use and drop what they never do', () => {
  const outline = [
    '- banner:',
    '  - list:',
    '    - listitem:',
    '      - link "Home":',
    '        - /url: /home',
    '        - img "Home"',
    '    - listitem:',
    '      - link "Search and explore":',
    '        - /url: /explore',
    '        - text: Explore',
    '- separator',
    '- heading "Projects" [level=1]:',
    '  - text: Projects',
    '- paragraph: Everything you are working on, sorted by the date you last opened it, newest first.',
    '- textbox "Name": Moodboard',
    '- \'article "Note: a long name that goes on and on past sixty characters for sure"\':',
    '  - button "Create"',
    '  - img',
  ].join('\n');
  assert.equal(shortOutline(outline).outline, [
    '- banner:',
    '  - link "Home"',
    '  - link "Search and explore"',
    '- heading "Projects" [level=1]',
    '- text: Everything you are working on, sorted by the date you last o…',
    '- textbox "Name": Moodboard',
    '- \'article "Note: a long name that goes on and on past sixty characters…"\':',
    '  - button "Create"',
  ].join('\n'));
});

test('on a long page the outline keeps what is on screen and every heading', () => {
  const outline = [
    '- heading "Top" [level=1]',
    '- link "Shown"',
    '- link "Far below"',
    '- paragraph: A sentence that is on the screen right now.',
    '- paragraph: A sentence that is far below the screen.',
    '- text: ","',
    '- list:',
    '  - listitem:',
    '    - button',
    '    - link "Also shown"',
    '- heading "Further" [level=2]',
  ].join('\n');
  const r = shortOutline(outline, { text: 'Top Shown , A sentence that is on the screen right now. Also shown', pieces: ['Top', 'Shown', ',', 'Also shown'] });
  assert.equal(r.outline, ['- heading "Top" [level=1]', '- link "Shown"', '- text: A sentence that is on the screen right now.', '- button', '- link "Also shown"', '- heading "Further" [level=2]'].join('\n'));
  assert.equal(r.leftOut, 3);
});

test('on a long page, a name that adds hidden text to what is shown still counts as on screen', () => {
  const outline = ['- navigation "Repository":', '  - link "Code"', '  - link "Issues (871)"', '  - link "Security and quality (10)"', '- link "Far below"'].join('\n');
  const r = shortOutline(outline, { text: 'Code Issues 871 Security and quality 10', pieces: ['Code', 'Issues\n871 (871)', 'Security and quality\n10 (10)'] });
  assert.equal(r.outline, ['- navigation "Repository":', '  - link "Code"', '  - link "Issues (871)"', '  - link "Security and quality (10)"'].join('\n'));
});

test('a phone storyboard shows a fingertip where steps touched, never a desktop cursor', async () => {
  const dir = path.join(tmp, 'phone-board');
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(tmp, 'ok', 'step-00.png'), path.join(dir, 'step-00.png'));
  const shot = (step: number, label: string) => ({ step, label, at: step, file: 'step-00.png', outline: '', pointer: [100, 200] as [number, number], cursor: 'default' as const });
  const html = storyboardHtml({ ok: true, title: 'p', viewport: [402, 820], shots: [shot(0, 'First screen'), shot(1, 'Hold 1 s'), shot(2, 'Click button "Buy"')], seconds: 1, phone: true }, dir, 'default');
  assert.equal(html.match(/class="finger"/g)?.length, 1);
  assert.doesNotMatch(html, /class="cursor"/);
  const hidden = storyboardHtml({ ok: true, title: 'p', viewport: [402, 820], shots: [shot(0, 'First screen'), shot(1, 'Hold 1 s'), shot(2, 'Click button "Buy"')], seconds: 1, phone: true, noCursor: true }, dir, 'default');
  assert.doesNotMatch(hidden, /class="finger"/);
});

test('a phone rehearsal opens the keyboard and draws every step in the phone, bars and all, as the video will', async () => {
  const server = await servePage('<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;background:#fff}header{position:fixed;top:0;left:0;right:0;height:60px;background:#1f6feb}input{position:absolute;top:640px;left:20px;font-size:17px}main{height:1600px}</style><header></header><main><label>Name <input></label></main>');
  try {
    const out = path.join(tmp, 'phone');
    const r = await probe(phoneTake(server.url, [{ do: 'hold', ms: 200 }, { do: 'type', target: { label: 'Name' }, text: 'Al' }]), out);
    assert.equal(r.ok, true, r.error ?? '');
    const [first, , typed] = r.shots;
    const { width, height, left, top, k } = first.phone!;
    assert.ok(Math.abs((width - 2 * left) / k - 402) < 1, 'the page fills the width of the screen');
    const seen = (s: typeof first, x: number, y: number) => [...execFileSync(ffmpegPath(), ['-v', 'error', '-i', path.join(out, s.phone!.file), '-vf', `scale=${Math.round(width)}:${Math.round(height)},crop=1:1:${Math.round(left + x * k)}:${Math.round(top + y * k)}:exact=1,format=rgb24`, '-f', 'rawvideo', '-'])];
    const near = (got: number[], want: number[]) => assert.ok(got.every((v, i) => Math.abs(v - want[i]) < 12), `${got} is not ${want}`);
    near(seen(first, 30, -30), [31, 111, 235]);
    near(seen(first, 200, 500), [255, 255, 255]);
    const keys = seen(typed, 4, 740);
    assert.ok(keys.every((v) => v < 235), `the keyboard is not under the page: ${keys}`);
    const field = typed.target!.y - typed.phone!.lift;
    assert.ok(field > 60 && field + typed.target!.height < 410, `the field stands above the keyboard: ${field} pt down`);
    assert.ok(typed.phone!.file.endsWith('.phone.jpg') && height > width);
    const board = storyboardHtml(r, out, 'default');
    assert.match(board, /Each picture is the phone as the video shows it/);
    assert.equal(board.match(/data:image\/jpeg/g)?.length, 2);
  } finally {
    await server.close();
  }
});

test('a storyboard asked for no cursor draws none', async () => {
  const dir = path.join(tmp, 'no-cursor-board');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'step-00.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
  const shot = { step: 1, label: 'Click button "New project"', at: 1, file: 'step-00.png', outline: '', pointer: [100, 200] as [number, number], cursor: 'pointer' as const };
  const html = storyboardHtml({ ok: true, title: 'p', viewport: [1440, 900], shots: [shot], seconds: 1, noCursor: true }, dir, 'default');
  assert.doesNotMatch(html, /class="cursor"/);
  const shown = storyboardHtml({ ok: true, title: 'p', viewport: [1440, 900], shots: [shot], seconds: 1 }, dir, 'default');
  assert.match(shown, /class="cursor"/);
});

test('a rehearsal cuts the opening hold short, and keeps the closing hold and the ones between steps', async () => {
  const { rehearsal } = await import('../src/probe/probe.ts');
  const t = take([{ do: 'hold', ms: 2000 }, { do: 'click', target: { role: 'button', name: 'New project' } }, { do: 'hold', ms: 1500 }, { do: 'press', key: 'Escape' }, { do: 'hold', ms: 2000 }]);
  assert.deepEqual(rehearsal(t).steps.map((s) => (s.do === 'hold' ? s.ms : s.do)), [500, 'click', 1500, 'press', 2000]);
  assert.equal(t.steps[0].do === 'hold' && t.steps[0].ms, 2000, 'the take itself is unchanged');
});

test('buttons with no name are listed with a CSS target and where they are', async () => {
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const { targetHandles } = await import('../src/probe/outline.ts');
  const unnamedHandles = async (p: typeof page) => targetHandles(p, await p.locator('body').ariaSnapshot());
  const { browser, page } = await openTake(take([{ do: 'hold', ms: 100 }]));
  try {
    assert.equal(await unnamedHandles(page), '');
    await page.evaluate(() => {
      const panel = Object.assign(document.createElement('div'), { className: 'panel' });
      panel.style.cssText = 'position:fixed;top:10px;right:10px';
      panel.innerHTML = '<button class="icon close"><svg width="16" height="16"></svg></button>';
      const other = Object.assign(document.createElement('button'), { className: 'icon' });
      other.innerHTML = '<svg width="16" height="16"></svg>';
      other.style.cssText = 'position:fixed;bottom:10px;left:10px';
      document.body.append(panel, other);
    });
    await page.evaluate(() => {
      const menu = Object.assign(document.createElement('nav'), { className: 'menu' });
      menu.style.cssText = 'position:fixed;top:200px;left:200px;opacity:0';
      menu.innerHTML = '<button class="icon hidden-close"><svg width="16" height="16"></svg></button>';
      document.body.append(menu);
    });
    const listed = await unnamedHandles(page);
    const targets = [...listed.matchAll(/\{ "css": (".*?") \}/g)].map((m) => JSON.parse(m[1]) as string);
    assert.equal(targets.length, 2, listed);
    assert.doesNotMatch(listed, /hidden-close/, 'a button in a see-through menu is not on screen');
    for (const css of targets) assert.equal(await page.locator(css).count(), 1, css);
    assert.match(listed, /button at \d+, \d+ \(top right/);
  } finally {
    await browser.close();
  }
});

test('fields, checkboxes and drawings with no name are listed too, and the ones with a label are not', async () => {
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const { targetHandles } = await import('../src/probe/outline.ts');
  const { browser, page } = await openTake(take([{ do: 'hold', ms: 100 }]));
  try {
    await page.evaluate(() => {
      document.body.innerHTML = `<ul><li><input type="checkbox" style="opacity:0;width:20px;height:20px">Oat milk</li></ul><input class="amount"><canvas class="chart" width="300" height="100"></canvas>
        <label><input type="radio">Monthly</label><input placeholder="Search"><select aria-label="Size"><option>Small</option></select><button><img alt="Close" width="10" height="10"></button>`;
    });
    const listed = await targetHandles(page, await page.locator('body').ariaSnapshot());
    assert.deepEqual([...listed.matchAll(/^#   (\w+) at/gm)].map(([, role]) => role), ['checkbox', 'textbox', 'canvas'], listed);
    for (const [, css] of listed.matchAll(/\{ "css": (".*?") \}/g)) assert.equal(await page.locator(JSON.parse(css) as string).count(), 1, css);
    assert.match(listed, /canvas at .*, or a point on it, like "target": \[\d+, \d+\]/);
  } finally {
    await browser.close();
  }
});

test('elements that share a name get a CSS target each, with where they are', async () => {
  const { openTake } = await import('../src/drivers/web/browser.ts');
  const { targetHandles: sharedNameHandles } = await import('../src/probe/outline.ts');
  const { browser, page } = await openTake(take([{ do: 'hold', ms: 100 }]));
  try {
    await page.evaluate(() => {
      document.body.insertAdjacentHTML('afterbegin', '<header><button class="cta">Sign up</button></header>');
      document.body.insertAdjacentHTML('beforeend', '<div style="height:3000px"></div><footer><button class="cta">Sign up</button></footer>');
    });
    const outline = await page.locator('body').ariaSnapshot();
    const listed = await sharedNameHandles(page, outline);
    const targets = [...listed.matchAll(/button "Sign up" (at \d+, \d+ \([^)]*\)|below the screen[^:]*): \{ "css": (".*?") \}/g)];
    assert.equal(targets.length, 2, listed);
    for (const [, , css] of targets) assert.equal(await page.locator(JSON.parse(css)).count(), 1, css);
    assert.match(listed, /below the screen/);
  } finally {
    await browser.close();
  }
});

test('a message that came up and still shows at the end is pointed out, unless the video plays once', async () => {
  const site = await servePage('<!doctype html><p role="status">3 projects</p><button onclick="document.getElementById(\'toast\').textContent = \'Project created\'">Create</button><div id="toast" role="status" style="position: fixed; bottom: 10px"></div>');
  const notes = async (loop: string) => (await probe(validTake({ version: 0, title: 'Toast', target: { kind: 'web', url: site.url, viewport: [800, 600] }, loop, steps: [{ do: 'click', target: { role: 'button', name: 'Create' } }, { do: 'hold', ms: 200 }] }), path.join(tmp, `toast-${loop}`))).notes;
  try {
    assert.match((await notes('crossfade-to-start'))!.join(), /^"Project created" came up during the video and still shows at the end.*"hidden": \{ "text": "Project created" \}/);
    assert.equal(await notes('none'), undefined);
  } finally {
    await site.close();
  }
});

test('on a long page the terminal gets what is on screen, and the file the whole page', async () => {
  const site = await servePage(`<!doctype html><h1>Rows</h1>${Array.from({ length: 300 }, (_, i) => `<p><a href="#${i}">Row number ${i}</a></p>`).join('')}`);
  try {
    const out = path.join(tmp, 'long');
    const { shots: [first] } = await probe(validTake({ version: 0, title: 'Long', target: { kind: 'web', url: site.url, viewport: [800, 600] }, steps: [{ do: 'hold', ms: 100 }] }), out);
    assert.match(first.shown!, /Row number 3"[^]*# Long page: only what is on screen/);
    assert.doesNotMatch(first.shown!, /Row number 200/);
    assert.match(fs.readFileSync(path.join(out, first.outline), 'utf8'), /Row number 200/);
  } finally {
    await site.close();
  }
});
