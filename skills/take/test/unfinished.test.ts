import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { probe } from '../src/probe/probe.ts';
import { servePage, validTake, type TestSite } from './fixtures.ts';

const CARDS = `'<h1>Invoices</h1>' + '<div style="margin:12px;height:60px;background:repeating-linear-gradient(90deg,#123 0 20px,#fff 20px 40px)">Paid</div>'.repeat(6)`;
const PAGES: Record<string, string> = {
  '/loading': `<main id="m"><p>Loading…</p></main><script>setTimeout(() => (m.innerHTML = ${CARDS}), 4000)</script>`,
  '/forever': '<main><p>Loading dashboard...</p></main><nav><a href="#">Loading</a></nav>',
  '/missing': '<main style="font-size:24px"><p>Board not found</p></main>',
  '/quiet': `<main id="m"></main><script>
    const fill = () => (m.innerHTML = ${CARDS});
    let moves = 0;
    addEventListener('mousemove', () => ++moves === 2 && fill());
    setTimeout(fill, 3000);
  </script>`,
  '/ends': '<h1>Report</h1><button onclick="p.textContent = \'Loading results…\'">Run</button><p id="p"></p>',
};

let site: TestSite;
let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-unfinished-'));
  site = await servePage((req, res) => void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><body style="margin:0">${PAGES[req.url!] ?? ''}`));
});
after(async () => {
  await site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const rehearse = async (page: string, steps: unknown[] = [{ do: 'hold', ms: 500 }], extra = {}) => {
  const out = path.join(tmp, page);
  const result = await probe(validTake({ version: 0, title: page, target: { kind: 'web', url: site.url + page.slice(1), viewport: [800, 600] }, ...extra, steps }), out);
  assert.equal(result.error, undefined);
  return { notes: (result.notes ?? []).join('\n'), first: fs.readFileSync(path.join(out, 'step-00.outline.yml'), 'utf8') };
};

test('a page that says it is loading is waited for, and one that never stops saying so is pointed out', async () => {
  const [loaded, forever] = await Promise.all([rehearse('/loading'), rehearse('/forever')]);
  assert.match(loaded.first, /heading "Invoices"/);
  assert.equal(loaded.notes, '');
  assert.match(forever.notes, /^the first picture says "Loading dashboard\.\.\.": name something only the finished page shows in "ready"/);
});

test('a page that says it has nothing to show is pointed out in the rehearsal', async () => {
  assert.match((await rehearse('/missing')).notes, /^the first picture says "Board not found": check the address/);
});

test('a page that ends on a loading message is pointed out, with what to do', async () => {
  const { notes } = await rehearse('/ends', [{ do: 'click', target: { role: 'button', name: 'Run' } }, { do: 'hold', ms: 300 }]);
  assert.match(notes, /^the last picture says "Loading results…": give the step before it a "waitFor"/);
});

test('a page that fills in during the opening hold gets a "ready" that works', async () => {
  const { notes } = await rehearse('/quiet', [{ do: 'hold', ms: 500 }, { do: 'hold', ms: 100 }]);
  const ready = /"ready": (\{.*\}) to the take/.exec(notes)?.[1];
  assert.ok(ready, notes || 'no note');
  const waited = await rehearse('/quiet', undefined, { ready: JSON.parse(ready) });
  assert.match(waited.first, /heading "Invoices"/);
  assert.equal(waited.notes, '');
});
