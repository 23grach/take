import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Browser, Page } from 'playwright-core';
import { openTake } from '../src/drivers/web/browser.ts';
import { realtimeClock } from '../src/drivers/web/clock.ts';
import { perform } from '../src/drivers/web/driver.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { loggingPage, servePage, validTake, withShortFind } from './fixtures.ts';

interface Filmed {
  log: EventLog;
  text: string;
  page: Page;
}

async function film<T>(html: string, steps: unknown[], look: (filmed: Filmed) => Promise<T> | T, { target = { viewport: [800, 600], scale: 1 }, during }: { target?: object; during?: (page: Page, frame: number) => Promise<void> } = {}): Promise<T> {
  const site = await servePage(html);
  let browser: Browser | undefined;
  try {
    const take = validTake({ version: 0, title: 't', target: { kind: 'web', url: site.url, ...target }, steps });
    const { page } = ({ browser } = await openTake(take));
    const clock = realtimeClock(60);
    const tick = clock.tick.bind(clock);
    clock.tick = async () => {
      await during?.(page, clock.frame);
      await tick();
    };
    const log = await perform(page, take, clock);
    return await look({ log, page, text: (await page.locator('#log').textContent()) ?? '' });
  } finally {
    await browser?.close();
    await site.close();
  }
}

const failure = (html: string, steps: unknown[]) =>
  withShortFind(() => film(html, steps, () => 'nothing went wrong').catch((e: Error) => e.message));

const rows = (n: number, name: string) => Array.from({ length: n }, (_, i) => `<button onclick="log('${name} ${i + 1}')">${name} ${i + 1}</button>`).join('');

const PANELS = loggingPage(`<style>body { height: 100vh; overflow: hidden; display: flex; } .list { width: 240px; height: 300px; overflow: auto; } .list button { display: block; width: 200px; }
  .row { display: flex; width: 420px; height: 70px; overflow-x: auto; scroll-snap-type: x mandatory; } .row button { flex: 0 0 200px; scroll-snap-align: start; }</style>
  <div class="list">${rows(30, 'Person')}</div><div class="row">${rows(12, 'Slide')}</div>`);

test('clicks what is inside a web component, and says what covers it there', async () => {
  const html = (over = '') => loggingPage('<x-card></x-card>', `const root = document.querySelector('x-card').attachShadow({ mode: 'open' });
    root.innerHTML = '<style>b { position: absolute; inset: 0; }</style><div style="position: relative; width: 200px"><button><slot>Add to cart</slot></button>${over}</div>';
    root.querySelector('button').onclick = () => log('added');`);
  const click = [{ do: 'click', target: { role: 'button', name: 'Add to cart' } }];
  assert.equal(await film(html(), click, (f) => f.text), 'added;');
  assert.equal(await failure(html('<b>Sold out</b>'), click), 'step 1: button "Add to cart" is covered by b "Sold out"');
});

test('scrolls the list that holds the target, down or sideways, with the pointer over it, and lands on its snap point', async () => {
  await film(PANELS, [{ do: 'click', target: { text: 'Person 22' } }, { do: 'scroll', target: { text: 'Slide 9' } }, { do: 'click', target: { text: 'Slide 9' } }], async ({ log, page, text }) => {
    assert.equal(text, 'Person 22;Slide 9;');
    const [list, row] = [await page.locator('.list').boundingBox(), await page.locator('.row').boundingBox()];
    const over = (box: typeof list, [x, y]: [number, number]) => x > box!.x && x < box!.x + box!.width && y > box!.y && y < box!.y + box!.height;
    const [down, sideways] = [log.events.filter((e) => e.type === 'scroll' && e.dy), log.events.filter((e) => e.type === 'scroll' && e.dx)];
    assert.ok(down.length > 5 && down.every((e) => over(list, log.pointer[e.frame])));
    assert.ok(sideways.length > 5 && sideways.every((e) => over(row, log.pointer[e.frame])));
    assert.equal((await page.locator('.row').evaluate((el) => el.scrollLeft)) % 200, 0);
  });
});

