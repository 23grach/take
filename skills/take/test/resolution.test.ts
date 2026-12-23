import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compose } from '../src/compose/compose.ts';
import { lookedAs, pageProblem } from '../src/compose/looked.ts';
import { stageOf } from '../src/compose/stage-layout.ts';
import { loadTheme } from '../src/compose/themes.ts';
import { record } from '../src/drivers/web/record.ts';
import { mediaTool } from '../src/media-tools.ts';
import { validateTake } from '../src/take/format.ts';
import { servePage, validTake } from './fixtures.ts';

type Size = [number, number];

const draft = (resolution: Size | undefined, target: object = {}, theme = 'default', steps: unknown[] = [{ do: 'hold', ms: 100 }]) =>
  lookedAs(validTake({ version: 0, title: 't', theme, ...(resolution ? { resolution } : {}), target: { kind: 'web', url: 'http://localhost:3000/', ...target }, steps, loop: 'none', sound: false }));

const stage = (take: ReturnType<typeof draft>) => {
  const { theme } = loadTheme(take.theme, take.resolution);
  return stageOf({ ...take.target, focus: undefined, resolution: take.resolution }, theme, take.theme);
};

test('the resolution is two even numbers an MP4 can have', () => {
  const errors = (resolution: unknown) => {
    const r = validateTake({ version: 0, title: 't', resolution, target: { kind: 'web', url: 'http://localhost:3000/' }, steps: [{ do: 'hold', ms: 100 }] });
    return r.ok ? [] : r.errors;
  };
  for (const right of [[1920, 1080], [1080, 1920], [3840, 2160], [1080, 1080]]) assert.deepEqual(errors(right), []);
  for (const wrong of [[1921, 1080], [100, 100], [7680, 4320], [1920], '1080p', null]) assert.match(errors(wrong).join(), /^resolution: must be the video's \[width, height\] in even pixels/);
});

test('every kind of video fits every shape: the window and the phone stay whole, inside the picture, and in the middle', () => {
  for (const resolution of [[3840, 2160], [1366, 768], [1080, 1920], [1080, 1080], [1206, 2622]] as Size[])
    for (const [target, theme] of [[{}, 'default'], [{}, 'plain'], [{ device: 'phone' }, 'default'], [{ device: 'phone' }, 'plain']] as [object, string][]) {
      const take = draft(resolution, target, theme);
      const { box, size, output } = stage(take);
      const what = `${JSON.stringify(target)} ${theme} at ${resolution.join('×')}`;
      assert.equal(pageProblem(take), undefined, what);
      assert.deepEqual(output, resolution, what);
      for (const [from, length, whole] of [[box.left, box.width, size[0]], [box.top, box.height, size[1]]]) {
        assert.ok(from > -1 && from + length < whole + 1, `${what}: ${from} + ${length} in ${whole}`);
        assert.ok(Math.abs(from - (whole - length) / 2) <= 5, `${what} is in the middle`);
      }
    }
});

test('a page with no window fills the video, and points are checked against that page', () => {
  assert.deepEqual(draft(undefined, {}, 'plain').target.viewport, [1920, 1080]);
  assert.deepEqual(draft([1080, 1920], { viewport: [540, 960] }, 'plain').target.viewport, [540, 960]);
  const click = (point: Size) => pageProblem(draft([1080, 1920], {}, 'plain', [{ do: 'click', target: point }]));
  assert.equal(click([500, 1300]), undefined);
  assert.equal(click([1400, 500]), 'steps[0].target: point [1400, 500] is outside the 768×1365 page');
});

test('a tall or square video films a narrower page, so its text can be read, unless the take names the page', () => {
  const page = (...args: Parameters<typeof draft>) => draft(...args).target.viewport;
  assert.deepEqual([page(undefined), page([3840, 2160]), page([1600, 1200])], [[1440, 900], [1440, 900], [1440, 900]]);
  assert.deepEqual([page([1080, 1920]), page([1080, 1350]), page([1080, 1080])], [[768, 1024], [768, 1024], [1024, 900]]);
  assert.deepEqual([page([1080, 1920], {}, 'plain'), page([1080, 1080], {}, 'plain')], [[768, 1365], [1024, 1024]]);
  assert.deepEqual(page([1080, 1920], { viewport: [1440, 900] }), [1440, 900]);
});

test('a phone with no frame takes the shape of the video, within the shapes phones have', () => {
  const page = (resolution?: Size) => draft(resolution, { device: 'phone' }, 'plain').target.viewport;
  assert.deepEqual([page(), page([1080, 1920]), page([1080, 1080]), page([1080, 2700])], [[402, 874], [402, 715], [402, 667], [402, 956]]);
  assert.deepEqual(draft([1080, 1920], { device: 'phone' }).target.viewport, [402, 812]);
});

test('frames are recorded as sharp as the video shows them, or sharper when the take asks, and only a draft is less sharp', () => {
  const scale = (...args: Parameters<typeof draft>) => draft(...args).target.scale;
  assert.deepEqual([scale(undefined), scale([1920, 1080]), scale([3840, 2160])], [1.5, 1.5, 2]);
  assert.deepEqual([scale(undefined, { device: 'phone' }), scale([1080, 1920], { device: 'phone' }), scale([2160, 3840], { device: 'phone' })], [1.5, 2, 4]);
  assert.deepEqual([scale(undefined, { device: 'phone' }, 'plain'), scale(undefined, { scale: 2 }), scale([3840, 2160], { scale: 1.5 }), scale([3840, 2160], { scale: 1 })], [3, 2, 2, 1]);
});

test('a component is framed the same at 2560×1440 as at 1920×1080, with more pixels, and any size comes out exact', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-resolution-'));
  const site = await servePage('<!doctype html><body><p>Around it</p><button style="font-size:20px">Like</button>');
  const film = async (name: string, resolution: Size | undefined) => {
    const take = lookedAs(validTake({ version: 0, title: name, ...(resolution ? { resolution } : {}), target: { kind: 'web', url: site.url, viewport: [1000, 700], focus: { on: { role: 'button', name: 'Like' } } }, steps: [{ do: 'hold', ms: 100 }], loop: 'none', sound: false }));
    const out = path.join(tmp, name);
    const { capture, events } = await record(take, { mode: 'studio', out });
    const video = path.join(tmp, `${name}.mp4`);
    await compose({ capture: out, out: video });
    const shape = execFileSync(mediaTool('ffprobe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', video], { encoding: 'utf8' }).trim();
    return { shape, captured: capture.size, focus: events.focus };
  };
  try {
    const usual = await film('usual', undefined);
    const sharper = await film('sharper', [2560, 1440]);
    assert.deepEqual([usual.shape, sharper.shape], ['1920,1080', '2560,1440']);
    assert.deepEqual(sharper.captured, [2560, 1440]);
    assert.deepEqual(sharper.focus, usual.focus);
    assert.equal((await film('odd', [1366, 768])).shape, '1366,768');
  } finally {
    await site.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
