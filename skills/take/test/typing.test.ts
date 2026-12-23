import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import type { Browser, Page } from 'playwright';
import { serve } from '../examples/demo-app/serve.mjs';
import { launch } from '../src/drivers/web/browser.ts';
import { caretReader, hideCaret, measureCaret } from '../src/drivers/web/caret.ts';
import { typingSchedule } from '../src/drivers/web/pacing.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { caretOnFrame, phoneCaretAt, totalFrames } from '../src/compose/timeline.ts';
import { CAPTURE_FORMAT, type EventLog } from '../src/drivers/web/events.ts';
import { mediaTool } from '../src/media-tools.ts';
import { servePage } from './fixtures.ts';

test('typing is uneven like a person, the same every retake, and as long as cps says', () => {
  const a = typingSchedule('Hello from Take', 14);
  assert.deepEqual(a, typingSchedule('Hello from Take', 14), 'repeatable');
  assert.equal(a[0], 0);
  assert.equal(a.at(-1), Math.round((14 * 60) / 14), 'ends when even typing would');
  const gaps = a.slice(1).map((v, i) => v - a[i]);
  assert.ok(gaps.every((g) => g >= 1), 'one character per frame at most');
  assert.ok(new Set(gaps).size > 2, 'not evenly spaced');
  const space = 'Hello from Take'.indexOf(' ');
  assert.ok(gaps[space] > gaps[space - 1], 'pause before a new word');
  assert.deepEqual(typingSchedule('A', 14), [0]);
});

test('keys close together on the keyboard follow faster than keys far apart, in English and Russian', () => {
  for (const word of ['aspl', 'фыжэ']) {
    const at = typingSchedule(word.repeat(12), 8);
    const gaps = at.slice(1).map((v, i) => v - at[i]);
    const mean = (odd: number) => { const g = gaps.filter((_, i) => i % 2 === odd); return g.reduce((a, b) => a + b, 0) / g.length; };
    assert.ok(mean(1) > 1.7 * mean(0), `${word}: far ${mean(1)} vs near ${mean(0)}`);
  }
});

let app: { url: string; close: () => Promise<unknown> };
let browser: Browser;
let page: Page;
before(async () => {
  app = await serve(0);
  const l = await launch();
  browser = l.browser;
  page = await l.context.newPage();
  await page.goto(app.url);
});
after(async () => {
  await browser.close();
  await app.close();
});

test('the caret is measured where the browser draws it', async () => {
  assert.equal(await measureCaret(page, 'desktop'), null, 'no field focused: no caret');
  await page.getByRole('button', { name: 'New project' }).click();
  const field = page.getByRole('dialog').getByLabel('Name');
  await field.click();
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const box = (await field.boundingBox())!;
  const empty = (await measureCaret(page, 'desktop'))!;
  assert.ok(empty.x > box.x && empty.x < box.x + 30, 'empty field: caret at the start, inside the padding');
  assert.ok(empty.y > box.y && empty.y + empty.height < box.y + box.height, 'vertically inside the field');
  await page.keyboard.type('Moodboard');
  const typed = (await measureCaret(page, 'desktop'))!;
  assert.ok(typed.x > empty.x + 50, 'moves right as text is typed');
  assert.equal(typed.y, empty.y);
  await page.keyboard.press('Shift+Home');
  assert.equal(await measureCaret(page, 'desktop'), null, 'a selection is not a caret');
});

