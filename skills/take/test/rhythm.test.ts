import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake } from '../src/drivers/web/browser.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { frames, PACING } from '../src/drivers/web/pacing.ts';
import { fastClock, servePage, validTake, type TestSite } from './fixtures.ts';

const PAGES: Record<string, string> = {
  '/menus': `<style>nav div { position: absolute; display: none; top: 50px; width: 400px; height: 200px; background: #eee } nav button:hover + div { display: block }</style>
    <nav><button>Products</button><div>Payments</div></nav><button style="position:absolute;top:300px;left:300px">Plain</button><button style="position:absolute;top:400px;left:300px">Other</button>`,
  '/chapters': `<style>h2 { margin: 0 } section { height: 900px }</style><header style="position:sticky;top:0;height:90px;background:#fff">Bar</header>
    ${['One', 'Two', 'Three'].map((name) => `<section aria-label="${name} part"><h2>${name}</h2></section>`).join('')}`,
  '/folded': `<header style="position:absolute;top:10px;left:200px"><label for="q" style="display:inline-block;width:42px;height:42px;background:#36f" aria-hidden="true"></label></header>
    <input id="q" aria-label="Search places" style="position:absolute;left:242px;top:31px;width:1px;height:1px;opacity:0;border:0;padding:0">`,
};

let site: TestSite;
before(async () => {
  site = await servePage((req, res) => void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0">${PAGES[req.url!] ?? ''}`));
});
after(() => site.close());

async function play<T>(page: string, steps: unknown[], target: object, read?: () => T) {
  const take = validTake({ version: 0, title: page, target: { kind: 'web', url: site.url + page.slice(1), ...target }, steps });
  const opened = await openTake(take);
  try {
    const log = await perform(opened.page, take, fastClock());
    return { log, seen: read && ((await opened.page.evaluate(read)) as T) };
  } finally {
    await opened.browser.close();
  }
}

const desktop = { viewport: [800, 600] };
const hover = (name: string) => ({ do: 'hover', target: { role: 'button', name } });

test('a menu that opens stays long enough to be looked at, and nothing else slows down', async () => {
  const { log } = await play('/menus', [hover('Products'), hover('Plain'), hover('Other')], desktop);
  const restsAfter = log.steps.slice(0, 2).map((step, i) => log.steps[i + 1].start - step.end - 1);
  assert.deepEqual(restsAfter, [frames(PACING.look), frames(PACING.gap)]);
});

test('scrolling to a heading or a tall part leaves it near the top, clear of a bar that stays there', async () => {
  const placeOf = () => [...document.querySelectorAll('h2')].map((h) => Math.round(h.getBoundingClientRect().top))[1];
  for (const target of [{ role: 'heading', name: 'Two' }, { role: 'region', name: 'Two part' }]) {
    const { seen } = await play('/chapters', [{ do: 'scroll', target }], desktop, placeOf);
    assert.ok(seen! >= 90 && seen! <= 200, `${target.role}: ${seen}`);
  }
});

test('a scroll moves on every frame, in steps as fine as the picture shows', async () => {
  for (const target of [desktop, { device: 'phone' }]) {
    const { log, seen } = await play('/chapters', [{ do: 'scroll', by: [0, 500], ms: 3000 }], target, () => [scrollY, devicePixelRatio]);
    const turns = log.events.flatMap((e) => (e.type === 'scroll' ? [e] : []));
    const [scrolled, dots] = seen!;
    assert.ok(Math.abs(scrolled - 500) < 1, `${scrolled}`);
    assert.ok(turns.every((e, i) => !i || e.frame === turns[i - 1].frame + 1), 'no frame stands still in between');
    assert.ok(Math.abs(turns.at(-1)!.dy) <= 1.01 / dots, `ends in steps of ${turns.at(-1)!.dy} px`);
  }
});

test('a field folded away behind its icon is tapped on the icon, in the middle', async () => {
  const { log } = await play('/folded', [{ do: 'click', target: { role: 'textbox', name: 'Search places' } }], { device: 'phone' });
  assert.deepEqual(log.events.flatMap((e) => (e.type === 'down' ? [[e.x, e.y]] : [])), [[221, 31]]);
});
