import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { record } from '../src/drivers/web/record.ts';
import { openTake } from '../src/drivers/web/browser.ts';
import { besideComponent, focusRegion, clipToViewport, isolate, type FocusLook } from '../src/drivers/web/focus.ts';
import { probe } from '../src/probe/probe.ts';
import { run } from '../src/run.ts';
import { validateTake, type Take } from '../src/take/format.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { clickGaps, PACING } from '../src/drivers/web/pacing.ts';
import type { ServerResponse } from 'node:http';
import { servePage, validTake, type TestSite } from './fixtures.ts';

const PAGE = `<!doctype html><meta charset="utf-8">
<style nonce="ok">
  body { margin: 0; background: #c33; font: 16px system-ui; }
  header { height: 300px; background: #234; color: #fff; }
  p { position: absolute; left: 600px; top: 500px; margin: 0; }
  #heart { color: #f00; cursor: pointer; }
  .flying { position: fixed; color: #f00; font-size: 24px; }
</style>
<header>Header</header>
<p>Made with <span id="heart" role="button" aria-label="Send a heart">♥</span> by someone</p>
<script nonce="ok">
  document.getElementById('heart').onclick = (e) => {
    const r = e.target.getBoundingClientRect();
    const layer = document.createElement('div');
    layer.className = 'flying';
    layer.textContent = '♥';
    Object.assign(layer.style, { left: r.left + 'px', top: r.top - 80 + 'px' });
    document.body.append(layer);
  };
</script>`;

