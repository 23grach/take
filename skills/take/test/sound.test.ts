import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { click, runTake, soundStarts, soundSeconds, streams } from './sound-fixtures.ts';

test('the page\'s own sounds land on the frames they were made on, under the video', async () => {
  const { video, capture, events } = await runTake('three-ways', [
    { do: 'hold', ms: 300 }, click('Chime'), { do: 'hold', ms: 500 }, click('Tone'), { do: 'hold', ms: 700 }, click('Stream'), { do: 'hold', ms: 600 },
  ]);
  const clicks = events.events.filter((e) => e.type === 'up').map((e) => e.frame / events.fps);
  assert.equal(clicks.length, 3);
  const expected = [clicks[0], clicks[1] + 0.25, clicks[2]];
  const length = events.frames / events.fps;
  const starts = soundStarts(video, length);
  assert.equal(starts.length, 3, `sound starts at ${starts.join(', ')} s; expected ${expected.map((t) => t.toFixed(3)).join(', ')} s`);
  starts.forEach((t, i) => assert.ok(Math.abs(t - expected[i]) <= 1 / 60, `sound ${i + 1} starts at ${t} s, expected ${expected[i].toFixed(3)} s`));

  const s = streams(video);
  assert.deepEqual(s.map((x) => [x.type, x.codec]), [['video', 'h264'], ['audio', 'aac']]);
  const lasts = soundSeconds(video);
  assert.ok(Math.abs(lasts - length) <= 1 / 60, `sound lasts ${lasts} s, the video ${length} s`);
  assert.ok(fs.existsSync(path.join(capture, 'sound.json')));
});

test('after a wait that isn\'t filmed, sounds still land on their frames', async () => {
  const { video, events } = await runTake('off-camera', [
    { do: 'hold', ms: 300 }, click('Later'), { do: 'wait', for: { text: 'later done' }, film: false }, click('Chime'), { do: 'hold', ms: 600 },
  ]);
  const chime = events.events.filter((e) => e.type === 'up').at(-1)!.frame / events.fps;
  const starts = soundStarts(video, events.frames / events.fps);
  assert.equal(starts.length, 1, `sound starts at ${starts.join(', ')} s`);
  assert.ok(Math.abs(starts[0] - chime) <= 1 / 60, `the chime starts at ${starts[0]} s, its click is at ${chime.toFixed(3)} s`);
});
