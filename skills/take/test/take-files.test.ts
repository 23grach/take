import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { clearWork, filesOf, findTake, moveVideo, openWork, takeOf, videoAt } from '../src/take-files.ts';

let tmp: string;
before(() => void (tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-files-'))));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const write = (file: string, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};

test('a take keeps its video next to it and everything else in one hidden folder, and a take in a folder of its own keeps its old place', () => {
  const dir = path.resolve('takes');
  const work = path.join(dir, '.take', 'create-project');
  assert.deepEqual(filesOf('takes/create-project.json'), {
    work,
    capture: path.join(work, 'capture'),
    probe: path.join(work, 'probe'),
    failed: path.join(work, 'failed'),
    sheet: path.join(work, 'check.jpg'),
    video: path.join(dir, 'create-project.mp4'),
  });
  const draft = filesOf('takes/create-project.json', 'live');
  assert.deepEqual([draft.capture, draft.video], [path.join(work, 'capture-draft'), path.join(dir, 'create-project-draft.mp4')]);
  const alone = filesOf('takes/create-project/take.json');
  assert.deepEqual([alone.work, alone.video], [path.join(dir, 'create-project', '.take', 'create-project'), path.join(dir, 'create-project', 'out', 'create-project.mp4')]);
});

test('a video finds the take it was made from, drafts and old folders included', () => {
  const dir = path.join(tmp, 'finds');
  const [take, old] = [write(path.join(dir, 'shop.json')), write(path.join(dir, 'old', 'take.json'))];
  for (const video of ['shop.mp4', 'shop-draft.mp4']) assert.equal(takeOf(path.join(dir, video)), take);
  assert.equal(takeOf(filesOf(old).video), old);
  assert.equal(takeOf(path.join(dir, 'holiday.mp4')), undefined);
  for (const [file, name] of [[take, 'shop.mp4'], [take, 'shop-draft.mp4'], [old, 'old.mp4']]) assert.equal(takeOf(path.join(filesOf(file).work, name)), file, `${name}, kept back because it didn't pass`);
});

test('a take is found by its file, its video, its name or its folder', () => {
  const dir = path.join(tmp, 'named');
  const [take, old] = [write(path.join(dir, 'shop.json'), '{ "steps": [] }'), write(path.join(dir, 'old', 'take.json'))];
  for (const other of ['shop.mp4', 'package.json']) write(path.join(dir, other));
  for (const given of ['shop.json', 'shop', 'shop.mp4']) assert.equal(findTake(path.join(dir, given)), take);
  for (const given of ['old/take.json', 'old', 'old/']) assert.equal(findTake(path.join(dir, given)), old);
  assert.throws(() => findTake(dir), { message: `${dir} is a folder, not a take. In ${dir}: shop.json` });
  assert.throws(() => findTake(path.join(dir, 'shpo')), { message: `there is no take at ${path.join(dir, 'shpo')}. In ${dir}: shop.json` });
  assert.throws(() => findTake(path.join(tmp, 'nowhere', 'a.json')), { message: `there is no take at ${path.join(tmp, 'nowhere', 'a.json')}` });
});

test('--out names a file or a folder: a folder gets the video inside and is never replaced', () => {
  const files = filesOf(path.join(tmp, 'out', 'shop.json'));
  const folder = path.join(tmp, 'out', 'videos');
  write(path.join(folder, 'mine.txt'));
  assert.equal(videoAt(undefined, files), files.video);
  assert.equal(videoAt(folder, files), path.join(folder, 'shop.mp4'));
  assert.equal(videoAt(path.join(tmp, 'out', 'new') + '/', files), path.join(tmp, 'out', 'new', 'shop.mp4'));
  assert.equal(videoAt(path.join(tmp, 'out', 'a.mp4'), files), path.join(tmp, 'out', 'a.mp4'));
  assert.throws(() => videoAt(path.join(tmp, 'out', 'a.mov'), files), /Take makes MP4 videos, and --out names "a\.mov"/);
  assert.deepEqual(fs.readdirSync(folder), ['mine.txt']);
});

test('a place Take cannot write to is named at once', () => {
  const file = write(path.join(tmp, 'blocked', 'notes'));
  assert.throws(() => videoAt(path.join(file, 'a.mp4'), filesOf('x.json')), /Take can't save anything in .*notes: part of that path is a file, not a folder/);
  const locked = path.join(tmp, 'locked');
  fs.mkdirSync(locked, { mode: 0o500 });
  assert.throws(() => openWork(filesOf(path.join(locked, 'a.json'))), /Take can't save anything in .*locked.*: it isn't allowed to write there/);
});

test('the hidden folder is left out of git and ends up with only the contact sheet, while another recording in it goes on', () => {
  const files = filesOf(path.join(tmp, 'tidy', 'shop.json'));
  openWork(files);
  assert.equal(fs.readFileSync(path.join(tmp, 'tidy', '.take', '.gitignore'), 'utf8'), '*\n');
  for (const f of ['capture/capture.json', 'probe/probe.json', 'failed/screen.png', 'check.jpg', '.capture-draft.recording/owner']) write(path.join(files.work, f));
  clearWork(files, 'studio');
  assert.deepEqual(fs.readdirSync(files.work).sort(), ['.capture-draft.recording', 'check.jpg']);
});

test('a draft leaves the rehearsal for the final video to be compared with', () => {
  const draft = filesOf(path.join(tmp, 'draft', 'shop.json'), 'live');
  for (const f of ['capture-draft/capture.json', 'probe/probe.json']) write(path.join(draft.work, f));
  clearWork(draft, 'live');
  assert.deepEqual(fs.readdirSync(draft.work), ['probe']);
});

test('a new video takes the place of the old one', () => {
  const [from, to] = [write(path.join(tmp, 'move', 'new.mp4'), 'new'), write(path.join(tmp, 'move', 'shop.mp4'), 'old')];
  moveVideo(from, to);
  assert.deepEqual([fs.readFileSync(to, 'utf8'), fs.existsSync(from)], ['new', false]);
});
