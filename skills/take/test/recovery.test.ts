import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake } from '../src/drivers/web/browser.ts';
import { perform, performSetup } from '../src/drivers/web/driver.ts';
import { PACING } from '../src/drivers/web/pacing.ts';
import { pageNotes } from '../src/drivers/web/page-watch.ts';
import { pageOutline } from '../src/probe/outline.ts';
import { holds } from '../src/drivers/web/targets.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import type { Take } from '../src/take/format.ts';
import { loggingPage as page, realtimeClock, servePage, validTake, withShortFind, type TestSite } from './fixtures.ts';

const PAGES: Record<string, string> = {
  '/slow': page('<main id="m">Loading…</main>', `
    fetch('/data').then((r) => r.text()).then((t) => { m.innerHTML = '<button onclick="log(\\'go\\')">' + t + '</button>'; });`),
  '/below': page('<div style="height: 1800px">Top</div><button onclick="log(\'far\')">Far down</button><div style="height: 600px"></div>'),
  '/covered': page('<div style="padding-top: 80px"><button onclick="log(\'save\')">Save</button></div><div id="toast">Saved a draft</div>', `
    setTimeout(() => toast.remove(), 2500);`),
  '/late': page('<button id="b" disabled onclick="log(\'send\')">Send</button>', `
    setTimeout(() => (b.disabled = false), 2500);`),
  '/rerender': page('<div id="w"></div>', `
    const draw = () => (w.innerHTML = '<button onclick="log(\\'ok\\')">Again</button>');
    draw();
    addEventListener('mousemove', () => { const t = setInterval(draw, 120); setTimeout(() => clearInterval(t), 500); }, { once: true });`),
  '/rerender-nonstop': page('<div id="w"></div>', `
    const draw = () => (w.innerHTML = '<button onclick="log(\\'ok\\')">Again</button>');
    draw();
    addEventListener('mousemove', () => {
      const until = performance.now() + (location.hash ? 1e9 : 1200);
      const { port1, port2 } = new MessageChannel();
      port1.onmessage = () => { draw(); if (performance.now() < until) port2.postMessage(0); };
      port2.postMessage(0);
    }, { once: true });`),
  '/blocked': page('<div style="padding-top: 80px"><button>Save</button></div><div id="toast" aria-label="Cookie banner">We use cookies</div>'),
  '/bot-wall': page('<h4>Click the button below to continue shopping</h4><button>Continue shopping</button>'),
  '/links': page('<a href="/links/next">Next</a>'),
  '/links/next': page('<h1>Next page</h1>'),
  '/twins': page('<button>Create</button><button>Create project</button>'),
  '/roles': page('<a href="#in">Zoom In</a><a href="#top">Top</a><a href="#top">Top</a><ul><li><input type="checkbox" class="a">Buy oat milk</li><li><input type="checkbox" class="b" onclick="log(\'b\')">Call the bank</li></ul>'),
  '/written': page('<button aria-label="Refuse the use of cookies and other data" onclick="log(\'refused\')"><span>Refuse all</span></button><button>Accept all</button><a href="#city" onclick="log(\'city\')"><span>Riverton</span><span style="margin-left:8px">City</span></a>'),
  '/drawings': page('<div style="height:900px"><canvas width="10" height="10"></canvas><canvas width="10" height="10"></canvas><canvas width="10" height="10"></canvas><canvas width="10" height="10"></canvas></div><canvas width="200" height="100"></canvas>', 'scrollTo(0, 900);'),
  '/bot-spins': page('<button>Start</button>', `
    document.querySelector('button').onclick = () => { document.body.innerHTML = '<h1>Human Verification</h1>'; for (;;) if (Date.now() < 0) break; };`),
  '/before-the-wall': page('<a href="/bot-wall">Results</a>'),
  '/counted': page('<nav><a href="/issues" onclick="event.preventDefault()">Issues <span aria-hidden="true">871</span><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">(871)</span></a></nav><div style="height:2000px"></div><a href="/good">Good first issues</a>'),
  '/throws': page('<button onclick="null.x">Break</button>'),
  '/dies': page('<button onclick="document.body.innerHTML = \'\'; null.x">Break</button>'),
  '/dies-late': page('<p>Hi</p>', `setTimeout(() => { document.body.innerHTML = '<div style="height:400px;background:#fff"></div>'; null.x; }, 700);`),
  '/crash-screen': page('<button onclick="document.body.innerHTML = \'<h2>Application error: a client-side exception has occurred (see the browser console for more information).</h2>\'; null.x">Break</button>'),
  '/fleeting': page('<button onmouseover="this.remove()">Play</button>'),
  '/consent': page('<button onclick="log(\'buy\')">Buy</button><iframe id="f" style="position:fixed;inset:auto 0 0;width:100%;height:220px;border:0"></iframe>', `
    f.src = location.origin.replace('127.0.0.1', 'localhost') + '/consent/frame'; addEventListener('message', () => f.remove());`),
  '/consent/frame': page('<div style="height:90px;background:#eee">We value your privacy</div><button onclick="parent.postMessage(1, \'*\')">Accept all</button>'),
  '/consent/covered': page('<iframe id="f" style="position:fixed;inset:auto 0 0;width:100%;height:220px;border:0"></iframe><div style="position:fixed;inset:0" aria-label="Veil"></div>', `
    f.src = location.origin.replace('127.0.0.1', 'localhost') + '/consent/frame';`),
};

