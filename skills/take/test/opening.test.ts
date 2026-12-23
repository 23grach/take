import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake, untilReady } from '../src/drivers/web/browser.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { openProblem } from '../src/drivers/web/open-problem.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import type { Condition, Take } from '../src/take/format.ts';
import { fastClock, loggingPage as page, servePage, validTake, type TestSite } from './fixtures.ts';
import { selfSignedSite } from './setup-fixtures.ts';

const PAGES: Record<string, string> = {
  '/born-dead': page('', `document.body.innerHTML = ''; undefinedFunction();`),
  '/slow-start': page('', `document.body.innerHTML = ''; setTimeout(() => (document.body.innerHTML = '<p>Here</p>'), 900); undefinedFunction();`),
  '/load-error': page('<p>Hi</p>', `undefinedFunction();`),
  '/hydration': page('<p>Hi</p>', `throw new Error("Minified React error #418; visit https://react.dev/errors/418?args[]=text for the full message");`),
  '/slow-and-loud': page('', `setTimeout(() => null.x, 100); setTimeout(() => { document.body.innerHTML = '<h1>Orders</h1>'; }, 5000);`),
  '/sealed': page('<sealed-app style="display:block;height:200px"></sealed-app>', `document.getElementById('log').remove();
    document.querySelector('sealed-app').attachShadow({ mode: 'closed' }).innerHTML = '<h1>Orders</h1>'; setTimeout(() => null.x, 100);`),
  '/endless': page('<p>Readable</p><img src="/never.png">'),
  '/chatty': page('<p>Readable</p>', "fetch('/never.png')"),
};

let noHiddenHits = 0;
let server: TestSite;
let base: string;
before(async () => {
  server = await servePage((req, res) => {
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
  const { browser, page } = await openTake(take('/endless', [{ do: 'hold', ms: 100 }]));
  try {
    assert.equal(await page.getByText('Readable').count(), 1);
    assert.ok(Date.now() - started < 15_000, `opened after ${Date.now() - started} ms`);
  } finally {
    await browser.close();
  }
});

test('a page that keeps a request to its server open is filmed after a few seconds', async () => {
  const started = Date.now();
  const { browser, page } = await openTake(take('/chatty', [{ do: 'hold', ms: 100 }]));
  try {
    assert.equal(await page.getByText('Readable').count(), 1);
    assert.ok(Date.now() - started < 8000, `opened after ${Date.now() - started} ms`);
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
