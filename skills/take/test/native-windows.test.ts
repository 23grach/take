import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openTake } from '../src/drivers/web/browser.ts';
import { realtimeClock } from '../src/drivers/web/clock.ts';
import { perform } from '../src/drivers/web/driver.ts';
import { pageNotes } from '../src/drivers/web/page-watch.ts';
import { TakeError } from '../src/drivers/web/take-error.ts';
import type { Take } from '../src/take/format.ts';
import { loggingPage as page, servePage, validTake, type TestSite } from './fixtures.ts';

const PAGES: Record<string, string> = {
  '/native': page(`<meta name="viewport" content="width=device-width"><style>select, input, button, a { display: block; max-width: 240px; margin: 20px 40px; font: 20px system-ui; }</style>
    <label for="size">Size</label><select id="size"><option>Small<option>Large</select><input type="date" aria-label="Day"><input type="file" aria-label="Photo">
    <button onclick="log(confirm('Delete Moodboard?'))">Delete</button><button onclick="document.querySelector('[type=date]').showPicker()">Pick a day</button>
    <button onclick="window.open('/links/next', 'help', 'width=400,height=300')">Help</button><select aria-label="Own menu" onmousedown="event.preventDefault(); log('own menu')"><option>One</select>
    <button onclick="setTimeout(() => alert('Saved'), 500)">Save</button><button onclick="print()">Print</button>
    <select multiple aria-label="Colours" style="height: 60px"><option>Red<option>Blue</select>
    <button title="Copy link" onclick="log('copied')">Copy</button><button onclick="navigator.geolocation.getCurrentPosition(() => log('here'), () => log('refused'))">Near me</button><a href="/file" download="report.txt">Export</a>
    <form onsubmit="return false"><input required aria-label="Email" oninput="this.checkValidity()"><button>Send</button></form>
    <input aria-label="City" list="cities"><datalist id="cities"><option>Lisbon<option>Oslo</datalist>`),
  '/greets': page('<p>Hi</p>', `alert('Welcome');`),
  '/file': 'Report',
  '/links/next': page('<h1>Next page</h1>'),
};

let server: TestSite;
let base: string;
before(async () => {
  server = await servePage((req, res) => {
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
    assert.match((await onNative([target('combobox', 'Size')]))!, /^step 1: combobox "Size" opened the (browser|phone)'s own list of choices\. It isn't part of the page, so the video can't show it\. (Choose from the keyboard instead, which opens no list: click its label|Leave this step out)/);
    assert.match((await onNative([{ do: 'hold', ms: 100 }, { do: 'click', target: { label: 'Day' } }]))!, /^step 2: field labelled "Day" opened the (browser's own calendar|phone's own date picker)/);
    assert.match((await onNative([target('button', 'Pick a day')]))!, /^step 1: button "Pick a day" opened the (browser's own calendar|phone's own date picker)/);
    assert.match((await onNative([{ do: 'click', target: { label: 'Photo' } }]))!, /^step 1: field labelled "Photo" opened the (system|phone)'s own window for choosing a file/);
    assert.match((await onNative([target('button', 'Delete')]))!, /^step 1: button "Delete" opened the browser's own confirm window \("Delete Moodboard\?"\)\. .* Take answered Cancel, so nothing happened\. Give the step that opens it "confirm": "ok"/);
    assert.match((await onNative([target('button', 'Help')]))!, /^step 1: button "Help" opened a new window \(http.*\/links\/next\)\. Take films one page\. .*start the take on the address it opens/);
    assert.match((await onNative([target('button', 'Save'), { do: 'hold', ms: 1500 }]))!, /^step \d: .* opened the browser's own alert window \("Saved"\)/);
    assert.match((await onNative([target('button', 'Print')]))!, /^step 1: button "Print" opened the (browser|phone)'s own print window/);
    assert.match(await onNative([target('listbox', 'Colours')]), device === 'phone' ? /^step 1: listbox "Colours" opened the phone's own list of choices/ : /^(the cursor covers the words)?$/);
    assert.match(await onNative([{ do: 'click', target: { label: 'City' } }]), /^the field has a list of suggestions that the browser draws itself, so the video does not show it/);
    assert.match(await onNative([target('button', 'Near me'), { do: 'hold', ms: 300 }]), /^refused;the page asked to use the location/);
    assert.match(await onNative([target('link', 'Export'), { do: 'hold', ms: 300 }]), /^a file was downloaded/);
    assert.match(await onNative([target('button', 'Send')]), /^the browser's own message about a field that isn't filled in right/);
    assert.doesNotMatch(await onNative([{ do: 'type', target: { label: 'Email' }, text: 'a' }, { do: 'press', key: 'Backspace' }]), /own message/, 'a quiet check shows no message');
    if (device === 'desktop') assert.match(await onNative([{ do: 'hover', target: { role: 'button', name: 'Copy' } }]), /^the browser's own tooltip here \("Copy link"\)/);
    assert.equal(await onNative([target('combobox', 'Own menu')]), 'own menu;', 'a list the app draws itself is filmed');
  });
}

test('a list can be chosen from with the keyboard, and a window the page opens while loading is only noted', async () => {
  const steps = [{ do: 'click', target: { text: 'Size', exact: true } }, { do: 'type', text: 'Large' }, { do: 'hold', ms: 100 }];
  const { browser, page } = await openTake(take('/native', steps));
  try {
    await page.evaluate(() => {
      const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
      for (const type of ['focusin', 'focusout', 'keydown', 'keypress', 'input', 'change']) addEventListener(type, (e) => seen.push(`${type} ${(e as KeyboardEvent).key ?? ''} on ${(e.target as Element).id || (e.target as Element).localName}`));
    });
    const { steps: done } = await perform(page, take('/native', steps), realtimeClock());
    assert.doesNotMatch(done[1].note ?? '', /focus/);
    assert.equal(await page.getByRole('combobox', { name: 'Size' }).inputValue(), 'Large', await page.evaluate(() => (window as unknown as { seen: string[] }).seen.join(', ')));
    await page.goto(`${base}/greets`);
    await perform(page, take('/greets', [{ do: 'hold', ms: 100 }]), realtimeClock());
    assert.match(pageNotes(page).join(), /the page opened the browser's own alert window \("Welcome"\) before filming started/);
  } finally {
    await browser.close();
  }
});
