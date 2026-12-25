import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { openTake } from '../src/drivers/web/browser.ts';
import { freezePage, runClock } from '../src/drivers/web/capture.ts';
import { record } from '../src/drivers/web/record.ts';
import { servePage, validTake } from './fixtures.ts';

let tmp: string;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-page-clock-'));
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const film = (url: string, steps: unknown[] = [{ do: 'hold', ms: 100 }]) => validTake({ version: 0, title: 'Clock', target: { kind: 'web', url, viewport: [480, 320], scale: 1 }, loop: 'none', steps });

async function onFrozenPage<T>(script: string, check: (page: Page, pass: (ms: number) => Promise<unknown>) => Promise<T>): Promise<T> {
  const site = await servePage(`<!doctype html><h1>Page</h1><script>${script}</script>`);
  const { browser, page } = await openTake(film(site.url), { prepare: (p) => freezePage(p) });
  try {
    return await check(page, async (ms) => {
      for (let passed = 0; passed < ms; passed += 16) await runClock(page, 16);
    });
  } finally {
    await browser.close();
    await site.close();
  }
}

test('a link away from a page that waits in a loop as it closes, as analytics scripts do, opens the next page', async () => {
  const pages: Record<string, string> = {
    '/': '<h1>First</h1><a href="/next">Next</a><script>addEventListener("beforeunload", () => { const until = Date.now() + 500; while (new Date().getTime() < until); });</script>',
    '/next': '<h1>Second</h1>',
  };
  const site = await servePage((req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html>${pages[req.url!] ?? ''}`));
  try {
    const { events } = await record(film(site.url, [{ do: 'click', target: { role: 'link', name: 'Next' }, waitFor: { text: 'Second' } }]), { out: path.join(tmp, 'leaves') });
    assert.equal(events.urls!.at(-1)![1], `${site.url}next`);
  } finally {
    await site.close();
  }
});

test('a loop that waits for time to pass gets its time, the page clock never runs back, and it is level again a moment later', async () => {
  const script = 'const from = performance.now(); while (performance.now() - from < 50); window.waited = performance.now() - from;';
  await onFrozenPage(script, async (page, pass) => {
    const now = () => page.evaluate(() => performance.now());
    assert.ok((await page.evaluate(() => (window as unknown as { waited: number }).waited)) >= 50);
    const seen = [await now()];
    for (let i = 0; i < 12; i++) {
      await pass(16);
      seen.push(await now());
    }
    assert.deepEqual(seen, seen.toSorted((a, b) => a - b));
    assert.ok(seen.at(-1)! - seen[0] < 12 * 16 - 30, `the clock kept the ${seen.at(-1)! - seen[0]} ms it had lent`);
  });
});

test('a repeating timer with no delay runs without holding the page up', async () => {
  const runs = await onFrozenPage('window.runs = 0; setInterval(() => runs++);', async (page, pass) => {
    const count = () => page.evaluate(() => (window as unknown as { runs: number }).runs);
    const before = await count();
    await pass(160);
    return (await count()) - before;
  });
  assert.equal(runs, 40);
});

test("a page's own time measurements work as in a browser, in page time", async () => {
  const script = `
    performance.mark('from');
    setTimeout(() => {
      performance.mark('to');
      performance.measure('named', 'from', 'to');
      performance.measure('open', 'from');
      performance.measure('spanned', { start: 10, duration: 20 });
      window.measured = ['named', 'open', 'spanned'].map((name) => performance.getEntriesByName(name)[0].duration);
      performance.clearMarks('from');
      window.marks = performance.getEntriesByType('mark').map(({ name }) => name);
      window.opened = [performance.getEntriesByType('navigation')[0].type, Date.now() - performance.timing.navigationStart];
    }, 200);`;
  await onFrozenPage(script, async (page, pass) => {
    await pass(320);
    const { measured, marks, opened } = await page.evaluate(() => {
      const { measured, marks, opened } = window as unknown as { measured: number[]; marks: string[]; opened: [string, number] };
      return { measured, marks, opened };
    });
    assert.deepEqual(measured, [200, 200, 20]);
    assert.deepEqual(marks, ['to']);
    assert.equal(opened[0], 'navigate');
    assert.ok(opened[1] >= 200 && opened[1] < 1500, `the page thinks it opened ${opened[1]} ms ago`);
  });
});