const FIELDS: Record<string, string> = {
  'in another font': '<input value="Hello" style="font: 24px Georgia">',
  'on the right': '<input value="Hello" style="text-align: right">',
  'in the middle': '<input value="Hello" style="text-align: center">',
  'right to left': '<input dir="rtl" value="שלום">',
  'in an email': '<input type="email" value="sam@example.com">',
  'in a number beside its arrows': '<input type="number" value="125" style="text-align: right">',
  'in a search field beside its cross': '<input type="search" value="boards" style="text-align: right">',
  'in a password': '<input type="password" value="abcd">',
  'at the end of a text longer than its field': '<input value="a very long line of text that does not fit in the field" style="width: 150px">',
  'spaced and indented': '<input value="1234" style="letter-spacing: 12px; text-indent: 20px">',
  'in a tall field': '<input value="Hi" style="height: 80px; line-height: 30px">',
  'in a message broken across lines': '<textarea style="width: 200px; height: 120px">Write a launch plan for our new boards app: what to post each day</textarea>',
  'on an empty last line': '<textarea style="width: 200px; height: 120px">one\ntwo\n</textarea>',
  'in a scrolled message': '<textarea style="width: 200px; height: 60px; line-height: 20px">Write a launch plan for our new boards app: what to post each day, and who to tell first</textarea>',
  'in an enlarged box': '<div style="transform: scale(1.5); transform-origin: 0 0; width: 300px"><input value="Hello"></div>',
  'in a zoomed box': '<div style="zoom: 1.5"><input value="Hello"></div>',
  'in rich text': '<div contenteditable style="width: 200px; line-height: 40px">Write a plan<b style="font-size: 30px"> now</b></div>',
  'in an empty paragraph': '<div contenteditable style="width: 200px"><p>One</p><p><br></p></div>',
  'in empty rich text': '<div contenteditable style="width: 200px; padding: 12px"></div>',
  'in a web component': '<x-field></x-field>',
  'in an embedded page': `<iframe style="border: 5px solid #ccc; width: 300px; height: 80px; margin: 7px; transform: scale(0.8)" srcdoc="<style>input { font: 20px Arial; caret-color: red; color: transparent }</style><input value='Hello'>"></iframe>`,
};

test('the caret is measured where the browser draws it, in every kind of field', async () => {
  const p = await page.context().newPage();
  await p.setViewportSize({ width: 600, height: 300 });
  const screen = await p.context().newCDPSession(p);
  const wrong: string[] = [];
  for (const [where, html] of Object.entries(FIELDS)) {
    await p.setContent(`<!doctype html><meta charset="utf-8"><style>body { margin: 30px } input, textarea, [contenteditable] { caret-color: red; color: transparent; font: 16px system-ui; padding: 8px 12px; border: 1px solid #888; outline: none }</style>${html}
      <script>document.querySelector('x-field')?.attachShadow({ mode: 'open' }).setHTMLUnsafe('<input style="caret-color: red; color: transparent; font: 18px Arial" value="Hello">')</script>`);
    const own = html.includes('iframe') ? p.frameLocator('iframe') : p;
    await own.locator('input, textarea, [contenteditable]').first().focus();
    await own.locator(':root').evaluate(() => {
      const field = document.activeElement!.shadowRoot?.activeElement ?? document.activeElement!;
      if (field.matches('[contenteditable]')) getSelection()!.selectAllChildren(field.lastElementChild ?? field);
      if (field.matches('[contenteditable]')) getSelection()!.collapseToEnd();
      if (field.matches('textarea')) (field as HTMLTextAreaElement).setSelectionRange(99, 99);
    });
    if (html.includes('<input')) await p.keyboard.press('End');
    if (where === 'in a scrolled message') await p.keyboard.type('!');
    await own.locator(':root').evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))));
    const picture = Buffer.from((await screen.send('Page.captureScreenshot', { format: 'png' })).data, 'base64');
    const measured = await measureCaret(p, 'desktop');
    const rgb = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: picture, maxBuffer: 2 ** 26 });
    const wide = picture.readUInt32BE(16);
    const red = Array.from({ length: rgb.length / 3 }, (_, i) => i).filter((i) => rgb[i * 3] - Math.max(rgb[i * 3 + 1], rgb[i * 3 + 2]) > 60);
    const drawn = red.length && { x: Math.min(...red.map((i) => i % wide)) / (wide / 600), top: Math.floor(red[0] / wide) / (wide / 600), bottom: Math.floor(red.at(-1)! / wide + 1) / (wide / 600) };
    const right = measured && drawn && Math.abs(measured.x - drawn.x) <= 2 && Math.abs(measured.y - drawn.top) <= 1.5 && Math.abs(measured.y + measured.height - drawn.bottom) <= 1.5;
    if (!right) wrong.push(`${where}: measured ${JSON.stringify(measured)}, drawn ${JSON.stringify(drawn)}`);
  }
  await p.close();
  assert.deepEqual(wrong, []);
});

