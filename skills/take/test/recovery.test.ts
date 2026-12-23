import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake, untilReady } from '../src/drivers/web/browser.ts';
import { realtimeClock } from '../src/drivers/web/clock.ts';
import { perform, performSetup } from '../src/drivers/web/driver.ts';
import { pageNotes } from '../src/drivers/web/page-watch.ts';
import { pageOutline } from '../src/probe/outline.ts';
import { openProblem } from '../src/drivers/web/open-problem.ts';
import { holds } from '../src/drivers/web/targets.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import type { Condition, Take } from '../src/take/format.ts';
import { fastClock, servePage, validTake, withShortFind, type TestSite } from './fixtures.ts';
import { selfSignedSite } from './setup-fixtures.ts';

const page = (body: string, script = '') => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 16px system-ui; } button { font: inherit; padding: 10px 16px; cursor: pointer; }
  #toast { position: fixed; left: 0; right: 0; top: 0; height: 200px; background: #222; color: #fff; }
</style>${body}<p id="log"></p><script>
  const log = (t) => (document.getElementById('log').textContent += t + ';');
  ${script}
</script>`;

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
  '/counted': page('<nav><a href="/issues" onclick="event.preventDefault()">Issues <span aria-hidden="true">871</span><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">(871)</span></a></nav><div style="height:2000px"></div><a href="/good">Good first issues</a>'),
  '/throws': page('<button onclick="null.x">Break</button>'),
  '/dies': page('<button onclick="document.body.innerHTML = \'\'; null.x">Break</button>'),
  '/dies-late': page('<p>Hi</p>', `setTimeout(() => { document.body.innerHTML = '<div style="height:400px;background:#fff"></div>'; null.x; }, 700);`),
  '/born-dead': page('', `document.body.innerHTML = ''; undefinedFunction();`),
  '/crash-screen': page('<button onclick="document.body.innerHTML = \'<h2>Application error: a client-side exception has occurred (see the browser console for more information).</h2>\'; null.x">Break</button>'),
  '/slow-start': page('', `document.body.innerHTML = ''; setTimeout(() => (document.body.innerHTML = '<p>Here</p>'), 900); undefinedFunction();`),
  '/load-error': page('<p>Hi</p>', `undefinedFunction();`),
  '/hydration': page('<p>Hi</p>', `throw new Error("Minified React error #418; visit https://react.dev/errors/418?args[]=text for the full message");`),
  '/native': page(`<meta name="viewport" content="width=device-width"><style>select, input, button, a { display: block; max-width: 240px; margin: 20px 40px; font: 20px system-ui; }</style>
    <select aria-label="Size"><option>Small<option>Large</select><input type="date" aria-label="Day"><input type="file" aria-label="Photo">
    <button onclick="log(confirm('Delete Moodboard?'))">Delete</button><button onclick="document.querySelector('[type=date]').showPicker()">Pick a day</button>
    <a href="/links/next" target="_blank">Terms</a><select aria-label="Own menu" onmousedown="event.preventDefault(); log('own menu')"><option>One</select>
    <button onclick="setTimeout(() => alert('Saved'), 500)">Save</button><button onclick="print()">Print</button>
    <select multiple aria-label="Colours" style="height: 60px"><option>Red<option>Blue</select>
    <input aria-label="City" list="cities"><datalist id="cities"><option>Lisbon<option>Oslo</datalist>`),
  '/slow-and-loud': page('', `setTimeout(() => null.x, 100); setTimeout(() => { document.body.innerHTML = '<h1>Orders</h1>'; }, 5000);`),
  '/sealed': page('<sealed-app style="display:block;height:200px"></sealed-app>', `document.getElementById('log').remove();
    document.querySelector('sealed-app').attachShadow({ mode: 'closed' }).innerHTML = '<h1>Orders</h1>'; setTimeout(() => null.x, 100);`),
  '/greets': page('<p>Hi</p>', `alert('Welcome');`),
  '/consent': page('<button onclick="log(\'buy\')">Buy</button><iframe id="f" style="position:fixed;inset:auto 0 0;width:100%;height:220px;border:0"></iframe>', `
    f.src = location.origin.replace('127.0.0.1', 'localhost') + '/consent/frame'; addEventListener('message', () => f.remove());`),
  '/consent/frame': page('<div style="height:90px;background:#eee">We value your privacy</div><button onclick="parent.postMessage(1, \'*\')">Accept all</button>'),
  '/consent/covered': page('<iframe id="f" style="position:fixed;inset:auto 0 0;width:100%;height:220px;border:0"></iframe><div style="position:fixed;inset:0" aria-label="Veil"></div>', `
    f.src = location.origin.replace('127.0.0.1', 'localhost') + '/consent/frame';`),
  '/endless': page('<p>Readable</p><img src="/never.png">'),
};

let server: TestSite;
let base: string;
let noHiddenHits = 0;
before(async () => {
  server = await servePage((req, res) => {
    if (req.url === '/data') return void setTimeout(() => res.end('Ready'), 1500);
    if (req.url === '/never.png') return void res.writeHead(200, { 'Content-Type': 'image/png' }).write('');
    if (req.url === '/broken') return void res.writeHead(500).end('Internal error');
    if (req.url === '/forbidden') return void res.writeHead(403).end('Forbidden');
    if (req.url === '/no-hidden') {
      noHiddenHits += 1;
      if (noHiddenHits === 1) return void res.writeHead(403).end();
      return void res.writeHead(200, { 'Content-Type': 'text/html' }).end('<p>Welcome</p>');
    }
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

for (const device of ['desktop', 'phone'] as const) {
  const target = (role: string, name: string) => ({ do: 'click', target: { role, name } });
  const onNative = async (steps: unknown[]) => {
    const t = validTake({ version: 0, title: 't', target: { kind: 'web', url: `${base}/native`, scale: 1, device, ...(device === 'phone' ? {} : { viewport: [800, 700] }) }, steps });
    const { browser, page } = await openTake(t);
    try {
      return await perform(page, t, realtimeClock(), { watch: false }).then(async ({ steps }) => (await page.locator('#log').textContent()) + steps.map((s) => s.note ?? '').join(''), (e) => (e instanceof TakeError ? e.message : `not a TakeError: ${e}`));
    } finally {
      await browser.close();
    }
  };

  test(`a click that opens something outside the page stops the take and says what to do instead (${device})`, async () => {
    assert.match((await onNative([target('combobox', 'Size')]))!, /^step 1: combobox "Size" opened the (browser|phone)'s own list of choices\. It isn't part of the page, so the video can't show it\. (Choose from the keyboard|Leave this step out)/);
    assert.match((await onNative([{ do: 'hold', ms: 100 }, { do: 'click', target: { label: 'Day' } }]))!, /^step 2: field labelled "Day" opened the (browser's own calendar|phone's own date picker)/);
    assert.match((await onNative([target('button', 'Pick a day')]))!, /^step 1: button "Pick a day" opened the (browser's own calendar|phone's own date picker)/);
    assert.match((await onNative([{ do: 'click', target: { label: 'Photo' } }]))!, /^step 1: field labelled "Photo" opened the (system|phone)'s own window for choosing a file/);
    assert.match((await onNative([target('button', 'Delete')]))!, /^step 1: button "Delete" opened the browser's own confirm window \("Delete Moodboard\?"\)\. .* Take answered Cancel, so nothing happened/);
    assert.match((await onNative([target('link', 'Terms')]))!, /^step 1: link "Terms" opened a new tab \(http.*\/links\/next\)\. Take films one page\. .*start the take on the address it opens/);
    assert.match((await onNative([target('button', 'Save'), { do: 'hold', ms: 1500 }]))!, /^step \d: .* opened the browser's own alert window \("Saved"\)/);
    assert.match((await onNative([target('button', 'Print')]))!, /^step 1: button "Print" opened the (browser|phone)'s own print window/);
    assert.match(await onNative([target('listbox', 'Colours')]), device === 'phone' ? /^step 1: listbox "Colours" opened the phone's own list of choices/ : /^(the cursor covers the words)?$/);
    assert.match(await onNative([{ do: 'click', target: { label: 'City' } }]), /^the field has a list of suggestions that the browser draws itself, so the video does not show it/);
    assert.equal(await onNative([target('combobox', 'Own menu')]), 'own menu;', 'a list the app draws itself is filmed');
  });
}

test('a list can be chosen from with the keyboard, and a window the page opens while loading is only noted', async () => {
  const steps = [{ do: 'press', key: 'Tab' }, { do: 'type', text: 'Large' }, { do: 'hold', ms: 100 }];
  const { browser, page } = await openTake(take('/native', steps));
  try {
    await perform(page, take('/native', steps), realtimeClock());
    assert.equal(await page.getByRole('combobox', { name: 'Size' }).inputValue(), 'Large');
    await page.goto(`${base}/greets`);
    await perform(page, take('/greets', [{ do: 'hold', ms: 100 }]), realtimeClock());
    assert.match(pageNotes(page).join(), /the page opened the browser's own alert window \("Welcome"\) before filming started/);
  } finally {
    await browser.close();
  }
});

async function afterSetup(path: string, setup: unknown[]) {
  const t = validTake({ version: 0, title: 't', target: { kind: 'web', url: base + path, viewport: [800, 600], scale: 1 }, setup, steps: [{ do: 'hold', ms: 100 }] });
  const { browser, page } = await openTake(t);
  try {
    const error = await withShortFind(() => performSetup(page, t, realtimeClock())).then(() => undefined, (e: Error) => e.message);
    return { error, notes: pageNotes(page), frames: page.frames().length, outline: await pageOutline(page) };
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
  assert.match((await afterSetup('/links', [{ do: 'click', target: { role: 'button', name: 'Accept all' } }])).error ?? '', /setup step 1: can't find button "Accept all"/);
});

test('says what is in the way when something stays on top', async () => {
  assert.match(await failure('/blocked', [click('Save')]), /^step 1: button "Save" is covered by div "Cookie banner"$/);
});

test('says the site is checking for bots instead of only that a target is missing', async () => {
  assert.match(await failure('/bot-wall', [click('Dismiss')]), /^step 1: can't find button "Dismiss": the site is showing a bot check instead of the page \("Click the button below to continue shopping"\)/);
  assert.match(await failure('/bot-wall', [{ do: 'wait', for: { text: 'Results' } }]), /the site is showing a bot check/);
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
    await failure('/twins', [{ do: 'click', target: { role: 'button', name: 'Create' } }]),
    'step 1: 2 elements match button "Create" ("Create" on screen: { "css": "body > button:nth-of-type(1)" }, "Create project" on screen: { "css": "body > button:nth-of-type(2)" }); make the target more specific: the full name with "exact": true, or the "css" given for the one on screen',
  );
});

test('an ambiguous name is listed as the page names it, with a CSS target for the one on screen that works', async () => {
  const message = await failure('/counted', [{ do: 'click', target: { role: 'link', name: 'Issues' } }]);
  assert.match(message, /^step 1: 2 elements match link "Issues" \("Issues \(871\)" on screen: \{ "css": "a\[href=\\"\/issues\\"\]" \}, "Good first issues"\)/);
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

test('opening the app: error pages and errors while loading are explained', async () => {
  const open = (path: string) => openTake(take(path, [{ do: 'hold', ms: 100 }])).then(({ browser }) => browser.close().then(() => ''), (e) => (e instanceof TakeError ? e.message : `not a TakeError: ${e}`));
  assert.match(await open('/broken'), /^opening the app: .*\/broken answered with error 500/);
  assert.match(await open('/nowhere'), /^opening the app: .*\/nowhere answered with error 404/, 'an error with an empty page is named too');
  assert.equal(await open('/load-error'), '', 'the page still shows');
  assert.equal(await open('/hydration'), '', 'React recovers from a hydration mismatch on its own');
});

const holdAt = (url: string) => validTake({ version: 0, title: 't', target: { kind: 'web', url, viewport: [800, 600], scale: 1 }, steps: [{ do: 'hold', ms: 100 }] });
const openingProblem = (url: string) =>
  openTake(holdAt(url)).then(
    ({ browser }) => browser.close(),
    (e) => (e instanceof TakeError ? e.message : `not a TakeError: ${e}`),
  );

test('opening the app: what stops a browser is said in plain words, with what to do', async () => {
  const closed = await servePage('');
  await closed.close();
  assert.equal(await openingProblem(closed.url), `opening the app: nothing answers at ${closed.url}. Is the app running?`);
  assert.equal(await openingProblem(`${closed.url}session-timeout`), `opening the app: nothing answers at ${closed.url}session-timeout. Is the app running?`);
  assert.equal(await openingProblem('https://take-nowhere.invalid/'), 'opening the app: nothing answers at https://take-nowhere.invalid/. Check the address and the internet connection');
  assert.equal(await openingProblem(base.replace('http:', 'https:')), `opening the app: ${base.replace('http:', 'https:')} doesn't answer over https. Try the same address with http://`);
  assert.equal(await openingProblem('http://127.0.0.1:6000/'), 'opening the app: browsers refuse to open port 6000. Run the app on another port, e.g. 3000, and change target.url');
});

