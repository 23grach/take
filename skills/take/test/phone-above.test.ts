import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filmedFor } from '../src/check/inspect.ts';
import { checkPhone } from '../src/check/phone.ts';
import { compose } from '../src/compose/compose.ts';
import { record } from '../src/drivers/web/record.ts';
import { rawPictures } from '../src/media-tools.ts';
import { servePage, validTake, type TestSite } from './fixtures.ts';

const PAGE = `<!doctype html><meta name="viewport" content="width=device-width"><style>
  body { margin: 0; height: 3000px } #row { display: flex; overflow: hidden; margin-top: 200px } #row div { flex: none; width: 100%; height: 400px }
  button { position: absolute; top: 800px; left: 100px; width: 200px; height: 60px }
</style><div id="row"><div style="background: rgb(31 111 235)"></div><div style="background: rgb(32 192 112)"></div></div><button onclick="row.scrollTo(999, 0)">Next picture</button><p id="seen"></p><script>
  const seen = [];
  for (const type of ['resize', 'scroll', 'touchcancel']) addEventListener(type, () => seen.push(type + ' ' + scrollY + ' ' + innerHeight));
  new ResizeObserver(() => seen.push('observed')).observe(document.documentElement);
  document.querySelector('button').addEventListener('click', () => {
    seen.length = 0;
    setTimeout(() => (document.getElementById('seen').textContent = 'seen:' + seen.join()), 400);
  });
</script>`;

let site: TestSite;
let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-above-'));
  site = await servePage(PAGE);
});
after(async () => {
  await site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the page behind the clock is filmed as it is, without the page noticing, and the check sees rows that are older than the page', async () => {
  const capture = path.join(tmp, 'capture');
  const take = validTake({ version: 0, title: 'Above', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url: site.url, scale: 1 }, steps: [{ do: 'scroll', by: [0, 350] }, { do: 'click', target: { role: 'button', name: 'Next picture' }, waitFor: { visible: { text: 'seen:', exact: true } } }] });
  const { events } = await record(take, { out: capture });
  const behind = (frame: number) => [...rawPictures(path.join(capture, events.above!.findLast(([at]) => at <= frame)![1]!), 'crop=1:1:200:30:exact=1,format=rgb24')];
  const near = (seen: number[], wanted: number[]) => assert.ok(seen.every((v, i) => Math.abs(v - wanted[i]) < 6), `${seen}`);
  near(behind(events.steps[0].end), [31, 111, 235]);
  near(behind(events.frames - 1), [32, 192, 112]);

  const strips = async () => {
    const video = path.join(tmp, 'above.mp4');
    const { size: [width, height], frames } = await compose({ capture, out: video });
    return checkPhone({ video, ...filmedFor(capture, { width, height, frames })! }).find(({ name }) => name === 'strips')!;
  };
  assert.equal((await strips()).status, 'pass');
  const { above: _, ...rebuilt } = events;
  fs.writeFileSync(path.join(capture, 'events.json'), JSON.stringify(rebuilt));
  assert.match((await strips()).detail, /^the page behind the clock is from before the page under it changed, at /);
});
