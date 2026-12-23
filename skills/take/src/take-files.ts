import fs from 'node:fs';
import path from 'node:path';
import type { Mode } from './drivers/web/capture.ts';
import { PlainError, SetupError } from './setup-error.ts';

const IN_ITS_OWN_FOLDER = 'take.json';
const HIDDEN = '.take';

export interface TakeFiles {
  work: string;
  capture: string;
  probe: string;
  failed: string;
  sheet: string;
  video: string;
}

export function filesOf(takeFile: string, mode: Mode = 'studio'): TakeFiles {
  const dir = path.dirname(path.resolve(takeFile));
  const alone = path.basename(takeFile) === IN_ITS_OWN_FOLDER;
  const name = alone ? path.basename(dir) : path.basename(takeFile).replace(/\.json$/i, '');
  const draft = mode === 'live' ? '-draft' : '';
  const work = path.join(dir, HIDDEN, name);
  return {
    work,
    capture: path.join(work, `capture${draft}`),
    probe: path.join(work, 'probe'),
    failed: path.join(work, 'failed'),
    sheet: path.join(work, 'check.jpg'),
    video: path.join(dir, ...(alone ? ['out'] : []), `${name}${draft}.mp4`),
  };
}

export function takeOf(video: string): string | undefined {
  const dir = path.dirname(path.resolve(video));
  const name = path.basename(video, path.extname(video)).replace(/-draft$/, '');
  const hiddenIn = path.basename(path.dirname(dir)) === HIDDEN ? [path.join(dir, '..', '..')] : [];
  return [...[dir, ...hiddenIn].map((at) => path.join(at, `${name}.json`)), ...hiddenIn.map((at) => path.join(at, IN_ITS_OWN_FOLDER)), path.join(dir, '..', IN_ITS_OWN_FOLDER)].find((file) => fs.existsSync(file));
}

export function takeAt(given: string): string | undefined {
  const isFile = (file: string) => !!fs.statSync(file, { throwIfNoEntry: false })?.isFile();
  if (/\.mp4$/i.test(given)) return takeOf(given);
  return [given, `${given.replace(/[/\\]+$/, '')}.json`, path.join(given, IN_ITS_OWN_FOLDER)].find(isFile);
}

export function findTake(given: string): string {
  const found = takeAt(given);
  if (found) return found;
  const folder = fs.statSync(given, { throwIfNoEntry: false })?.isDirectory() ? given : path.dirname(given);
  const takes = fs.existsSync(folder) ? fs.readdirSync(folder).filter((name) => name.endsWith('.json') && /"steps"\s*:/.test(fs.readFileSync(path.join(folder, name), 'utf8'))) : [];
  throw new PlainError(`${folder === given ? `${given} is a folder, not a take` : `there is no take at ${given}`}${takes.length ? `. In ${folder}: ${takes.slice(0, 8).join(', ')}${takes.length > 8 ? '…' : ''}` : ''}`);
}

const REFUSALS: Record<string, string> = {
  EEXIST: 'part of that path is a file, not a folder',
  ENOTDIR: 'part of that path is a file, not a folder',
  EACCES: "it isn't allowed to write there",
  EPERM: "it isn't allowed to write there",
  EROFS: 'that disk is read-only',
};

function writable(folder: string) {
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.accessSync(folder, fs.constants.W_OK);
  } catch (e) {
    const why = REFUSALS[(e as NodeJS.ErrnoException).code ?? ''];
    if (!why) throw e;
    throw new SetupError(`Take can't save anything in ${folder}: ${why}`, 'choose another place with --out, or move the take to a folder you can write to');
  }
}

export function openWork({ work }: TakeFiles) {
  writable(work);
  fs.writeFileSync(path.join(path.dirname(work), '.gitignore'), '*\n');
}

export function videoAt(out: string | undefined, { video }: TakeFiles): string {
  const given = path.resolve(out ?? video);
  const folder = !!out && (/[/\\]$/.test(out) || !!fs.statSync(given, { throwIfNoEntry: false })?.isDirectory());
  const file = folder ? path.join(given, path.basename(video)) : given;
  if (!/\.mp4$/i.test(file)) throw new SetupError(`Take makes MP4 videos, and --out names "${path.basename(file)}"`, 'end the name in .mp4, or name a folder that is there');
  writable(path.dirname(file));
  return file;
}

export function moveVideo(from: string, to: string) {
  try {
    fs.renameSync(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    fs.copyFileSync(from, `${to}.part`);
    fs.renameSync(`${to}.part`, to);
    fs.rmSync(from);
  }
}

export function clearWork({ work, capture, sheet }: TakeFiles, mode: Mode) {
  if (mode === 'live') return fs.rmSync(capture, { recursive: true, force: true });
  for (const f of fs.readdirSync(work)) if (f !== path.basename(sheet) && !f.endsWith('.recording')) fs.rmSync(path.join(work, f), { recursive: true, force: true });
}
