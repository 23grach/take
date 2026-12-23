import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from '../src/drivers/web/browser.ts';
import { servePage } from './fixtures.ts';
import { onPhone } from './phone-fixtures.ts';
import { safariCss, sheetsTranslated } from '../src/drivers/web/safari-css.ts';
import {
  chromeUserAgent,
  HARDEN_IGNORE_DEFAULT_ARGS,
  hardenLaunchArgs,
} from '../src/drivers/web/harden.ts';

test('harden launch args drop the automation blink feature and keep capture flags', () => {
  const args = hardenLaunchArgs(['--force-device-scale-factor=2']);
  assert.ok(args.includes('--disable-blink-features=AutomationControlled'));
  assert.ok(args.includes('--hide-scrollbars'));
  assert.ok(args.includes('--force-color-profile=srgb'));
  assert.ok(args.includes('--force-device-scale-factor=2'));
  assert.deepEqual([...HARDEN_IGNORE_DEFAULT_ARGS], ['--enable-automation']);
});

test('chromeUserAgent never says HeadlessChrome', () => {
  const ua = chromeUserAgent('156.0.8078.4', 'linux');
  assert.match(ua, /Chrome\/156\.0\.8078\.4/);
  assert.doesNotMatch(ua, /HeadlessChrome/);
});