test('the cursor travels into a submenu that is open only while the pointer is on it', async () => {
  const html = loggingPage(`<style>ul { list-style: none; margin: 0; padding: 0; width: 180px; background: #eee; } li { position: relative; height: 40px; } li ul { display: none; position: absolute; left: 182px; top: 0; } li:hover > ul { display: block; }</style>
    <ul><li><span>Teams</span><ul>${rows(8, 'Team').replaceAll('<button', '<li><button').replaceAll('</button>', '</button></li>')}</ul></li>${'<li>Plans</li>'.repeat(6)}</ul>`);
  const pick = (name: string) => [{ do: 'hover', target: { text: 'Teams', exact: true } }, { do: 'click', target: { role: 'button', name, exact: true } }];
  assert.equal(await film(html, pick('Team 3'), (f) => f.text), 'Team 3;');
  assert.equal(await film(html, pick('Team 8'), (f) => f.text), 'Team 8;');
});

test('a scroll stops with an error when nothing can bring the target on screen', async () => {
  const html = loggingPage('<div style="width: 300px; height: 100px; overflow: hidden"><p style="margin-top: 400px">Far below</p></div>');
  assert.equal(await failure(html, [{ do: 'scroll', target: { text: 'Far below' } }]), "step 1: text \"Far below\" can't be scrolled into view: nothing that holds it scrolls that far");
});

test('a sticky header or a bottom bar over the target is scrolled out of its way, a passing message is not', async () => {
  const page = (extra: string) => loggingPage(`<style>header { position: sticky; top: 0; height: 90px; background: #ddd; } nav { position: fixed; bottom: 0; left: 0; right: 0; height: 80px; background: #ddd; }
    main { position: relative; height: 2400px; } main button { position: absolute; left: 40px; }</style><header>Shop</header><main>
    <button style="top: 700px" onclick="log('one')">Under the header</button><button style="top: 1240px" onclick="log('two')">Under the bar</button></main>${extra}`);
  const steps = [{ do: 'scroll', by: [0, 760] }, { do: 'click', target: { text: 'Under the header' } }, { do: 'click', target: { text: 'Under the bar' } }];
  assert.equal(await film(page('<nav>Cart</nav>'), steps, (f) => f.text), 'one;two;');
  const toast = loggingPage(`<style>#toast { height: 60px; } main { height: 1500px; padding: 10px; }</style><main><button onclick="log('at ' + scrollY)">Go</button></main><div id="toast">Saved</div>`, `
    let y = 0; const slide = () => { toast.style.top = (y -= 2) + 'px'; if (y > -80) requestAnimationFrame(slide); }; setTimeout(slide, 900);`);
  assert.equal(await film(toast, [{ do: 'click', target: { text: 'Go' } }], (f) => f.text), 'at 0;');
});

test('a wheel keeps turning the list it began on, moves a page that snaps, and goes where something scrolls', async () => {
  const latch = loggingPage(`<div style="height: 500px"></div><div id="list" style="height: 300px; overflow: auto">${'<p>Entry</p>'.repeat(60)}</div><div style="height: 2000px"></div>`);
  assert.deepEqual(await film(latch, [{ do: 'scroll', by: [0, 1200] }], ({ page }) => page.evaluate(() => [scrollY, document.getElementById('list')!.scrollTop])), [1200, 0]);
  const snap = loggingPage('<style>html { scroll-snap-type: y mandatory; } section { height: 600px; scroll-snap-align: start; }</style><section>1</section><section>2</section><section>3</section>');
  assert.equal(await film(snap, [{ do: 'scroll', by: [0, 500] }], ({ page }) => page.evaluate(() => scrollY)), 600);
  await film(PANELS, [{ do: 'scroll', by: [0, 200] }], async ({ page, log }) => {
    assert.equal(await page.locator('.list').evaluate((el) => el.scrollTop), 200);
    assert.equal(log.steps[0].note, undefined);
  });
});

