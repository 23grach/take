import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lookedAs } from '../src/compose/looked.ts';
import { record } from '../src/drivers/web/record.ts';
import { rawPictures } from '../src/media-tools.ts';
import { servePage, validTake, type TestSite } from './fixtures.ts';

const BLUE = [0, 0, 255];
const GREEN = [0, 128, 0];
const INNER = `<!doctype html><body style="margin:0;background:#fd8"><button style="position:absolute;right:0;bottom:0;width:80px;height:40px;border:0;background:#00f;color:#00f" onclick="this.style.background = this.style.color = 'green'">Refuse</button>`;

let site: TestSite;
let tmp: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-embedded-'));
  site = await servePage((req, res) => {
    const other = `http://localhost:${new URL(site.url).port}/inner`;
    const page = `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div data-testid="card" style="position:absolute;left:40px;top:60px;width:320px;height:200px"><iframe src="${other}" style="border:0;width:100%;height:100%"></iframe></div>`;
    res.writeHead(200, { 'content-type': 'text/html' }).end(req.url === '/inner' ? INNER : page);
  });
});
after(async () => {
  await site.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const LOOKS = {
  desktop: { viewport: [640, 480] },
  'plain phone': { device: 'phone' },
  component: { viewport: [640, 480], focus: { on: { css: '[data-testid=card]' } } },
};

for (const [name, target] of Object.entries(LOOKS))
  test(`a page embedded from another site is filmed as large as its place, and a click in it lands: ${name}`, async () => {
    const out = path.join(tmp, name.replace(' ', '-'));
    const take = lookedAs(validTake({ version: 0, title: name, target: { kind: 'web', url: site.url, ...target }, loop: 'none', steps: [{ do: 'hold', ms: 100 }, { do: 'click', target: { role: 'button', name: 'Refuse' } }, { do: 'hold', ms: 100 }] }), 'plain');
    const { capture, events } = await record(take, { out });
    const view = capture.shows ?? { x: 0, y: 0, width: events.viewport[0], height: events.viewport[1] };
    const place = events.focus ? { x: events.focus.x + events.focus.width / 2 - 160, y: events.focus.y + events.focus.height / 2 - 100 } : { x: 40, y: 60 };
    const density = capture.size[0] / (events.focus ?? view).width;
    const cornerOf = (frame: string) => {
      const [x, y] = [place.x + 320 - 6 - view.x, place.y + 200 - 6 - view.y].map((at) => Math.round(at * density));
      return [...rawPictures(path.join(out, frame), `crop=1:1:${x}:${y}:exact=1,format=rgb24`)];
    };
    const near = (seen: number[], wanted: number[]) => assert.ok(seen.every((v, i) => Math.abs(v - wanted[i]) < 12), `the corner is ${seen}, not ${wanted}`);
    near(cornerOf(capture.frames[0]), BLUE);
    near(cornerOf(capture.frames.at(-1)!), GREEN);
  });