test('opening the app: a site behind the browser\'s password prompt works with the name and password in its address, and nothing repeats them', async () => {
  const allowed = `Basic ${Buffer.from('ann:s3cret/50%').toString('base64')}`;
  const staging = await servePage((req, res) => {
    if (req.headers.authorization !== allowed) return void res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="staging"' }).end();
    res.writeHead(200, { 'Content-Type': 'text/html' }).end(req.url === '/data' ? 'Loaded' : '<p></p><script>fetch("/data").then((r) => r.text()).then((text) => { document.querySelector("p").textContent = text; });</script>');
  });
  const elsewhere = await servePage((_, res) => void res.writeHead(302, { Location: staging.url }).end());
  const signedIn = (url: string, secret: string) => url.replace('//', `//${secret}@`);
  try {
    assert.match(String(await openingProblem(staging.url)), /asks for a user name and password in the browser's own prompt, which Take can't fill in\. .* add them to target\.url yourself: http:\/\/name:password@127\.0\.0\.1:\d+\/\. They never show in the video/);
    const take = holdAt(signedIn(staging.url, 'ann:s3cret%2F50%25'));
    const { browser, page } = await openTake(take);
    try {
      assert.equal(await page.locator('p').textContent(), 'Loaded', 'the app can ask its own server for data');
      const log = await perform(page, take, fastClock());
      assert.equal(log.url, staging.url);
      assert.ok(!JSON.stringify(log).includes('s3cret'), 'the capture never holds the password');
    } finally {
      await browser.close();
    }
    assert.equal(await openingProblem(signedIn(staging.url, 'ann:s3cret')), `opening the app: ${staging.url} didn't accept the user name and password in the take's address; check them in target.url`);
    assert.match(String(await openingProblem(signedIn(elsewhere.url, 'ann:s3cret%2F50%25'))), new RegExp(`${staging.url} asks for a user name and password`), 'the password goes to no other site');
  } finally {
    await staging.close();
    await elsewhere.close();
  }
});