let server: TestSite;
let base: string;
before(async () => {
  server = await servePage((req, res) => {
    if (req.url === '/data') return void setTimeout(() => res.end('Ready'), 1500);
    const html = PAGES[req.url ?? ''];
    if (!html) return void res.writeHead(404).end();
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
  });
  base = server.url.slice(0, -1);
});
after(() => server.close());

function take(path: string, steps: unknown[]): Take {
  return validTake({ version: 0, title: 't', target: { kind: 'web', url: base + path, viewport: [800, 600], scale: 1 }, steps });
}

async function play(path: string, steps: unknown[]) {
  const { browser, page } = await openTake(take(path, steps));
  try {
    const log = await perform(page, take(path, steps), realtimeClock());
    return { log, clicked: await page.locator('#log').textContent() };
  } finally {
    await browser.close();
  }
}

async function failure(path: string, steps: unknown[]): Promise<string> {
  const err = await withShortFind(() => play(path, steps)).then(() => undefined, (e) => e);
  assert.ok(err instanceof TakeError, `expected a TakeError, got ${err}`);
  return err.message;
}

const click = (name: string) => ({ do: 'click', target: { role: 'button', name, exact: true } });

test('waits for a slow app to finish loading before the first step', async () => {
  const { clicked } = await play('/slow', [click('Ready')]);
  assert.equal(clicked, 'go;');
});

test('scrolls to a button below the fold, like a person would', async () => {
  const { log, clicked } = await play('/below', [click('Far down')]);
  assert.equal(clicked, 'far;');
  assert.ok(log.events.some((e) => e.type === 'scroll'), 'the scroll is in the video, not a jump');
});

test('waits for a toast passing over the button, then clicks', async () => {
  assert.equal((await play('/covered', [click('Save')])).clicked, 'save;');
});

test('waits for a button that enables a moment later', async () => {
  assert.equal((await play('/late', [click('Send')])).clicked, 'send;');
});

test('follows a button that is re-rendered while the cursor travels to it', async () => {
  assert.equal((await play('/rerender', [click('Again')])).clicked, 'ok;');
});

test('waits for a button that is redrawn faster than it can be measured, and says so when that never ends', async () => {
  assert.equal((await play('/rerender-nonstop', [click('Again')])).clicked, 'ok;');
  assert.equal(await failure('/rerender-nonstop#forever', [click('Again')]), 'step 1: button "Again" is redrawn all the time, so it can\'t be reached');
});

async function afterSetup(path: string, setup: unknown[]) {
  const t = validTake({ version: 0, title: 't', target: { kind: 'web', url: base + path, viewport: [800, 600], scale: 1 }, setup, steps: [{ do: 'hold', ms: 100 }] });
  const { browser, page } = await openTake(t);
  try {
    const error = await withShortFind(() => performSetup(page, t, realtimeClock())).then(() => undefined, (e: Error) => e.message);
    return { error, notes: pageNotes(page), frames: page.frames().length, outline: (await pageOutline(page)).whole };
  } finally {
    await browser.close();
  }
}

