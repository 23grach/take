import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { captureDir, probeDir, videoFile } from '../src/take-files.ts';

test('a take keeps its capture, probe and video next to its take.json, and a live draft apart from the final', () => {
  const take = path.join('takes', 'create-project', 'take.json');
  const dir = path.join('takes', 'create-project');
  assert.equal(captureDir(take), path.join(dir, 'capture'));
  assert.equal(captureDir(take, 'live'), path.join(dir, 'capture-live'));
  assert.equal(probeDir(take), path.join(dir, 'probe'));
  assert.equal(videoFile(dir), path.join(dir, 'out', 'create-project.mp4'));
  assert.equal(videoFile(dir, 'live'), path.join(dir, 'out', 'create-project-draft.mp4'));
});
