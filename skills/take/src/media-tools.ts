import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { INSTALL_PACKAGES, inTakeFolder, PlainError, SetupError } from './setup-error.ts';

interface Copy {
  version: string;
  fault?: string;
}

export const OLDEST_FFMPEG = '5.1';

let found: string | undefined;

export function ownFfmpeg(): { file: string; installer: string } | undefined {
  try {
    const manifest = createRequire(import.meta.url).resolve('ffmpeg-static/package.json');
    const release = createRequire(import.meta.url)(manifest)['ffmpeg-static']['binary-release-tag'] as string;
    return { file: path.join(os.homedir(), '.take', 'ffmpeg', release, 'ffmpeg'), installer: path.join(path.dirname(manifest), 'install.js') };
  } catch {
    return undefined;
  }
}

function inspect(file: string): Copy | undefined {
  const r = spawnSync(file, ['-fps_mode', 'auto', '-encoders'], { encoding: 'utf8' });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return undefined;
  const version = /ffmpeg version (\S+)/.exec(`${r.stdout}${r.stderr}`)?.[1] ?? '';
  if (/Unrecognized option 'fps_mode'/.test(r.stderr ?? '')) return { version, fault: `is older than the ${OLDEST_FFMPEG} Take needs` };
  if (r.status !== 0) return { version, fault: "doesn't start" };
  if (!/\blibx264\b/.test(r.stdout)) return { version, fault: "can't make H.264 video" };
  return { version };
}

function find(): { file: string; label: string } {
  const theirs = inspect('ffmpeg');
  if (theirs && !theirs.fault) return { file: 'ffmpeg', label: theirs.version };
  const own = ownFfmpeg();
  const ours = own && inspect(own.file);
  const theirFault = theirs && ['the ffmpeg', theirs.version, 'on this computer', theirs.fault].filter(Boolean).join(' ');
  if (own && ours && !ours.fault) return { file: own.file, label: `${ours.version} (Take's own copy${theirFault ? `; ${theirFault}` : ''})` };
  const faults = [theirFault, ours && `Take's own ffmpeg ${ours.fault}`].filter(Boolean).join(', and ');
  throw new SetupError(faults || "ffmpeg isn't installed", `run: ${inTakeFolder(own ? 'node src/install-ffmpeg.ts' : INSTALL_PACKAGES)}`);
}

export const ffmpegPath = (): string => (found ??= find().file);

export const ffmpegLabel = (): string => find().label;

export function ffmpegProblem(): string | undefined {
  try {
    find();
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}

export function rawPictures(picture: string | Buffer, filter: string, ...more: string[]): Buffer {
  const [file, input] = typeof picture === 'string' ? [picture] : ['-', picture];
  const { status, stdout, stderr } = spawnSync(ffmpegPath(), ['-v', 'error', '-i', file, '-vf', filter, ...more, '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 31, input });
  if (status !== 0 || !stdout.length) throw new PlainError(`ffmpeg couldn't read ${input ? 'a picture of the page' : file}: ${stderr.toString().trim()}`);
  return stdout;
}
