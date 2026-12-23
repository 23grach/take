import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTake } from '../src/take/format.ts';
import { timeline } from '../src/probe/script.ts';
import type { StepLog } from '../src/drivers/web/events.ts';

const take = (() => {
  const r = validateTake({
    version: 0,
    title: 'Create a project',
    target: { kind: 'web', url: 'http://127.0.0.1:4300/' },
    steps: [
      { do: 'hold', ms: 2000, mark: 'start' },
      { do: 'click', target: { role: 'button', name: 'New project' }, waitFor: { text: 'Name' } },
      { do: 'press', key: 'Enter', ms: 500 },
      { do: 'hold', ms: 2000, mark: 'result' },
    ],
  });
  assert.ok(r.ok);
  return r.take;
})();

const log = (index: number, start: number): StepLog => ({ index, do: take.steps[index].do, start, end: start });

const lengths = (s: ReturnType<typeof timeline>) => s.steps.map((step) => +(step.length * 60).toFixed(3));

test('each step lasts from its start to the start of the next, and the total has the loop', () => {
  const s = timeline(take, [log(0, 0), log(1, 120), log(2, 210), log(3, 240)], 360, { fps: 60, loopFrames: 40 });
  assert.deepEqual(lengths(s), [120, 90, 30, 120]);
  assert.equal(s.total, 6 + 40 / 60);
});

test('a hold the rehearsal cut short counts at the length it has in the video', () => {
  const s = timeline(take, [log(0, 0), log(1, 30), log(2, 100), log(3, 130)], 250, { fps: 60, loopFrames: 0 });
  assert.deepEqual(lengths(s), [120, 70, 30, 120]);
});

test('a step set shorter than its action says how short it can be', () => {
  const s = timeline(take, [log(0, 0), log(1, 120), log(2, 210), log(3, 270)], 390, { fps: 60, loopFrames: 0 });
  assert.deepEqual(s.steps.map((step) => step.atLeast), [undefined, undefined, 1, undefined]);
});
