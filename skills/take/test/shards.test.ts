import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shards, shardSeconds, testFiles } from './shards.ts';

test('every test file has a time in shard-seconds.json, and no time is left for a deleted file', () => {
  assert.deepEqual(Object.keys(shardSeconds()).sort(), testFiles());
});

test('the CI shards together run every test file exactly once', () => {
  for (const count of [1, 2, 5, 40]) {
    const split = shards(testFiles(), shardSeconds(), count);
    assert.equal(split.length, count);
    assert.deepEqual(split.flat().sort(), testFiles());
  }
});

test('shards are balanced by time: the slowest file sits alone and the rest fill evenly', () => {
  const seconds = { 'a.test.ts': 10, 'b.test.ts': 4, 'c.test.ts': 3, 'd.test.ts': 2 };
  assert.deepEqual(shards(Object.keys(seconds), seconds, 2), [['a.test.ts'], ['b.test.ts', 'c.test.ts', 'd.test.ts']]);
  assert.throws(() => shards(['new.test.ts'], seconds, 2), /no time for new\.test\.ts/);
});
