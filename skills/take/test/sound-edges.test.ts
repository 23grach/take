import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, runTake, soundStarts, streams } from './sound-fixtures.ts';

test('a sound that ends while the page is busy still lands on its frames', async () => {
  const { video, events } = await runTake('busy', [{ do: 'hold', ms: 300 }, click('Busy'), { do: 'hold', ms: 600 }]);
  const busy = events.events.filter((e) => e.type === 'up').at(-1)!.frame / events.fps;
  const starts = soundStarts(video, events.frames / events.fps);
  assert.equal(starts.length, 1, `sound starts at ${starts.join(', ')} s`);
  assert.ok(Math.abs(starts[0] - busy) <= 1 / 60, `the stream starts at ${starts[0]} s, its click is at ${busy.toFixed(3)} s`);
});

test('"sound": false leaves the video silent, and catches nothing', async () => {
  const { video, capture } = await runTake('no-sound', [{ do: 'hold', ms: 200 }, click('Chime'), { do: 'hold', ms: 300 }], { sound: false });
  assert.deepEqual(streams(video).map((x) => x.codec_type), ['video']);
  assert.ok(!fs.existsSync(path.join(capture, 'sound.json')));
});

test('a page that makes no sound gets no sound track', async () => {
  const { video, capture } = await runTake('silent', [{ do: 'hold', ms: 300 }]);
  assert.deepEqual(streams(video).map((x) => x.codec_type), ['video']);
  assert.ok(!fs.existsSync(path.join(capture, 'sound.json')) && !fs.existsSync(path.join(capture, 'sound')));
});