test('opening the app: a self-signed certificate is accepted on this computer and explained anywhere else', async () => {
  const secure = await selfSignedSite('<p>Secure</p>');
  try {
    assert.equal(await openingProblem(secure.url), undefined);
    assert.match(openProblem('https://boards.app/', 'page.goto: net::ERR_CERT_AUTHORITY_INVALID at https://boards.app/', 30), /^https:\/\/boards\.app\/ has a security certificate the browser doesn't accept \(ERR_CERT_AUTHORITY_INVALID\), so visitors get a warning instead of the page\. Fix the certificate, or film the app on your computer/);
  } finally {
    secure.close();
  }
});

test('an app that shows nothing after an error while loading is not filmed, one that comes up a moment later is', async () => {
  const ready = async (path: string, shown?: Condition[]) => {
    const { browser, page } = await openTake(take(path, [{ do: 'hold', ms: 100 }]));
    try {
      await untilReady(page, shown, (ms) => page.waitForTimeout(ms));
      return (await page.locator('body').innerText()).trim();
    } catch (e) {
      return (e as Error).message;
    } finally {
      await browser.close();
    }
  };
  assert.match(await ready('/born-dead'), /^opening the app: the app threw an error and shows an empty page: ".*undefinedFunction.*"/);
  assert.equal(await ready('/slow-start'), 'Here');
  assert.equal(await ready('/slow-and-loud'), 'Orders');
  assert.equal(await ready('/sealed'), '', 'an app inside a closed component is not taken for an empty page');
  assert.equal(await ready('/slow-and-loud', [{ text: 'Orders' }]), 'Orders');
});

test('a page whose load event never comes still opens once it is readable', async () => {
  const started = Date.now();
  const { browser, page } = await openTake(take('/endless', [{ do: 'hold', ms: 100 }]), { quietMs: 1000 });
  try {
    assert.equal(await page.getByText('Readable').count(), 1);
    assert.ok(Date.now() - started < 15_000, `opened after ${Date.now() - started} ms`);
  } finally {
    await browser.close();
  }
});

test('a site that refuses the hidden browser opens in a visible window instead', async () => {
  noHiddenHits = 0;
  const t = take('/no-hidden', [{ do: 'hold', ms: 100 }]);
  const { browser, page, visible } = await openTake(t);
  try {
    assert.equal(visible, true);
    assert.equal(await page.locator('p').textContent(), 'Welcome');
  } finally {
    await browser.close();
  }
  const err = await openTake(take('/forbidden', [{ do: 'hold', ms: 100 }])).then(() => undefined, (e) => e);
  assert.ok(err instanceof TakeError);
  assert.match(err.message, /^opening the app: .*\/forbidden answered with error 403; check the address/);
});