test('a phone swipes a row of chips, stops at the end of a page, and lands a carousel on a slide', async () => {
  const html = loggingPage(`<style>.chips { display: flex; overflow-x: auto; } .chips button { flex: none; width: 120px; } .car { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; } .car div { flex: 0 0 100%; height: 120px; scroll-snap-align: start; }</style>
    <meta name="viewport" content="width=device-width"><div class="car"><div>One</div><div>Two</div><div>Three</div></div><div class="chips">${rows(12, 'Chip')}</div><div style="height: 1400px"></div>`);
  const steps = [{ do: 'click', target: { text: 'Chip 11' } }, { do: 'click', target: { text: 'One' } }, { do: 'scroll', by: [250, 0] }, { do: 'scroll', by: [0, 9000] }];
  await film(html, steps, async ({ log, page, text }) => {
    assert.equal(text, 'Chip 11;');
    assert.equal(await page.locator('.car').evaluate((el) => el.scrollLeft / el.clientWidth), 1);
    const [touches, last] = [log.events.filter((e) => e.type === 'down'), log.steps[3]];
    assert.ok(await page.evaluate(() => scrollY + innerHeight >= document.documentElement.scrollHeight - 1));
    assert.ok(touches.filter((e) => e.frame >= last.start).length <= 5, 'no swipes after the end');
  }, { target: { device: 'phone', address: 'shop.app' } });
});

test('a target that never stops moving away ends in an error', async () => {
  const html = loggingPage('<button id="b" style="position: fixed; width: 60px; white-space: nowrap">Run</button>', 'onpointermove = (e) => { if (Math.abs(e.clientX - b.offsetLeft - 30) < 60) b.style.left = (b.offsetLeft < 300 ? 600 : 40) + "px"; };');
  assert.equal(await failure(html, [{ do: 'click', target: { text: 'Run' } }]), 'step 1: text "Run" keeps moving away from the pointer');
});

test('words inside a button, and a card whose link covers it, are clicked through what takes the click', async () => {
  const html = loggingPage(`<button onclick="log('button')"><span style="pointer-events: none">Continue</span></button>
    <div style="position: relative; width: 300px; padding: 20px"><p>Annual plan</p><a href="#open" onclick="log('card')" style="display: inline-block">Read more<span style="position: absolute; inset: 0"></span></a></div>`);
  assert.equal(await film(html, [{ do: 'click', target: { text: 'Continue' } }, { do: 'click', target: { text: 'Annual plan' } }], (f) => f.text), 'button;card;');
});

test('a name that matches one element in full wins over longer names, and a selector the browser cannot read is explained', async () => {
  const html = loggingPage(`<button onclick="log('save')">Save</button><button onclick="log('draft')">Save as draft</button>`);
  assert.equal(await film(html, [{ do: 'click', target: { role: 'button', name: 'Save' } }], (f) => f.text), 'save;');
  assert.equal(await failure(html, [{ do: 'click', target: { css: 'button[' } }]), 'step 1: the browser can\'t read the "css" "button[": check its brackets and quotes');
  assert.equal(await failure(html, [{ do: 'click', target: { css: '#1st' } }]), 'step 1: the browser can\'t read the "css" "#1st": check its brackets and quotes');
});

const BOARD = loggingPage(`<style>.card { width: 180px; padding: 12px; background: #fff; border: 1px solid #ccc; } .col { width: 220px; height: 200px; background: #eee; margin-bottom: 700px; }
  #sort { list-style: none; padding: 0; position: absolute; left: 400px; top: 0; } #sort li { height: 40px; }</style>
  <div class="col"><div class="card" id="card" draggable="true">Write copy</div></div><div class="col" aria-label="Archive"></div>
  <ul id="sort"><li>Alpha</li><li>Bravo</li><li>Charlie</li><li>Delta</li></ul><label style="position: absolute; left: 400px; top: 240px">Volume <input type="range" min="0" max="100" value="80"></label>`, `
  card.ondragstart = (e) => { e.dataTransfer.setData('text/plain', 'card'); setTimeout(() => (card.style.opacity = 0.3)); };
  const archive = document.querySelector('[aria-label=Archive]');
  archive.ondragover = (e) => e.preventDefault();
  archive.ondrop = (e) => { archive.append(card); log('archived'); };
  let held, y;
  sort.onpointerdown = (e) => { held = e.target; y = e.clientY; held.setPointerCapture(e.pointerId); };
  sort.onpointermove = (e) => { if (!held) return; if (e.clientY - y > 20 && held.nextElementSibling) { held.nextElementSibling.after(held); y += 40; } };
  sort.onpointerup = () => { held = undefined; log([...sort.children].map((li) => li.textContent[0]).join('')); };
  const volume = document.querySelector('input');
  volume.onpointerdown = (e) => log('grip ' + Math.round((e.clientX - volume.getBoundingClientRect().x) / volume.offsetWidth * 10));`);

