import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake } from '../src/drivers/web/browser.ts';
import { watchUninvited } from '../src/drivers/web/uninvited.ts';
import { servePage, validTake, type TestSite } from './fixtures.ts';

const BAR = 'position:fixed;left:0;right:0;bottom:0;height:140px;background:#eee;z-index:9';
const HERO = '<header><a href="/">Shop</a> <a href="/cookies">Cookies</a> <button>Menu</button></header><h1>Fresh cookies every morning</h1><p>Order before noon.</p><button>Order</button>';
const NAMED = '<p>We use cookies to improve the site.</p><button>Accept all</button><button aria-label="Reject the use of cookies">Reject all</button>';

const PAGES: Record<string, string> = {
  '/plain': `${HERO}<p>${'We bake with butter. '.repeat(60)}</p>`,
  '/bar': `${HERO}<div style="${BAR}">${NAMED}</div>`,
  '/shell': `<div style="position:fixed;inset:0">${HERO}<div style="${BAR}">${NAMED}</div></div>`,
  '/ok-only': `${HERO}<div style="${BAR}"><p>This site uses cookies.</p><button>OK, got it</button><a href="/more">More details</a></div>`,
  '/pay': `${HERO}<div style="${BAR}"><p>We use cookies.</p><button>Accept all</button><button>Reject all and subscribe</button></div>`,
  '/abo': `${HERO}<div style="${BAR}"><p>Wir verwenden Cookies.</p><button>Alle akzeptieren</button><button>Ablehnen und abonnieren</button></div>`,
  '/choices': `${HERO}<div style="${BAR}"><p>We use cookies. <a href="/policy">Cookie policy</a></p><div class="consent-banner">Do you agree? <button>Accept</button></div><button>Your choices</button></div>`,
  '/shadow': `${HERO}<div id="host"></div><script>host.attachShadow({ mode: 'open' }).innerHTML = '<div style="${BAR}">${NAMED}</div>'</script>`,
  '/embedded': `${HERO}<iframe id="f" style="${BAR};width:100%;border:0"></iframe><script>f.src = location.origin.replace('127.0.0.1', 'localhost') + '/inside'</script>`,
  '/inside': NAMED,
  '/german': `${HERO}<dialog open style="position:fixed;top:200px"><p>Wir verwenden Cookies.</p><button>Alle akzeptieren</button><button>Nur notwendige</button></dialog>`,
  '/late': `${HERO}<script>addEventListener('click', () => (document.body.insertAdjacentHTML('beforeend', \`<div style="${BAR}">${NAMED}</div>\`)))</script>`,
  '/country': `<div style="height:80px;background:#ddd">Choose another country or region to shop where you live. <button>Continue</button><button aria-label="Close">×</button></div>${HERO}`,
  '/chat': `${HERO}<button aria-label="Open chat" style="position:fixed;right:20px;bottom:20px;width:60px;height:60px;border-radius:30px">?</button>`,
  '/stack': `${HERO}<div style="position:fixed;right:10px;bottom:10px;width:320px;background:#eee"><div><p>We use cookies.</p><button>Accept all</button><button>Reject all</button></div>
    <div><p>You are visiting our store for Canada <a href="/fr">Go to the French store</a></p><button aria-label="Close">×</button></div>
    <div><div>9 people available<button aria-label="Dismiss chat">×</button></div><button>Chat now</button></div></div>`,
  '/map': `${HERO}<button aria-label="Zoom in" style="position:fixed;right:20px;bottom:20px;width:60px;height:60px">+</button><div role="dialog" style="position:fixed;top:200px;left:200px;width:300px;background:#fff">Sign in. By continuing you agree to the privacy policy. <button>Continue</button></div>`,
};

let site: TestSite;
before(async () => {
  site = await servePage((req, res) => void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><body style="margin:0">${PAGES[req.url!] ?? ''}`));
});
after(() => site.close());

async function notesOn(path: string, steps: unknown[] = [{ do: 'hold', ms: 100 }], meanwhile?: 'click') {
  const take = validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url.slice(0, -1) + path, viewport: [1000, 700], scale: 1 }, steps });
  const { browser, page } = await openTake(take);
  try {
    const uninvited = watchUninvited(page, take);
    await uninvited.look('from the first picture on');
    if (meanwhile) await page.mouse.click(500, 300);
    await uninvited.look('after step 1');
    return uninvited.notes();
  } finally {
    await browser.close();
  }
}

const refusal = (target: object) => `To keep it out, add to "setup": ${JSON.stringify({ do: 'click', target, optional: true })}`;
const byName = refusal({ role: 'button', name: 'Reject the use of cookies' });

test('a cookie window is named with the step that refuses it, wherever the page keeps it', async () => {
  const expected = [`a cookie window stands along the bottom from the first picture on. ${byName}`];
  for (const page of ['/bar', '/shell', '/shadow', '/embedded']) assert.deepEqual(await notesOn(page), expected, page);
  const [german] = await notesOn('/german');
  assert.ok(german.endsWith(refusal({ role: 'button', name: 'Nur notwendige' })), german);
});

test('a cookie window that comes later is named with the step it came after', async () => {
  assert.deepEqual(await notesOn('/late', undefined, 'click'), [`a cookie window stands along the bottom after step 1. ${byName}`]);
});

test('a cookie window without a refusal is never answered with its agreement', async () => {
  assert.deepEqual(await notesOn('/ok-only'), ['a cookie window stands along the bottom from the first picture on. It has no button that refuses at once and for free (it has "OK, got it", "More details"): close it in "setup" in as many clicks as it takes']);
  assert.match((await notesOn('/pay')).join(), /no button that refuses at once and for free \(it has "Accept all", "Reject all and subscribe"\)/);
  assert.match((await notesOn('/abo')).join(), /no button that refuses at once and for free/);
  const [choices] = await notesOn('/choices');
  assert.ok(choices.includes('(it has "Accept", "Your choices", "Cookie policy")'), choices);
});

test('a country bar and a chat button are named', async () => {
  assert.deepEqual(await notesOn('/country'), [`a country bar stands along the top from the first picture on. ${refusal({ role: 'button', name: 'Close' })}`]);
  assert.match((await notesOn('/chat')).join(), /^a chat button stands at the bottom right from the first picture on\. It has no button that closes it/);
});

test('windows piled up in one corner are told apart, each with its own way out', async () => {
  assert.deepEqual((await notesOn('/stack')).map((note) => [/^a ([a-z ]+) stands/.exec(note)![1], JSON.parse(note.slice(note.indexOf('{'))).target.name]), [['cookie window', 'Reject all'], ['country bar', 'Close'], ['chat button', 'Dismiss chat']]);
});

test('a window the video is about, and the page itself, are left alone', async () => {
  const steps = [{ do: 'click', target: { role: 'button', name: 'Accept all' } }];
  assert.deepEqual(await notesOn('/bar', steps), []);
  assert.deepEqual(await notesOn('/embedded', steps), []);
  for (const page of ['/plain', '/map']) assert.deepEqual(await notesOn(page), [], page);
});