test('a hardened context hides the obvious automation signals', async () => {
  const { browser, context, userAgent } = await launch({
    viewport: { width: 400, height: 300 },
    scale: 1,
  });
  try {
    const page = await context.newPage();
    const { hardenClientHints } = await import('../src/drivers/web/harden.ts');
    await hardenClientHints(context, page, userAgent);
    await page.setContent('<p>hi</p>');
    const s = await page.evaluate(() => ({ webdriver: navigator.webdriver, hasChrome: 'chrome' in window, languages: navigator.languages, plugins: navigator.plugins.length, userAgent: navigator.userAgent }));
    assert.equal(s.webdriver, undefined, `webdriver should be undefined, got ${String(s.webdriver)}`);
    assert.equal(s.hasChrome, true);
    assert.ok(s.plugins >= 1, `expected plugins, got ${s.plugins}`);
    assert.ok(s.languages.length >= 1);
    assert.match(s.userAgent, /Chrome\//);
    assert.doesNotMatch(s.userAgent, /HeadlessChrome/);
  } finally {
    await browser.close();
  }
});

test('client hints no longer advertise HeadlessChrome', async () => {
  const seen: string[] = [];
  const server = await servePage((req, res) => {
    seen.push(String(req.headers['sec-ch-ua'] ?? ''));
    res.end('ok');
  });
  try {
    const { browser, context, userAgent } = await launch();
    try {
      const page = await context.newPage();
      const { hardenClientHints } = await import('../src/drivers/web/harden.ts');
      await hardenClientHints(context, page, userAgent);
      await page.goto(server.url);
      assert.ok(seen[0], 'expected a sec-ch-ua header');
      assert.doesNotMatch(seen[0], /HeadlessChrome/);
      assert.match(seen[0], /Google Chrome/);
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
});

const STRICT = "default-src 'self'; style-src 'self' 'nonce-ok'; script-src 'self' 'nonce-ok'; font-src 'none'";

test('a phone page is told it runs in Safari on an iPhone, in its frames too', async () => {
  await onPhone('<iframe src="/embed"></iframe>', async (page) => {
    for (const frame of page.frames()) {
      const said = await frame.evaluate(() => {
        const n = navigator as Navigator & { standalone?: boolean; userAgentData?: unknown };
        return { platform: n.platform, vendor: n.vendor, touches: n.maxTouchPoints, standalone: n.standalone, hints: n.userAgentData, chrome: (window as { chrome?: unknown }).chrome, webkit: /Version\/[\d.]+ Mobile\/\w+ Safari/.test(n.userAgent) };
      });
      assert.deepEqual(said, { platform: 'iPhone', vendor: 'Apple Computer, Inc.', touches: 5, standalone: false, hints: undefined, chrome: undefined, webkit: true });
    }
  }, { files: { '/embed': '<!doctype html><p>embed</p>' } });
});

test('CSS a site writes for iPhone Safari applies: the touch-callout test holds and the system text styles are fonts', async () => {
  assert.equal(safariCss('@supports not (-webkit-touch-callout: none) { a { -webkit-touch-callout: none } }', null), '@supports not (display: block) { a { -webkit-touch-callout: none } }');
  assert.equal(safariCss('a { font: -apple-system-headline } b { font-family: -apple-system; font: -apple-system-nothing }', null), 'a { font: 590 17px/1.294118 -apple-system } b { font-family: -apple-system; font: -apple-system-nothing }');
  const html = `<style nonce="ok">p { width: 1px } @supports (-webkit-touch-callout: none) { p { width: 100px } } @supports not (-webkit-touch-callout: none) { p { width: 5px } } h1 { font: -apple-system-body } h2 { font: 10px serif }</style>
    <p></p><h1>Body</h1><h2>Headline</h2><x-app></x-app><script nonce="ok">
      document.querySelector('h2').style.setProperty('font', '-apple-system-headline');
      const inside = document.querySelector('x-app').attachShadow({ mode: 'open' });
      const style = Object.assign(document.createElement('style'), { nonce: 'ok', textContent: '@supports (-webkit-touch-callout: none) { b { display: block; height: 30px } }' });
      inside.append(style, document.createElement('b'))</script>`;
  await onPhone(html, async (page) => {
    await sheetsTranslated(page);
    const seen = await page.evaluate(() => {
      const font = (selector: string) => { const s = getComputedStyle(document.querySelector(selector)!); return [s.fontSize, s.fontWeight, s.lineHeight]; };
      return {
        width: document.querySelector('p')!.offsetWidth,
        shadow: document.querySelector('x-app')!.shadowRoot!.querySelector('b')!.offsetHeight,
        body: font('h1'),
        headline: font('h2'),
        asked: [CSS.supports('-webkit-touch-callout', 'none'), CSS.supports('(-webkit-touch-callout: none)'), CSS.supports('font', '-apple-system-body'), CSS.supports('display', 'grid'), CSS.supports('display', 'nonsense')],
      };
    });
    assert.deepEqual(seen, { width: 100, shadow: 30, body: ['17px', '400', '22px'], headline: ['17px', '590', '22px'], asked: [true, true, true, true, false] });
  }, { csp: STRICT });
});

test('phone text is drawn thin as on iOS, and nothing flashes when tapped, unless the site chooses otherwise', async () => {
  const look = (selector: string) => {
    const s = getComputedStyle(document.querySelector(selector)!) as CSSStyleDeclaration & { webkitFontSmoothing: string; webkitTapHighlightColor: string };
    return [s.webkitFontSmoothing, s.webkitTapHighlightColor];
  };
  const clear = 'rgba(0, 0, 0, 0)';
  await onPhone('<style nonce="ok">b { -webkit-font-smoothing: auto; -webkit-tap-highlight-color: red }</style><p>plain</p><b>own</b><script nonce="ok">document.adoptedStyleSheets = [new CSSStyleSheet()]</script>', async (page) => {
    assert.deepEqual(await page.evaluate(look, 'p'), ['antialiased', clear], 'also on a strict site that brings its own style sheets');
    assert.deepEqual(await page.evaluate(look, 'b'), ['auto', clear]);
  }, { csp: STRICT });
  await onPhone('<style>html { -webkit-font-smoothing: auto }</style><p>plain</p>', async (page) => assert.equal((await page.evaluate(look, 'p'))[0], 'auto'));
});

test('Apple\'s font names give Apple\'s fonts on a Mac, wherever a site names them', { skip: process.platform !== 'darwin' }, async () => {
  const word = 'Hamburgefonstiv 0123';
  const html = `<style nonce="ok">span { font-size: 20px } #apple { font-family: -apple-system, cursive } #sans { font-family: ui-sans-serif, cursive } #rounded { font-family: ui-rounded, cursive } #system { font-family: system-ui } #slanted { font: italic 700 20px -apple-system, cursive } #slanted-system { font: italic 700 20px system-ui } #other { font-family: cursive }</style>
    ${['apple', 'sans', 'rounded', 'serif', 'mono', 'system', 'other', 'slanted', 'slanted-system'].map((id) => `<span id="${id}">${word}</span><br>`).join('')}<x-app></x-app><script nonce="ok">
      document.getElementById('serif').style.fontFamily = 'ui-serif, cursive';
      const inside = document.querySelector('x-app').attachShadow({ mode: 'open' });
      inside.innerHTML = '<span>${word}</span>';
      inside.querySelector('span').style.setProperty('font', '20px ui-monospace, cursive');
      document.getElementById('mono').style.setProperty('font-family', 'ui-monospace, cursive')</script>`;
  await onPhone(html, async (page) => {
    await page.waitForFunction(() => ['ui-rounded', 'ui-serif', 'ui-monospace'].every((family) => [...document.fonts].some((face) => face.family === family)));
    await page.evaluate(() => document.fonts.ready);
    const width = (id: string) => page.evaluate((id) => (document.getElementById(id) ?? document.querySelector('x-app')!.shadowRoot!.querySelector('span')!).getBoundingClientRect().width, id);
    const [apple, sans, rounded, serif, mono, system, other, slanted, slantedSystem, inShadow] = await Promise.all(['apple', 'sans', 'rounded', 'serif', 'mono', 'system', 'other', 'slanted', 'slanted-system', 'in shadow'].map(width));
    assert.ok(Math.abs(apple - system) < 0.5 && Math.abs(sans - system) < 0.5, `San Francisco is ${system} wide, not ${apple} or ${sans}`);
    assert.ok(Math.abs(slanted / slantedSystem - 1) < 0.01, `bold italic San Francisco is ${slantedSystem} wide, not ${slanted}`);
    assert.equal(new Set([apple, rounded, serif, mono, other].map(Math.round)).size, 5, `each name has its own face, none falls back: ${[apple, rounded, serif, mono, other].join(' ')}`);
    assert.equal(inShadow, mono);
    const faces = await page.evaluate(() => [...document.fonts].map((face) => `${face.family} ${face.style}`));
    assert.equal(faces.length, new Set(faces).size, `each font is lent once, however often it is named: ${faces.join(', ')}`);
  }, { csp: STRICT });
});