test('a card is dragged to a column below the fold, and is drawn under the pointer on the way', async () => {
  let drawn = 0;
  const cards = (page: Page) => page.evaluate(() => [...document.documentElement.children].filter((el) => el.matches(':popover-open')).length);
  await film(BOARD, [{ do: 'drag', from: { text: 'Write copy' }, to: { label: 'Archive' } }, { do: 'hold', ms: 100 }], async ({ page, text }) => {
    assert.equal(text, 'archived;');
    assert.equal(await cards(page), 0);
  }, { during: async (page, frame) => void (frame % 6 === 0 && (drawn += await cards(page))) });
  assert.ok(drawn > 5, `the card was drawn in ${drawn} of the frames looked at`);
});

test('a dragged row ends where its goal was when it was gripped, a slider is gripped at its value, and "ms" slows a drag', async () => {
  const steps = [{ do: 'drag', from: { text: 'Alpha' }, to: { text: 'Charlie' }, ms: 3000 }, { do: 'drag', from: { label: 'Volume' }, to: [420, 250] }];
  await film(BOARD, steps, ({ text, log }) => {
    assert.equal(text, 'BCAD;grip 8;');
    const [down, up] = log.events;
    assert.ok(up.frame - down.frame > 90, `held for ${up.frame - down.frame} frames`);
    assert.doesNotMatch(log.steps[0].note ?? '', /"ms"|can't be/);
  });
});

test('words are selected as they read: across line breaks, in capitals, in a web component, and once they appear', async () => {
  const html = loggingPage(`<p>We kept
      going   today.</p><p style="text-transform: uppercase">Free for teams</p><x-note></x-note><p id="late"></p>`, `
    document.querySelector('x-note').attachShadow({ mode: 'open' }).innerHTML = '<p>Ships this week</p>';
    setTimeout(() => (late.textContent = 'Here at last'), 800);`);
  for (const text of ['kept going today', 'FREE FOR TEAMS', 'this week', 'Here at last'])
    assert.equal(await film(html, [{ do: 'select', text }], () => 'selected'), 'selected');
  assert.match(await failure('<iframe srcdoc="<p>Refunds take five days</p>"></iframe>', [{ do: 'select', text: 'five days' }]), /inside a page embedded in this one.*a "drag" step/);
});

test('typing goes after the text already in a field, and replaces text the app selected', async () => {
  const html = loggingPage(`<label>Bio <textarea rows="5" cols="30">One\nTwo is longer\nThree</textarea></label><label>Mail <input type="email" value="anna@x.co"></label>
    <label>Name <input value="Old" onfocus="setTimeout(() => this.select())"></label><div contenteditable role="textbox" aria-label="Notes"><p>First</p><p>Second</p></div>`);
  const steps = [['Bio', '!'], ['Mail', 'm'], ['Name', 'New'], ['Notes', '!']].map(([label, text]) => ({ do: 'type', target: { label }, text }));
  await film(html, steps, async ({ page }) => {
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('textarea, input')].map((f) => (f as HTMLInputElement).value)), ['One\nTwo is longer\nThree!', 'anna@x.com', 'New']);
    assert.equal(await page.getByLabel('Notes').innerText(), 'First\n\nSecond!');
  });
});