test('a banner inside a frame from another site is listed in the outline and closed by name', async () => {
  const before = await afterSetup('/consent', [{ do: 'hold', ms: 100 }]);
  assert.match(before.outline, /# Inside a page embedded from localhost.*\n[^#]*- button "Accept all"/);
  const closed = await afterSetup('/consent', [{ do: 'click', target: { role: 'button', name: 'Accept all' }, waitFor: { hidden: { text: 'We value your privacy' } } }]);
  assert.deepEqual([closed.error, closed.frames], [undefined, 1]);
  const covered = await afterSetup('/consent/covered', [{ do: 'click', target: { role: 'button', name: 'Accept all' } }]);
  assert.match(covered.error ?? '', /^opening the app: setup step 1: button "Accept all" is covered by div "Veil"/);
});

test('something in an embedded page counts as gone only once that page answers', async () => {
  const { browser, page } = await openTake(take('/consent', [{ do: 'hold', ms: 100 }]));
  try {
    const gone = () => holds(page, { hidden: { text: 'We value your privacy' } });
    const embeddedPage = page.frames().find((f) => f !== page.mainFrame())!;
    const busy = embeddedPage.evaluate(() => {
      for (const end = performance.now() + 1500; performance.now() < end; );
    });
    const [whileBusy] = await Promise.all([gone(), busy]);
    assert.equal(whileBusy, false);
    await embeddedPage.evaluate(() => document.body.replaceChildren());
    assert.equal(await gone(), true);
  } finally {
    await browser.close();
  }
});

test('an optional setup step is skipped, with a note, only when its target is not on the page', async () => {
  const skipped = await afterSetup('/links', [{ do: 'click', target: { role: 'button', name: 'Accept all' }, optional: true }]);
  assert.equal(skipped.error, undefined);
  assert.match(skipped.notes.join(), /^setup step 1 was skipped, because button "Accept all" wasn't on the page/);
  const there = await afterSetup('/consent', [{ do: 'click', target: { role: 'button', name: 'Accept all' }, optional: true }]);
  assert.deepEqual([there.error, there.notes], [undefined, []]);
  const play = { do: 'click', target: { role: 'button', name: 'Play' } } as const;
  const fleeting = await afterSetup('/fleeting', [{ ...play, optional: true }]);
  assert.equal(fleeting.error, undefined);
  assert.match(fleeting.notes.join(), /^setup step 1 was skipped, because what it acts on left the page before Take reached it/);
  assert.match((await afterSetup('/fleeting', [play])).error ?? '', /setup step 1: can't find button "Play"/);
  assert.match((await afterSetup('/links', [{ do: 'click', target: { role: 'button', name: 'Accept all' } }])).error ?? '', /setup step 1: can't find button "Accept all"/);
});

test('says what is in the way when something stays on top', async () => {
  assert.match(await failure('/blocked', [click('Save')]), /^step 1: button "Save" is covered by div "Cookie banner"$/);
});

test('says the site is checking for bots instead of only that a target is missing', async () => {
  const open = { do: 'click', target: { role: 'link', name: 'Results' } };
  assert.match(await failure('/before-the-wall', [open, click('Dismiss')]), /^step 2: can't find button "Dismiss": the site is showing a bot check instead of the page \("Click the button below to continue shopping"\)/);
  assert.match(await failure('/before-the-wall', [{ ...open, waitFor: { text: 'Welcome' }, timeout: 500 }]), /^step 1: waited 0\.5 s for .* the site is showing a bot check/);
  assert.match(await failure('/bot-wall', [click('Dismiss')]), /^opening the app: .*\/bot-wall opened: the site is showing a bot check/);
});

test('a click that opens another page is logged with the frame it shows from', async () => {
  const { log } = await play('/links', [{ do: 'click', target: { role: 'link', name: 'Next' }, waitFor: { visible: { role: 'heading', name: 'Next page' } } }]);
  assert.equal(log.urls?.length, 2);
  assert.match(log.urls![0][1], /\/links$/);
  assert.match(log.urls![1][1], /\/links\/next$/);
  const up = log.events.find((e) => e.type === 'up')!.frame;
  assert.ok(log.urls![1][0] >= up && log.urls![1][0] < log.frames);
});

test('names the matches when a target is ambiguous', async () => {
  assert.equal(
    (await failure('/twins', [{ do: 'click', target: { role: 'button', name: 'Creat' } }])).replace(/ at \d+, \d+/g, ''),
    'step 1: 2 elements match button "Creat" ("Create" on screen: { "css": "body > button:nth-of-type(1)" }, "Create project" on screen: { "css": "body > button:nth-of-type(2)" }); make the target more specific: the full name with "exact": true, or the "css" given for the one on screen',
  );
});

test('a wrong role is answered with the right one, and an unnamed field with a selector that works', async () => {
  const wrongRole = await failure('/roles', [{ do: 'click', target: { role: 'button', name: 'Zoom In' } }]);
  assert.match(wrongRole, /^step 1: can't find button "Zoom In" \(looked for 1\.5 s\)\. There is a link with that name: use \{"role":"link","name":"Zoom In"\}$/);
  assert.match(await failure('/roles', [{ do: 'click', target: { role: 'button', name: 'Top' } }]), /There are 2 on the page with the role "link" and that name$/);
  assert.match(await failure('/roles', [{ do: 'wait', for: { visible: { role: 'option', name: 'Zoom In' } }, timeout: 300 }]), /to show\. There is a link with that name: use/);
  const unnamed = await failure('/roles', [{ do: 'click', target: { role: 'checkbox', name: 'Call the bank' } }]);
  const css = /The checkbox beside "Call the bank" has no name of its own: use (\{.*\})$/.exec(unnamed)?.[1];
  assert.ok(css, unnamed);
  assert.equal((await play('/roles', [{ do: 'click', target: JSON.parse(css) }])).clicked, 'b;');
});

test('a button is found by the words written on it, when its hidden name says something else', async () => {
  const words = await play('/written', [{ do: 'click', target: { role: 'button', name: 'Refuse all' } }, { do: 'click', target: { role: 'link', name: 'Riverton City' } }]);
  assert.equal(words.clicked, 'refused;city;');
  const { error, notes } = await afterSetup('/written', [{ do: 'click', target: { role: 'button', name: 'Refuse all', exact: true }, optional: true }]);
  assert.deepEqual([error, notes], [undefined, []]);
});

test('several matches of a selector are listed with the one on screen first, a selector for it and its place', async () => {
  const message = await failure('/drawings', [{ do: 'click', target: { css: 'canvas' } }]);
  assert.match(message, /^step 1: 5 elements match element "canvas" \(one with no name on screen at \d+, \d+: \{ "css": ".+?" \}, .*, …\); use the "css" given for the one you mean; a click or a hover also takes a point/);
});

test('a script that runs in circles behind a bot check is named as the bot check', async (t) => {
  const saved = PACING.unanswered;
  PACING.unanswered = { ...saved, script: 1500 };
  t.after(() => (PACING.unanswered = saved));
  assert.match(await failure('/bot-spins', [click('Start')]), /^step 1: the page stopped answering for 1\.5 s: the site is showing a bot check instead of the page \("Human Verification"\)/);
});

test('an ambiguous name is listed as the page names it, with a CSS target for the one on screen that works', async () => {
  const message = await failure('/counted', [{ do: 'click', target: { role: 'link', name: 'Issues' } }]);
  assert.match(message, /^step 1: 2 elements match link "Issues" \("Issues \(871\)" on screen at \d+, \d+: \{ "css": "a\[href=\\"\/issues\\"\]" \}, "Good first issues"\)/);
  await play('/counted', [{ do: 'click', target: { role: 'link', name: 'Issues (871)', exact: true } }]);
  await play('/counted', [{ do: 'click', target: { css: 'a[href="/issues"]' } }]);
});

test('an error the app survives is noted on its step, and named when a later step fails', async () => {
  const { log } = await play('/throws', [click('Break'), { do: 'hold', ms: 300 }]);
  assert.match(log.steps[0].note ?? '', /^the app threw an error \(".*null.*"\) and went on working/);
  assert.equal(log.steps[1].note, undefined);
  assert.match(await failure('/throws', [click('Break'), click('Saved')]), /^step 2: can't find button "Saved" \(looked for 1\.5 s\)\. Before that the app threw an error \(".*null.*"\), which may be why$/);
});

test('stops when an error leaves the app with an empty page or its error screen', async () => {
  const stopped = (screen: string) => new RegExp(`^step 1: the app threw an error and shows ${screen}: ".*null.*"\\. Take stops rather than film a broken app`);
  assert.match(await failure('/dies', [click('Break')]), stopped('an empty page'));
  assert.match(await failure('/crash-screen', [click('Break')]), stopped('its error screen'));
  const started = Date.now();
  assert.match(await failure('/dies-late', [{ do: 'hold', ms: 30_000 }]), stopped('an empty page'));
  assert.ok(Date.now() - started < 15_000, 'without filming the empty page to the end');
});