test('there is no caret in a field the page hides it in, covers, scrolls away or is still fading in', async () => {
  const p = await page.context().newPage();
  await hideCaret(p);
  const caretIn = async (html: string) => {
    await p.setContent(`<style>input { display: block; width: 200px; height: 40px }</style>${html}`);
    await p.locator('#field').evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
    return !!(await measureCaret(p, 'desktop'));
  };
  assert.ok(await caretIn('<input id="field">'));
  assert.ok(await caretIn('<div style="position: relative; width: 200px"><input id="field"><div style="position: absolute; inset: 0; pointer-events: none">Name</div></div>'), 'a label the pointer passes through does not cover it');
  assert.equal(await caretIn('<input id="field" style="caret-color: transparent">'), false, 'a field that draws its own');
  assert.equal(await caretIn('<input id="field" readonly>'), false);
  assert.equal(await caretIn('<input id="field"><div style="position: fixed; inset: 0; background: white">Saved</div>'), false, 'under a dialog');
  assert.equal(await caretIn('<div style="height: 60px; margin: 100px 0; overflow: auto"><input id="field"><p style="height: 300px"></p></div><p>Below</p>'), true);
  await p.locator('body > div').evaluate((el) => (el.scrollTop = 60));
  assert.equal(await measureCaret(p, 'desktop'), null, 'scrolled out of its list');
  assert.equal(await caretIn('<div style="opacity: 0"><input id="field"></div>'), false, 'not there yet');
  await p.close();
});

test('the page\'s own caret is hidden while filming, also on a site with a strict policy that brings its own style sheets, and Take still reads its color', async () => {
  const strict = await servePage((_, res) => res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "style-src 'nonce-ok'" })
    .end('<!doctype html><style nonce="ok">input { caret-color: rgb(255, 0, 0) }</style><input autofocus><x-field></x-field><script>document.adoptedStyleSheets = [new CSSStyleSheet()];' +
      "const inside = document.querySelector('x-field').attachShadow({ mode: 'open' }), own = new CSSStyleSheet(); own.replaceSync('input { caret-color: red }'); inside.innerHTML = '<input id=inside>'; inside.adoptedStyleSheets = [own]</script>"));
  const own = await page.context().newPage();
  try {
    await own.goto(strict.url);
    const caret = () => own.evaluate(() => getComputedStyle(document.querySelector('input')!).caretColor);
    assert.equal(await caret(), 'rgb(255, 0, 0)');
    await hideCaret(own);
    for (const load of [async () => {}, () => own.reload()]) {
      await load();
      assert.equal(await caret(), 'rgba(0, 0, 0, 0)');
      await own.locator('input').first().focus();
      assert.equal((await measureCaret(own, 'desktop'))!.color, 'rgb(255, 0, 0)');
      assert.equal(await caret(), 'rgba(0, 0, 0, 0)', 'reading the color leaves it hidden');
      await own.locator('#inside').focus();
      assert.equal(await own.locator('#inside').evaluate((el) => getComputedStyle(el).caretColor), 'rgba(0, 0, 0, 0)', 'also in a web component that colors its own');
    }
  } finally {
    await own.close();
    await strict.close();
  }
});

test('the caret is the Mac\'s blue in a field with no text colour of its own, and the text\'s colour otherwise', async () => {
  const p = await browser.newPage();
  await hideCaret(p);
  const caretIn = async (css: string, body = '<input>') => {
    await p.setContent(`<style>${css}</style>${body}`);
    await p.locator('input, textarea, [contenteditable]').first().click();
    return (await caretReader(p)())?.color;
  };
  const [blue, black] = ['rgb(0, 122, 255)', 'rgb(0, 0, 0)'];
  assert.equal(await caretIn(''), blue);
  assert.equal(await caretIn('body { color: #000 } p { color: red }'), blue, 'a field does not take the page\'s text colour');
  assert.equal(await caretIn('input { color: #000 }'), black);
  assert.equal(await caretIn('@media (min-width: 1px) { :where(input) { color: inherit } }'), black);
  assert.equal(await caretIn('@media (max-width: 1px) { input { color: #000 } }'), blue, 'a rule for another screen size does not count');
  assert.equal(await caretIn('.form { color: red; & input { @media (min-width: 1px) { color: #000 } } }', '<div class="form"><input></div>'), black, 'a rule inside another rule counts');
  assert.equal(await caretIn('.other { & input { color: #000 } } .other { input { color: #000 } }', '<div class="form"><input></div>'), blue, 'only inside the element it is written for');
  assert.equal(await caretIn('', '<style media="print">* { color: #000 }</style><input>'), blue, 'a style sheet for print does not count');
  assert.equal(await caretIn('input { caret-color: #000 }'), black);
  assert.equal(await caretIn('input { color: rgb(200, 30, 30) }'), 'rgb(200, 30, 30)');
  assert.equal(await caretIn('', '<input style="color: black">'), black);
  assert.equal(await caretIn('', '<div contenteditable>a</div>'), blue);
  assert.equal(await caretIn('body { color: #000 }', '<div contenteditable>a</div>'), black);
  await p.close();
});

