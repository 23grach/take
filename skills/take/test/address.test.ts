import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTake, type WebTarget } from '../src/take/format.ts';
import { addressWarning, isLocalUrl, safariHost, safariNotSecure, shownAddress } from '../src/take/address.ts';
import { stageHtml, layout } from '../src/compose/stage.ts';
import { loadTheme } from '../src/compose/themes.ts';

const web = (url: string, address?: string): WebTarget => ({ kind: 'web', device: 'desktop', frame: 'safari', url, viewport: [1440, 900], scale: 2, ...(address !== undefined ? { address } : {}) });

test('the address bar never shows where the app runs locally', () => {
  for (const url of ['http://localhost:3000/', 'http://127.0.0.1:4300/', 'http://app.test/', 'http://boards.local/x', 'http://192.168.1.20/', 'http://10.0.0.5:8080/'])
    assert.ok(isLocalUrl(url), url);
  assert.equal(shownAddress(web('http://127.0.0.1:4300/')), '');
  assert.match(addressWarning(web('http://127.0.0.1:4300/')) ?? '', /blank.*target\.address/);
});

test('the take\'s address wins; a public URL shows only its site, like Safari', () => {
  assert.equal(shownAddress(web('http://127.0.0.1:4300/', 'boards.app')), 'boards.app');
  assert.equal(shownAddress(web('https://staging.boards.app/', 'boards.app/projects')), 'boards.app/projects');
  assert.equal(shownAddress(web('https://boards.app/')), 'boards.app');
  assert.equal(shownAddress(web('https://www.boards.app/projects/?tab=2#top')), 'boards.app');
  assert.equal(shownAddress(web('https://docs.boards.app:8443/start')), 'docs.boards.app', 'no port');
  assert.equal(shownAddress(web('https://m.boards.app/')), 'boards.app');
  assert.equal(shownAddress(web('https://www.com/')), 'www.com');
  assert.equal(shownAddress(web('https://münchen.de/karte')), 'münchen.de', 'letters, not their xn-- code');
  assert.equal(shownAddress(web('https://ann:s3cret@staging.boards.app/projects')), 'staging.boards.app');
  assert.equal(addressWarning(web('https://boards.app/')), undefined);
  assert.equal(addressWarning(web('http://localhost:3000/', 'boards.app')), undefined);
});

test('without an address the phone says it will show the host the app runs on, as Safari does', () => {
  const phone = (url: string): WebTarget => ({ ...web(url), device: 'phone' });
  assert.match(addressWarning(phone('http://localhost:3000/')) ?? '', /will show "localhost".*target\.address/);
  assert.match(addressWarning(phone('http://127.0.0.1:4300/')) ?? '', /will show "127\.0\.0\.1"/);
  assert.match(addressWarning({ ...phone('http://localhost:3000/'), address: '' }) ?? '', /will show "localhost"/, 'the bar is never empty, so an empty address counts as none');
  assert.equal(addressWarning({ ...web('http://localhost:3000/'), address: '' }), undefined, 'a browser window can be left blank on purpose');
  assert.equal(addressWarning(phone('https://boards.app/')), undefined);
});

test('Safari on the phone shows only the host: no port, no path, no "www." or "m.", and readable letters for an encoded name it trusts', () => {
  const shown: [string, string][] = [
    ['www.example.com/iphone', 'example.com'],
    ['m.example.com', 'example.com'],
    ['www.m.example.com', 'm.example.com'],
    ['boards.app/projects', 'boards.app'],
    ['localhost', 'localhost'],
    ['127.0.0.1:4300', '127.0.0.1'],
    ['staging.example.com:8443/x', 'staging.example.com'],
    ['xn--mnchen-3ya.de', 'münchen.de'],
    ['xn--e1afmkfd.xn--p1ai', 'пример.рф'],
    ['xn--e1afmkfd.com', 'xn--e1afmkfd.com'],
  ];
  for (const [address, host] of shown) assert.equal(safariHost(address), host);
});

test('Safari calls a site Not Secure only when it is public, on plain http and shown under its own name', () => {
  assert.equal(safariNotSecure('intranet.example.com', 'http://intranet.example.com/'), true);
  assert.equal(safariNotSecure('intranet.example.com/x', 'http://www.intranet.example.com:8080/x'), true);
  assert.equal(safariNotSecure('intranet.example.com', 'https://intranet.example.com/'), false);
  assert.equal(safariNotSecure('boards.app', 'http://intranet.example.com/'), false, 'the take gave its own address');
  for (const url of ['http://localhost:3000/', 'http://127.0.0.1:4300/', 'http://192.168.1.20/', 'http://boards.local/'])
    assert.equal(safariNotSecure(new URL(url).hostname, url), false, url);
});

test('address is checked like the rest of the take', () => {
  const take = (address: unknown) => validateTake({ version: 0, title: 't', target: { kind: 'web', url: 'http://localhost:3000/', address }, steps: [{ do: 'hold', ms: 100 }] });
  const ok = take('  boards.app ');
  assert.ok(ok.ok && ok.take.target.address === 'boards.app');
  for (const bad of ['https://boards.app', 'boards app', 42]) {
    const r = take(bad);
    assert.ok(!r.ok && r.errors.some((e) => e.startsWith('target.address')), String(bad));
  }
});

test('the stage puts the address in the bar, escaped', () => {
  const { theme, dir } = loadTheme();
  const html = stageHtml(theme, 'boards.app/<x>', layout(theme, [1440, 900]), {}, dir);
  assert.match(html, /<span class="address-text">boards\.app\/&#60;x&#62;<\/span>/);
});

test('the window has close, minimize and zoom buttons in the theme\'s colours', () => {
  const { theme, dir } = loadTheme();
  const html = stageHtml(theme, '', layout(theme, [1440, 900]), {}, dir);
  assert.match(html, /<span class="dot close"><\/span><span class="dot minimize"><\/span><span class="dot zoom"><\/span>/);
  for (const b of ['close', 'minimize', 'zoom'] as const)
    assert.ok(html.includes(`.dot.${b} { background: ${theme.window!.dots[b].fill}; box-shadow: inset 0 0 0 0.5px ${theme.window!.dots[b].outline}; }`), b);
});