let server: TestSite;
let url: string;
let tmp: string;
before(async () => {
  server = await servePage((_, res) => res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "style-src 'nonce-ok'; script-src 'nonce-ok'" }).end(PAGE));
  url = server.url;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-focus-'));
});
after(async () => {
  await server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const base = (target: Record<string, unknown> = {}, steps: unknown[] = [{ do: 'hold', ms: 100 }]) => ({
  version: 0,
  title: 'Heart',
  target: { kind: 'web', url: 'http://127.0.0.1:1/', focus: { on: { role: 'button', name: 'Send a heart' } }, ...target },
  steps,
});

test('target.focus takes one element and the room around it', () => {
  const r = validateTake(base());
  assert.ok(r.ok);
  assert.deepEqual(r.take.target.focus, { on: { role: 'button', name: 'Send a heart' }, room: [48, 48, 48, 48] });
  const room = (v: unknown) => {
    const t = validateTake(base({ focus: { on: { css: '#heart' }, room: v } }));
    return t.ok ? t.take.target.focus!.room : undefined;
  };
  assert.deepEqual(room(10), [10, 10, 10, 10]);
  assert.deepEqual(room([160, 120]), [160, 120, 160, 120]);
  assert.deepEqual(room([160, 120, 40, 100]), [160, 120, 40, 100]);
  assert.equal(room([1, 2, 3]), undefined);
  assert.equal(room(-5), undefined);
});

test('a component video is desktop only and names its element', () => {
  const phone = validateTake(base({ device: 'phone' }));
  assert.ok(!phone.ok && phone.errors.some((e) => e.startsWith('target.focus')));
  const empty = validateTake(base({ focus: {} }));
  assert.ok(!empty.ok && empty.errors.some((e) => e.startsWith('target.focus')));
});

test('a click can repeat quickly up to 20 times', () => {
  const click = (clicks: unknown) => validateTake(base({}, [{ do: 'click', target: { css: '#heart' }, clicks }])).ok;
  assert.ok(click(12));
  assert.ok(click(20));
  assert.ok(!click(21));
  assert.ok(!click(1));
  assert.ok(!click(2.5));
});

test('the framed area is 16:9, centred on the element with the same room on opposite sides', () => {
  const size: [number, number] = [1920, 1080];
  const r = focusRegion({ x: 700, y: 400, width: 20, height: 20 }, [100, 50, 20, 50], size, 5);
  assert.ok(Math.abs(r.width / r.height - 16 / 9) < 0.01);
  assert.ok(Math.abs(r.x + r.width / 2 - 710) < 0.01 && Math.abs(r.y + r.height / 2 - 410) < 0.01, 'centred on the element');
  assert.ok(r.y <= 300 && r.y + r.height >= 520, 'the largest of top and bottom room on both sides');
  const tiny = focusRegion({ x: 700, y: 400, width: 10, height: 10 }, [0, 0, 0, 0], size, 5);
  assert.equal(tiny.width, 384);
  const tall = focusRegion({ x: 500, y: 25, width: 400, height: 850 }, [48, 48, 48, 48], size, 5);
  assert.equal(tall.height, 946);
  assert.equal(tall.y, -23, 'a part nearly as tall as the page keeps its room above and below');
  const corner = focusRegion({ x: 1420, y: 880, width: 20, height: 20 }, [48, 48, 48, 48], size, 5);
  assert.deepEqual(clipToViewport(corner, [1440, 900]), { x: corner.x, y: corner.y, width: 1440 - corner.x, height: 900 - corner.y });
});

function pixels(file: string, w = 192, h = 108): Buffer {
  return execFileSync(ffmpegPath(), ['-v', 'error', '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h},format=rgb24`, '-f', 'rawvideo', '-']);
}
const reds = (px: Buffer) => {
  let n = 0;
  for (let i = 0; i < px.length; i += 3) if (px[i] > 180 && px[i + 1] < 120 && px[i + 2] < 120) n++;
  return n;
};

test('studio films only the component on white, enlarged to 1920×1080, with what it adds to the page, on a site with a strict policy', async () => {
  const take = validTake({
    ...base({ url, viewport: [1440, 900], scale: 1, focus: { on: { role: 'button', name: 'Send a heart' }, room: [120, 80, 20, 80] } }),
    steps: [{ do: 'hold', ms: 200 }, { do: 'click', target: { role: 'button', name: 'Send a heart' } }, { do: 'hold', ms: 200 }],
    sound: false,
  });
  const out = path.join(tmp, 'studio');
  const { capture, events } = await record(take as Take, { mode: 'studio', out });
  assert.deepEqual(capture.size, [1920, 1080]);
  assert.deepEqual(capture.shows, events.focus);
  const region = events.focus!;
  assert.ok(Math.abs(region.width / region.height - 16 / 9) < 0.01);
  const [px, py] = events.pointer[0];
  assert.ok(px > region.x && px < region.x + region.width && py > region.y && py < region.y + region.height, 'the cursor starts inside the picture');

  const first = pixels(path.join(out, capture.frames[0]));
  let white = 0;
  for (let i = 0; i < first.length; i += 3) if (first[i] > 245 && first[i + 1] > 245 && first[i + 2] > 245) white++;
  assert.ok(white / (first.length / 3) > 0.97, `the page's own red background and text are hidden (${white} of ${first.length / 3} white)`);
  assert.ok(reds(first) > 0, 'the heart is in the picture');
  const last = pixels(path.join(out, capture.frames.at(-1)!));
  assert.ok(reds(last) > reds(first), 'the heart the click added to the page shows too');
});

const MENU = `<!doctype html><meta charset="utf-8"><style>
  #menu { position: absolute; left: 20px; top: 60px; margin: 0; }
  #reveal { opacity: 0; }
  #tall { height: 1500px; width: 300px; background: #36c; }
</style>
<button id="open">Options</button>
<div id="menu" role="menu" hidden><div role="menuitem">Duplicate</div></div>
<p id="reveal">Another part of the page</p>
<b style="position: absolute; left: 160px; top: 10px">New here</b>
<div id="grows" style="position: absolute; left: 20px; top: 120px; transform: scale(0)"><b>Grown</b></div>
<div id="comes" style="position: absolute; left: -9999px; top: 160px"><b>Come in</b></div>
<div id="card"><a href="/next">More</a></div>
<div id="tall"><h2>Tall panel</h2></div>
<script>
  document.getElementById('open').onclick = () => {
    document.getElementById('menu').hidden = false;
    document.getElementById('reveal').style.opacity = 1;
    document.getElementById('grows').style.transform = 'none';
    document.getElementById('comes').style.left = '20px';
  };
</script>`;

const rehearse = async (site: TestSite, name: string, on: object, steps: unknown[]) => {
  const out = path.join(tmp, name);
  const result = await probe(validTake(base({ url: site.url, focus: { on } }, steps)), out);
  return { ...result, outlines: result.shots.map((shot) => fs.readFileSync(path.join(out, shot.outline), 'utf8')) };
};

test('a menu that waits hidden in the page shows when the component opens it, the rest of the page stays hidden, and the outline lists what is filmed', async () => {
  const site = await servePage(MENU);
  try {
    const { ok, error, outlines } = await rehearse(site, 'menu', { role: 'button', name: 'Options' }, [
      { do: 'click', target: { role: 'button', name: 'Options' }, waitFor: { visible: { role: 'menuitem', name: 'Duplicate' } } },
    ]);
    assert.ok(ok, error);
    assert.match(outlines[0], /^- button "Options"/);
    assert.match(outlines[1], /- menuitem "Duplicate"/);
    assert.match(outlines[1], /Grown[^]*Come in/);
    for (const outline of outlines) assert.doesNotMatch(outline, /Another part|New here/);
  } finally {
    await site.close();
  }
});

test('the page grows for a component larger than it, and a step that leaves the page stops the rehearsal', async () => {
  const site = await servePage(MENU);
  try {
    const tall = await rehearse(site, 'tall', { css: '#tall' }, [{ do: 'hold', ms: 100 }]);
    assert.ok(tall.ok, tall.error);
    assert.deepEqual(tall.viewport, [1440, 1596]);
    assert.ok(tall.focus!.height >= 1596 && tall.focus!.y <= 0, 'the whole component and its room are in the picture');
    const file = path.join(tmp, 'grown.json');
    fs.writeFileSync(file, JSON.stringify(base({ url: site.url, focus: { on: { css: '#tall' } } })));
    const lines: string[] = [];
    const { video } = await run(file, { log: (line) => lines.push(line) });
    assert.deepEqual(lines.filter((line) => line.startsWith('⚠')), []);
    const seen = pixels(video);
    const blue = [...seen.keys()].filter((i) => i % 3 === 2 && seen[i] > 150 && seen[i - 2] < 120).map((i) => [((i - 2) / 3) % 192, Math.floor(i / 3 / 192)]);
    const spread = (axis: 0 | 1) => Math.max(...blue.map((at) => at[axis])) - Math.min(...blue.map((at) => at[axis])) + 1;
    assert.ok(Math.abs(spread(1) - 101) <= 2 && Math.abs(spread(0) - 20) <= 2, `the whole component in its own shape: ${spread(0)}×${spread(1)} of 192×108`);
    const left = await rehearse(site, 'left', { css: '#card' }, [{ do: 'click', target: { role: 'link', name: 'More' } }, { do: 'hold', ms: 500 }]);
    assert.match(left.error ?? '', /^step [12]: this step opened another page \(.*\/next\)/);
  } finally {
    await site.close();
  }
});

const PARTS = `<!doctype html><meta charset="utf-8"><style>
  * { box-sizing: border-box; } html, body { height: 100%; margin: 0; }
  #high { height: 100%; width: 60px; background: #36c; }
  #list { width: 200px; height: 120px; overflow: auto; } #list p { margin: 0; height: 40px; }
  #wide { width: 1700px; height: 80px; border: 6px solid #c33; }
</style>
<div id="high"></div>
<button id="ask" onclick="sure.showModal()">Ask</button>
<dialog id="sure"><p style="width: 500px">Delete this board?</p></dialog>
<div id="list" role="log">${'<p>Line</p>'.repeat(9)}</div>
<div id="wide"></div>
<iframe src="/part" width="300" height="100"></iframe>
<shadow-card></shadow-card>
<script>
  customElements.define('shadow-card', class extends HTMLElement {
    connectedCallback() {
      this.attachShadow({ mode: 'open' }).innerHTML = '<p>Not filmed</p><button style="background: red; border: 0; width: 200px; height: 90px">Inside</button>';
    }
  });
</script>`;

test('a component is filmed from inside a web component, one inside an embedded page says which page to film, and a list in a component scrolls', async () => {
  const site = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/part' ? '<button>Embedded</button>' : PARTS));
  try {
    const [shadow, embedded, list, page] = await Promise.all([
      rehearse(site, 'shadow', { role: 'button', name: 'Inside' }, [{ do: 'hold', ms: 100 }]),
      rehearse(site, 'embedded', { role: 'button', name: 'Embedded' }, [{ do: 'hold', ms: 100 }]),
      rehearse(site, 'list', { role: 'log' }, [{ do: 'scroll', by: [0, 100] }]),
      rehearse(site, 'page', { role: 'button', name: 'Ask' }, [{ do: 'scroll', by: [0, 100] }]),
    ]);
    assert.ok(shadow.ok, shadow.error);
    const shown = pixels(path.join(tmp, 'shadow', shadow.shots[0].file), 720, 450);
    const red = reds(shown);
    assert.ok(red > 3700 && red < 4700, `the button is drawn (${red} red pixels)`);
    assert.match(embedded.error ?? '', /inside a page embedded in this one: film that page itself, set target\.url to http:.*\/part/);
    assert.ok(list.ok, list.error);
    assert.equal(list.shots[1].note, undefined);
    assert.match(page.shots[1].note ?? '', /^nothing scrolled: a component video keeps the page still/);
  } finally {
    await site.close();
  }
});

test('a component inside an embedded page is found there however busy that page is', async () => {
  const embedding = `<!doctype html><iframe id="f"></iframe><script>f.src = location.origin.replace('127.0.0.1', 'localhost') + '/part'</script>`;
  const site = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/part' ? '<button>Embedded</button>' : embedding));
  const on = { role: 'button', name: 'Embedded' } as const;
  const look: FocusLook = { background: '#fff', tinted: '#eee', output: [1280, 800], size: [960, 540], maxZoom: 3 };
  const { browser, page } = await openTake(validTake(base({ url: site.url, focus: { on } })));
  try {
    const embeddedPage = page.frames().find((f) => f !== page.mainFrame())!;
    const busy = embeddedPage.evaluate(() => {
      for (const end = performance.now() + 1000; performance.now() < end; );
    });
    await Promise.all([busy, assert.rejects(isolate(page, { on, room: [0, 0, 0, 0] }, [1280, 800], { light: look, dark: look }, async () => {}), /inside a page embedded in this one: film that page itself/)]);
  } finally {
    await browser.close();
    await site.close();
  }
});

test('a component stands in the middle of the page whatever the page around it, and what opens outside the picture is noted with the room it needs', async () => {
  const site = await servePage(PARTS);
  try {
    const [high, wide, ask] = await Promise.all([
      rehearse(site, 'high', { css: '#high' }, [{ do: 'hold', ms: 100 }]),
      rehearse(site, 'wide', { css: '#wide' }, [{ do: 'hold', ms: 100 }]),
      rehearse(site, 'ask', { role: 'button', name: 'Ask' }, [{ do: 'click', target: { role: 'button', name: 'Ask' } }, { do: 'hold', ms: 300 }]),
    ]);
    assert.equal(high.focus!.height, 996, 'a part as tall as the page keeps its height');
    assert.equal(Math.round(high.focus!.x + high.focus!.width / 2), 720);
    assert.deepEqual(wide.viewport, [1796, 900]);
    assert.ok(wide.focus!.width >= 1796);
    const note = /set target\.focus\.room to \[(.*)\]/.exec(ask.notes?.join() ?? '');
    assert.ok(note, `the dialog is wider than the picture: ${JSON.stringify(ask.notes)}`);
    const [, right, , left] = note[1].split(', ').map(Number);
    const roomier = await probe(validTake(base({ url: site.url, focus: { on: { role: 'button', name: 'Ask' }, room: note[1].split(', ').map(Number) } }, [{ do: 'click', target: { role: 'button', name: 'Ask' } }, { do: 'hold', ms: 300 }])), path.join(tmp, 'roomier'));
    assert.ok(right > 200 && left > 200);
    const { warnings } = await record(validTake(base({ url: site.url, scale: 1, focus: { on: { role: 'button', name: 'Ask' } } }, [{ do: 'click', target: { role: 'button', name: 'Ask' } }, { do: 'hold', ms: 100 }])), { out: path.join(tmp, 'cut') });
    assert.deepEqual(warnings, ask.notes, 'the recording says it too');
    assert.equal(roomier.notes, undefined, 'the room it names is enough');
  } finally {
    await site.close();
  }
});

test('quick clicks given a length start slower and speed up to the fastest rhythm', () => {
  assert.deepEqual(clickGaps(12), Array(11).fill(PACING.multiClickGap));
  assert.deepEqual(clickGaps(3, 2000), [PACING.multiClickGap, PACING.multiClickGap]);
  const gaps = clickGaps(16, 3550);
  assert.equal(gaps.length, 15);
  for (let i = 1; i < gaps.length; i++) assert.ok(gaps[i] < gaps[i - 1], 'each gap shorter than the one before');
  assert.ok(Math.abs(gaps.at(-1)! - PACING.multiClickGap) < 5, 'ends at the fastest rhythm');
  assert.ok(Math.abs(gaps.reduce((a, b) => a + b, 0) + 16 * PACING.multiClickPress - 3550) < 1, 'fills the time it is given');
  assert.deepEqual(clickGaps(16, 500), Array(15).fill(PACING.multiClickGap), 'too little time: the fastest rhythm throughout');
});

test('a component whose edges would vanish stands on grey, in the page and in the whole picture, and any other on white or black', async () => {
  const kinds: Record<string, string> = {
    white: '<div id="x" style="background:#fff">Report</div>',
    glass: '<div id="x" style="background:#ffffff44;border:1px solid #fff8">Report</div>',
    inside: '<div id="x" style="padding:20px"><div style="background:#fff;height:100%">Report</div></div>',
    bordered: '<div id="x" style="background:#fff;border:1px solid #ddd">Report</div>',
    shadowed: '<div id="x" style="background:#fff;box-shadow:0 2px 8px rgb(0 0 0 / .15)">Report</div>',
    coloured: '<div id="x" style="background:#5b5bd6">Report</div>',
    text: '<div id="x">Report</div>',
    black: '<div id="x" style="background:#000;color:#fff">Report</div>',
  };
  const site = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><style>html { transition: background 1s; } body { background: #eef; } #x { box-sizing: border-box; width: 240px; height: 160px; margin: 60px; border-radius: 16px; font: 16px system-ui; }</style>${kinds[req.url!.slice(1)] ?? ''}`));
  try {
    const cornerOf = async (kind: string, appearance: 'light' | 'dark') => {
      const out = path.join(tmp, `ground-${kind}-${appearance}`);
      const { shots } = await probe(validTake({ version: 0, title: kind, target: { kind: 'web', url: `${site.url}${kind}`, viewport: [480, 320], appearance, focus: { on: { css: '#x' } } }, steps: [{ do: 'hold', ms: 100 }] }), out);
      return shots[0].around;
    };
    const grounds = Object.fromEntries(await Promise.all(Object.keys(kinds).map(async (kind) => [kind, await cornerOf(kind, 'light')])));
    const [white, grey] = ['rgb(255, 255, 255)', 'rgb(235, 235, 235)'];
    assert.deepEqual(grounds, { white: grey, glass: grey, inside: grey, bordered: white, shadowed: white, coloured: white, text: white, black: white });
    assert.deepEqual([await cornerOf('black', 'dark'), await cornerOf('white', 'dark')], ['rgb(31, 31, 31)', 'rgb(0, 0, 0)']);

    const take = path.join(tmp, 'on-grey.json');
    fs.writeFileSync(take, JSON.stringify({ version: 0, title: 'On grey', target: { kind: 'web', url: `${site.url}white`, viewport: [480, 320], scale: 1, focus: { on: { css: '#x' }, room: [20, 200] } }, resolution: [960, 540], loop: 'none', steps: [{ do: 'hold', ms: 100 }] }));
    const { video } = await run(take);
    const row = execFileSync(ffmpegPath(), ['-v', 'error', '-i', video, '-frames:v', '1', '-vf', 'format=gray,crop=960:1:0:270', '-f', 'rawvideo', '-']);
    for (const x of [2, 200, 757, 957]) assert.ok(Math.abs(row[x] - 235) <= 2, `${row[x]} at ${x}`);
    assert.ok(row[320] >= 253, `the card itself is ${row[320]}`);
  } finally {
    await site.close();
  }
});

const LATER = (_: unknown, res: ServerResponse) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><meta charset="utf-8"><style>body { margin: 0 } section { padding: 40px }</style>
  <main><section><div id="days"><button>Next</button> <span>May</span></div></section><div style="height: 5000px"></div></main>
  <script>
    document.querySelector('button').onclick = () => {
      const lazy = document.createElement('section');
      lazy.innerHTML = '<div style="position: relative"><button>Next</button><b style="position: absolute">June</b></div>';
      document.querySelector('main').append(lazy);
      const shell = document.createElement('div');
      shell.innerHTML = '<div role="tooltip" style="position: fixed; left: 200px; top: 100px">Moved on</div>';
      document.querySelector('section').append(shell);
    };
  </script>`);

test('parts of the page that load later stay out of a component video, and what floats above it shows', async () => {
  const site = await servePage(LATER);
  try {
    const next = { do: 'click', target: { role: 'button', name: 'Next' } };
    const { ok, error, notes, outlines } = await rehearse(site, 'later', { css: '#days' }, [next, next, { do: 'hold', ms: 100 }]);
    assert.ok(ok, error);
    assert.equal(notes, undefined);
    assert.match(outlines[1], /Moved on/);
    assert.doesNotMatch(outlines[1], /June/);
  } finally {
    await site.close();
  }
});

const SWAPPED = `<!doctype html><meta charset="utf-8"><h1>Docs</h1><main><section class="other"><b>Another</b></section><section class="card"><b>First</b> <button>Copy</button> <button>Wrap</button> <button>Later</button> <button>Thank</button> <button>Empty</button></section></main>
<script>
  const again = (words) => {
    const card = document.querySelector('.card').cloneNode(true);
    card.removeAttribute('data-take-on');
    card.querySelector('b').textContent = words;
    return card;
  };
  const thanks = Object.assign(document.createElement('p'), { textContent: 'Thank you' });
  document.addEventListener('click', ({ target }) => {
    const card = document.querySelector('.card');
    const main = document.querySelector('main');
    if (target.textContent === 'Copy') card.replaceWith(again('Second'));
    if (target.textContent === 'Wrap') {
      const next = document.createElement('main');
      next.append(Object.assign(document.createElement('section'), { textContent: 'Another again' }), again('Third'));
      main.replaceWith(next);
    }
    if (target.textContent === 'Later') {
      const next = again('Fourth');
      card.remove();
      setTimeout(() => main.append(next), 200);
    }
    if (target.textContent === 'Thank') card.replaceWith(thanks);
    if (target.textContent === 'Empty') card.remove();
  });
</script>`;

test('a component the site swaps for a new copy stays in the picture, whatever part of the page is swapped, and an empty picture is noted', async () => {
  const site = await servePage(SWAPPED);
  const click = (name: string, says?: string) => ({ do: 'click', target: { role: 'button', name }, ...(says ? { waitFor: { text: says } } : {}) });
  try {
    const kept = await rehearse(site, 'swapped', { css: '.card' }, [click('Copy', 'Second'), click('Wrap', 'Third'), click('Later', 'Fourth'), click('Thank', 'Thank you'), { do: 'hold', ms: 100 }]);
    assert.ok(kept.ok, kept.error);
    assert.equal(kept.notes, undefined);
    ['Second', 'Third', 'Fourth', 'Thank you'].forEach((words, i) => assert.match(kept.outlines[i + 1], new RegExp(words)));
    for (const outline of kept.outlines) assert.doesNotMatch(outline, /Docs|Another/);
    const gone = await rehearse(site, 'emptied', { css: '.card' }, [click('Empty'), { do: 'hold', ms: 100 }]);
    assert.match(`${gone.notes}`, /^step 1: nothing of the component is on the page after this step, so the picture is empty$/);
  } finally {
    await site.close();
  }
});

test('the cursor waits beside the component, inside the picture', () => {
  const region = focusRegion({ x: 500, y: 300, width: 200, height: 200 }, [48, 48, 48, 48], [1920, 1080], 5);
  const framing = { region, element: { x: 500, y: 300, width: 200, height: 200 }, viewport: [1440, 900] as [number, number], tinted: false };
  const [x, y] = besideComponent(framing);
  assert.ok(x > 700 && x < region.x + region.width && y > 300 && y < 500, `${x}, ${y}`);
  const wide = { x: 0, y: 300, width: 1440, height: 100 };
  const [, below] = besideComponent({ ...framing, element: wide, region: focusRegion(wide, [48, 0, 48, 0], [1920, 1080], 5) });
  assert.ok(below > 400 && below < 700, `${below}`);
});