test('the drawn caret is solid while typing, then blinks softly like on macOS, and fades out with the loop', () => {
  const { theme } = loadTheme();
  const c = { x: 10, y: 10, height: 18, color: 'rgb(0, 0, 0)' };
  const log: EventLog = {
    version: CAPTURE_FORMAT, title: 't', url: 'http://x/', fps: 60, device: 'desktop', frame: 'safari', viewport: [1440, 900], scale: 1, frames: 200,
    pointer: Array.from({ length: 200 }, () => [0, 0] as [number, number]),
    address: '', cursors: [[0, 'default']], carets: [[0, null], [10, c], [12, { ...c, x: 20 }]], loop: 'crossfade-to-start',
    events: [], steps: [], marks: {},
  };
  const at = (seconds: number) => caretOnFrame(log, theme, 12 + Math.round(seconds * 60))!.opacity;
  assert.equal(caretOnFrame(log, theme, 5), null);
  assert.equal(caretOnFrame(log, theme, 11)!.x, 10);
  assert.deepEqual([0, 0.25, 0.5].map(at), [1, 1, 1], 'solid for half a second after the last keystroke');
  assert.deepEqual([0.55, 0.6, 0.62].map(at), [0.75, 0.5, 0.25], 'then it fades out in steps');
  assert.deepEqual([0.67, 0.75, 0.87].map(at), [0, 0, 0]);
  assert.deepEqual([0.9, 0.95, 0.97].map(at), [0.25, 0.5, 0.75], 'and back in');
  assert.deepEqual([1, 1.4, 1.75].map(at), [1, 1, 0], 'once a second');
  const last = totalFrames(log, theme) - 1;
  assert.ok((caretOnFrame(log, theme, last)?.opacity ?? 0) < 0.1, 'fades out with the loop');
});

