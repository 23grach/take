import { spawnSync } from 'node:child_process';
import { ffmpegPath } from './media-tools.ts';
import { PlainError } from './setup-error.ts';

interface VideoInfo {
  codec: string;
  profile?: string;
  pixels: string;
  range?: string;
  width: number;
  height: number;
  fps: number;
}

const described = (file: string): string => spawnSync(ffmpegPath(), ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr;

export function videoInfo(file: string): VideoInfo {
  const stream = /: Video: (\w+)(?: \(([^/)]+)\))?.*?, (\w+)(?:\(([^)]*)\))?, (\d+)x(\d+)[^\n]*?([\d.]+) tbr/.exec(described(file));
  if (!stream) throw new PlainError(`${file} isn't a video`);
  const [, codec, profile, pixels, notes, width, height, fps] = stream;
  return { codec, ...(profile ? { profile } : {}), pixels, range: notes?.split(', ').find((note) => note === 'tv' || note === 'pc'), width: +width, height: +height, fps: +fps };
}

export function firstMoment(file: string): number {
  return Number(/, start: (-?[\d.]+)/.exec(described(file))?.[1] ?? 0);
}

export function pictureTimes(file: string): { times: number[]; perSecond: number } {
  const { stdout } = spawnSync(ffmpegPath(), ['-v', 'error', '-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-'], { encoding: 'utf8', maxBuffer: 2 ** 30 });
  const [, one, whole] = /^#tb 0: (\d+)\/(\d+)/m.exec(stdout)!;
  const times = [...stdout.matchAll(/^0, *-?\d+, *(-?\d+),/gm)].map((m) => Number(m[1])).sort((a, b) => a - b);
  return { times, perSecond: +whole / +one };
}