test('on a phone the caret is Safari\'s: 2 pt wide in the middle of the line, a point taller than the font, and blue unless the site colours it', async () => {
  const { browser, context } = await launch({ viewport: { width: 402, height: 714 }, device: 'phone' });
  try {
    const phone = await context.newPage();
    await hideCaret(phone);
    await phone.route('**/*', (route) => route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; font: 17px system-ui } input, textarea { display: block; box-sizing: border-box; width: 200px; height: 44px; margin: 0; padding: 10px; border: 0; font: 17px system-ui; outline: none } textarea { height: 100px }</style>
      <input id="plain" value="Hx"><input id="coloured" value="Hx" style="caret-color: rgb(255, 0, 80)"><input id="black" value="Hx" style="caret-color: black; transition: all 1s"><input id="eased" value="Hx" style="transition: all 1s"><input id="mail" type="email" value="Hx"><input id="right" value="Hx" style="text-align: right"><textarea id="long">one two three four five six seven</textarea>
      <input id="readonly" readonly value="Hx"><input id="big" value="Hx" style="font-size: 32px; padding: 0">` }));
    await phone.goto('http://phone.test/');
    const width = await phone.evaluate(() => { const c = new OffscreenCanvas(1, 1).getContext('2d')!; c.font = '17px system-ui'; return c.measureText('Hx').width; });
    const fontHeight = await phone.evaluate(() => {
      const letter = document.body.appendChild(document.createElement('span'));
      letter.style.fontSize = '1000px';
      letter.textContent = 'H';
      const { height } = letter.getBoundingClientRect();
      letter.remove();
      return height / 1000;
    });
    const caretIn = async (id: string) => {
      await phone.locator('#' + id).tap();
      await phone.keyboard.press('End');
      return measureCaret(phone, 'phone');
    };
    const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 0.6, `${what}: ${got} instead of ${want}`);
    await phone.evaluate(() => document.getElementById('plain')!.focus());
    assert.equal(await measureCaret(phone, 'phone'), null, 'a field focused by a script has no caret until it is tapped');
    const plain = (await caretIn('plain'))!;
    near(plain.height, 17 * fontHeight + 1, 'height at 17 px');
    near(plain.x + 1, 10 + width, 'the caret stands on the end of the text');
    near(plain.y + plain.height / 2, 22, 'the middle of the line');
    assert.equal(plain.color, 'auto');
    const big = (await caretIn('big'))!;
    near(big.height, 32 * fontHeight + 1, 'height at 32 px');
    if (process.platform === 'darwin') assert.deepEqual([plain, big].map((caret) => Math.round(caret.height)), [21, 39], "with Apple's font, as measured in Safari");
    assert.equal((await caretIn('coloured'))!.color, 'rgb(255, 0, 80)');
    assert.equal((await caretIn('black'))!.color, 'rgb(0, 0, 0)', 'a caret the site paints in the colour of the text');
    assert.equal((await caretIn('eased'))!.color, 'auto', 'a field that eases every change');
    assert.deepEqual(await phone.evaluate(() => [document.getAnimations().length, getComputedStyle(document.activeElement!).caretColor]), [0, 'rgba(0, 0, 0, 0)'], 'reading the colour leaves nothing running in the page, and its own caret hidden');
    near((await caretIn('mail'))!.x + 1, 10 + width, 'an email field has a caret too');
    near((await caretIn('right'))!.x + 1, 190, 'text on the right');
    const long = (await caretIn('long'))!;
    assert.ok(long.y > 44 * 6 + 10 + 18, `a long line wraps and takes the caret down with it, to ${long.y}`);
    assert.equal(await caretIn('readonly'), null);
  } finally {
    await browser.close();
  }
});

test('on a phone the caret blinks once a second with Safari\'s soft steps, starts over when a key is typed or it moves, and keeps going while the page scrolls', () => {
  const { theme } = loadTheme();
  const look = theme.phone!;
  const c = { x: 10, y: 10, height: 21, color: 'auto' };
  const log = {
    fps: 60, frames: 300, loop: 'none', events: [{ frame: 12, type: 'key', key: 'a' }],
    carets: [[0, null], [10, c], [13, { ...c, x: 20 }], [60, { ...c, x: 20, y: 5 }], [200, { ...c, x: 20, y: 5, color: 'rgb(255, 0, 0)' }]],
  } as unknown as EventLog;
  const at = (f: number, appearance: 'light' | 'dark' = 'light') => phoneCaretAt(log, theme, look, appearance, f)!;
  assert.equal(at(5), null);
  assert.deepEqual([at(11).color, at(11, 'dark').color], ['#0088ff', '#4693ff']);
  const second = Array.from({ length: 60 }, (_, i) => at(13 + i).opacity);
  assert.deepEqual([...new Set(second)], [1, 0.75, 0.5, 0.25, 0], 'it fades through quarters');
  assert.deepEqual([second.filter((o) => o === 1).length, second.filter((o) => o === 0).length], [32, 15], 'full for half a second, gone for a quarter');
  assert.deepEqual(Array.from({ length: 60 }, (_, i) => at(73 + i).opacity), second, 'every second the same, though the page scrolled under it');
  assert.equal(at(13 + 240).color, 'rgb(255, 0, 0)', 'in the site\'s colour');
});

const PHONE_FIELDS = '<!doctype html><meta name="viewport" content="width=device-width"><style>body { margin: 0; font: 17px system-ui } input, textarea { display: block; box-sizing: border-box; width: 200px; height: 44px; margin: 0; padding: 10px; border: 0; font: 17px system-ui; outline: none } textarea { height: 100px }</style>';

async function onPhoneWith(html: string, use: (page: Page) => Promise<void>) {
  const { browser, context } = await launch({ viewport: { width: 402, height: 714 }, device: 'phone' });
  try {
    const phone = await context.newPage();
    await hideCaret(phone);
    await phone.route('**/*', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: PHONE_FIELDS + html }));
    await phone.goto('http://phone.test/');
    await use(phone);
  } finally {
    await browser.close();
  }
}

test('on a phone the caret stands on the end of the text however the site sets it: in capitals, spaced, indented, enlarged, right to left or broken across lines', async () => {
  await onPhoneWith(`<input id="capitals" value="promo code" style="text-transform: uppercase"><input id="spaced" value="1234" style="letter-spacing: 12px; text-indent: 20px"><input id="words" value="a b" style="word-spacing: 30px"><input id="hebrew" dir="rtl" value="שלום">
    <input id="secret" type="password" value="abc"><textarea id="address">see example.com/a/long/address/without/any/spaces</textarea><textarea id="lines">one
</textarea><div id="small" style="width: fit-content; transform: scale(0.5); transform-origin: 0 0"><input id="shrunk" value="Hx"></div><div style="zoom: 2"><input id="zoomed" value="Hx"></div>`, async (phone) => {
    const elements = () => phone.evaluate(() => document.querySelectorAll('body, body *').length);
    const before = await elements();
    const caretIn = async (id: string) => {
      await phone.locator('#' + id).tap();
      const top = await phone.evaluate((i) => {
        const field = document.getElementById(i) as HTMLInputElement;
        field.setSelectionRange(field.value.length, field.value.length);
        return field.getBoundingClientRect().top;
      }, id);
      const { x, y, height } = (await measureCaret(phone, 'phone'))!;
      return { x: x + 1, middle: y + height / 2 - top, height };
    };
    const wide = (text: string) => phone.evaluate((t) => {
      const c = new OffscreenCanvas(1, 1).getContext('2d')!;
      c.font = '17px system-ui';
      return c.measureText(t).width;
    }, text);
    const near = (got: number, want: number, what: string) => assert.ok(Math.abs(got - want) <= 1, `${what}: ${got} instead of ${want}`);
    near((await caretIn('capitals')).x, 10 + (await wide('PROMO CODE')), 'capitals');
    near((await caretIn('spaced')).x, 10 + 20 + (await wide('1234')) + 4 * 12, 'spaced and indented');
    near((await caretIn('words')).x, 10 + (await wide('a b')) + 30, 'spaced words');
    near((await caretIn('hebrew')).x, 190 - (await wide('שלום')), 'right to left');
    near((await caretIn('secret')).x, 10 + (await wide('•••')), 'a password');
    const last = await phone.evaluate(() => (document.getElementById('address') as HTMLTextAreaElement).scrollHeight - 10 - 20 / 2);
    assert.ok(last > 10 + 2 * 20, 'the address breaks across lines');
    near((await caretIn('address')).middle, last, 'a long address, on its last line');
    near((await caretIn('lines')).middle, 10 + 1.5 * 20, 'an empty last line');
    const shrunk = await caretIn('shrunk');
    near(shrunk.x, (10 + (await wide('Hx'))) / 2, 'in a shrunk box');
    near(shrunk.height, 10.5, 'its height in a shrunk box');
    near((await caretIn('zoomed')).x, 2 * (10 + (await wide('Hx'))), 'in a zoomed box');
    assert.equal(await elements(), before, 'the page keeps the elements it had');
  });
});

test('on a phone the caret waits for a fade to end, stays at full strength in a faint box, and goes with a field scrolled out of its list, as in Safari', async () => {
  await onPhoneWith(`<style>#sheet { opacity: 0; transition: opacity 60s linear } #sheet.open { opacity: 1 }</style><button id="open" onclick="sheet.classList.add('open'); inner.focus()">Open</button><div id="sheet"><input id="inner" value="Hx"></div>
    <div style="opacity: 0.5"><input id="faint" value="Hx" style="opacity: 0.5"></div><div id="list" style="height: 60px; overflow: auto"><input id="row" value="Hx"><div style="height: 300px"></div></div>`, async (phone) => {
    await phone.locator('#faint').tap();
    assert.ok(await measureCaret(phone, 'phone'), 'a faint field has its caret');
    await phone.locator('#open').tap();
    const nextFrames = () => phone.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    const fadeTo = (share: number) => phone.evaluate((share) => {
      const sheet = document.getElementById('sheet')!;
      const [fade] = sheet.getAnimations();
      fade.pause();
      fade.currentTime = share * 60_000;
      return Number(getComputedStyle(sheet).opacity);
    }, share);
    for (const share of [0, 0.1, 0.3, 0.5, 0.7, 0.9]) {
      assert.ok(Math.abs((await fadeTo(share)) - share) < 0.01, 'the sheet is on its way');
      assert.equal(await measureCaret(phone, 'phone'), null, `no caret while the sheet has faded in by ${share}`);
    }
    await phone.evaluate(() => document.getElementById('sheet')!.getAnimations()[0].finish());
    assert.equal(await measureCaret(phone, 'phone'), null, 'nor at the moment it has');
    await phone.waitForTimeout(150);
    assert.ok(await measureCaret(phone, 'phone'), 'it comes once the sheet has stood still');
    await phone.locator('#row').tap();
    assert.ok(await measureCaret(phone, 'phone'));
    await phone.evaluate(() => (document.getElementById('list')!.scrollTop = 60));
    await nextFrames();
    assert.equal(await measureCaret(phone, 'phone'), null, 'scrolled out of its list');
    await phone.evaluate(() => (document.getElementById('list')!.scrollTop = 0));
    await nextFrames();
    assert.ok(await measureCaret(phone, 'phone'), 'and back');
  });
});
