import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { ffmpegPath } from '../media-tools.ts';
import { pictureTimes, videoInfo } from '../video-info.ts';
import { PlainError } from '../setup-error.ts';

type Status = 'pass' | 'warn' | 'fail' | 'skip';
export interface Finding {
  name: string;
  status: Status;
  detail: string;
}
export interface Report {
  file: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  seconds: number;
  findings: Finding[];
  hitches: number[];
  covered?: number[];
  ok: boolean;
}

export type VideoAreas = (f: number) => [number, number, number, number][];

interface CheckOptions {
  loop?: boolean;
  pageVideos?: (video: Pick<Report, 'width' | 'height' | 'frames'>) => VideoAreas | undefined;
  exactFrames?: boolean;
  draft?: boolean;
}

const GRID = { w: 320, h: 180, cols: 8, rows: 5 };
const STILL = 0.15;
const MOVING = 2.5;
const AROUND = [-3, -2, -1, 1, 2, 3];
const IN_MOTION = 4;
const LONGEST_STILL_S = 4;
const FPS = 60;

export async function check(file: string, { loop = true, pageVideos, exactFrames = false, draft = false }: CheckOptions = {}): Promise<Report> {
  const findings: Finding[] = [];
  const add = (name: string, status: Status, detail: string) => findings.push({ name, status, detail });

  const { codec, profile, pixels, range, width, height, fps: said } = videoInfo(file);
  const { times, perSecond } = pictureTimes(file);
  const steps = new Set(times.slice(1).map((t, i) => t - times[i]));
  const constant = steps.size <= 1;
  const fps = steps.size === 1 ? perSecond / [...steps][0] : said;

  add('codec', codec === 'h264' ? 'pass' : 'fail', `${codec}${profile ? ` (${profile})` : ''}${codec === 'h264' ? '' : '; expected H.264, which plays everywhere'}`);
  const evenSize = width % 2 === 0 && height % 2 === 0;
  add('size', evenSize ? 'pass' : 'fail', `${width}×${height}${evenSize ? '' : '; width and height must be even for H.264 players'}`);
  const usual = pixels === 'yuv420p' && range === 'tv';
  add('pixel format', usual ? 'pass' : 'warn', `${pixels}, ${range === 'tv' ? 'limited' : range === 'pc' ? 'full' : 'unknown'} range${usual ? '' : '; expected yuv420p limited range, or some players shift the contrast'}`);
  add('frame rate', !constant ? 'fail' : Math.abs(fps - FPS) > 0.01 ? 'warn' : 'pass',
    `${+fps.toFixed(3)} fps, ${constant ? 'constant' : 'variable (frames of different lengths: playback will judder)'}${constant && Math.abs(fps - FPS) > 0.01 ? `; expected ${FPS}` : ''}`);

  const fast = fastStart(file);
  add('fast start', fast ? 'pass' : 'warn', fast ? 'plays before it has fully downloaded' : 'the index is at the end, so browsers must download the whole file before playing; re-encode with +faststart');

  const { change, seam: back } = await tileChanges(file);
  const n = change.length + 1;
  const seconds = n / fps;
  add('length', 'pass', `${n} frames, ${seconds.toFixed(2)} s, ${Math.round((fs.statSync(file).size * 8) / seconds / 1000)} kbit/s`);

  const areasAt = pageVideos?.({ width, height, frames: n });
  const pairs = loop ? [...change, back] : change;
  const inMotion = (i: number, t: number) => AROUND.filter((by) => ((loop ? pairs.at((i + by) % pairs.length) : pairs[i + by])?.[t] ?? 0) > STILL).length >= IN_MOTION;
  const hitches: number[] = [];
  let videoRepeats = 0;
  for (let i = 0; i < pairs.length; i++) {
    const [before, now, after] = [pairs[(i - 1 + pairs.length) % pairs.length], pairs[i], pairs[(i + 1) % pairs.length]];
    if (!loop && (i === 0 || i === pairs.length - 1)) continue;
    if (exactFrames && Math.max(...now) >= STILL) continue;
    const f = (i + 1) % n;
    const stalled = Array.from(now, (v, t) => v < STILL && before[t] > MOVING && after[t] > MOVING && inMotion(i, t));
    if (!stalled.some(Boolean)) continue;
    const areas = areasAt?.(f) ?? [];
    const inVideo = (t: number) => {
      const [tw, th] = [width / GRID.cols, height / GRID.rows];
      const [tx, ty] = [(t % GRID.cols) * tw, Math.floor(t / GRID.cols) * th];
      return areas.some(([x, y, w, h]) => x < tx + tw && x + w > tx && y < ty + th && y + h > ty);
    };
    if (stalled.some((st, t) => st && !inVideo(t))) hitches.push(f);
    else videoRepeats++;
  }
  const at = (f: number) => `${(f / fps).toFixed(2)} s (frame ${f})`;
  add('smoothness', !hitches.length ? 'pass' : exactFrames || draft ? 'warn' : 'fail',
    hitches.length
      ? `${hitches.length} doubled frame${hitches.length > 1 ? 's' : ''}: motion stalls for one frame at ${hitches.slice(0, 5).map(at).join(', ')}${hitches.length > 5 ? '…' : ''}${exactFrames ? '. Studio films every frame exactly, so the page itself stood still there (a picture popping in, content swapping): look at it on the contact sheet' : draft ? '. A draft films in real time, so quick motion stutters; the final video films every frame' : ''}`
      : `motion never stalls mid-move${videoRepeats ? ' (a video in the page shows at its own frame rate)' : ''}`);

  let longest = { start: 0, length: 0 };
  for (let i = 0, run = 0; i < change.length; i++) {
    run = Math.max(...change[i]) < STILL ? run + 1 : 0;
    if (run > longest.length) longest = { start: i - run + 1, length: run };
  }
  const stillS = (longest.length + 1) / fps;
  add('stillness', stillS > LONGEST_STILL_S ? 'warn' : 'pass',
    longest.length ? `longest still stretch ${stillS.toFixed(2)} s from ${(longest.start / fps).toFixed(2)} s${stillS > LONGEST_STILL_S ? '; viewers may think it froze' : ''}` : 'something moves in every frame');

  if (loop) {
    const size = (c: Float32Array) => Math.max(...c);
    const seam = size(pairs[pairs.length - 1]);
    const near = [...change.slice(-6), ...change.slice(0, 6)].map(size);
    const typical = Math.max(1, ...near);
    const smooth = seam <= 3 * typical;
    add('loop seam', smooth ? 'pass' : 'fail', smooth
      ? `the end runs into the start smoothly (largest change ${seam.toFixed(1)}, neighbours up to ${Math.max(...near).toFixed(1)})`
      : `jumps when it loops: the last frame differs from the first by ${seam.toFixed(1)} grey levels in one area, the frames around it by at most ${Math.max(...near).toFixed(1)}`);
  }

  return { file, width, height, fps, frames: n, seconds, findings, hitches, ok: findings.every((f) => f.status !== 'fail') };
}

export function formatCheckReport(r: Report, { brief = false } = {}): string {
  const icon = { pass: '✓', warn: '⚠', fail: '✗', skip: '–' };
  const told = brief ? r.findings.filter((f) => f.status === 'warn' || f.status === 'fail') : r.findings;
  const lines = told.map((f) => `${icon[f.status]} ${f.name.padEnd(12)} ${f.detail}`);
  const fails = r.findings.filter((f) => f.status === 'fail').length;
  const warns = r.findings.filter((f) => f.status === 'warn').length;
  lines.push(fails ? `${fails} problem${fails > 1 ? 's' : ''} to fix.` : warns ? `Ready, with ${warns} thing${warns > 1 ? 's' : ''} to look at.` : 'Ready to share.');
  return `${brief ? '' : `${r.file}\n`}${lines.join('\n')}\n`;
}

function fastStart(file: string): boolean {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(8);
    for (let pos = 0; fs.readSync(fd, head, 0, 8, pos) === 8; ) {
      const type = head.toString('latin1', 4, 8);
      if (type === 'moov') return true;
      if (type === 'mdat') return false;
      let size = head.readUInt32BE(0);
      if (size === 1) {
        const big = Buffer.alloc(8);
        fs.readSync(fd, big, 0, 8, pos + 8);
        size = Number(big.readBigUInt64BE(0));
      }
      if (size < 8) return false;
      pos += size;
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

const PICTURE = GRID.w * GRID.h;

async function* greyPictures(file: string): AsyncGenerator<Buffer> {
  const ffmpeg = spawn(ffmpegPath(), ['-v', 'error', '-i', file, '-vf', `scale=${GRID.w}:${GRID.h},format=gray`, '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  const closed = once(ffmpeg, 'close');
  let said = '';
  ffmpeg.stderr.on('data', (text) => (said += text));
  let picture = Buffer.alloc(PICTURE);
  let filled = 0;
  for await (const chunk of ffmpeg.stdout as AsyncIterable<Buffer>)
    for (let read = 0; read < chunk.length; ) {
      const copied = chunk.copy(picture, filled, read);
      read += copied;
      filled += copied;
      if (filled < PICTURE) continue;
      yield picture;
      picture = Buffer.alloc(PICTURE);
      filled = 0;
    }
  if ((await closed)[0] !== 0) throw new PlainError(`ffmpeg couldn't read ${file}: ${said.trim()}`);
}

function tileDiff(a: Buffer, b: Buffer): Float32Array {
  const [tw, th] = [GRID.w / GRID.cols, GRID.h / GRID.rows];
  const out = new Float32Array(GRID.cols * GRID.rows);
  for (let y = 0; y < GRID.h; y++)
    for (let x = 0; x < GRID.w; x++) out[Math.floor(y / th) * GRID.cols + Math.floor(x / tw)] += Math.abs(a[y * GRID.w + x] - b[y * GRID.w + x]);
  for (let t = 0; t < out.length; t++) out[t] /= tw * th;
  return out;
}

async function tileChanges(file: string): Promise<{ change: Float32Array[]; seam: Float32Array }> {
  const change: Float32Array[] = [];
  let first: Buffer | undefined;
  let last: Buffer | undefined;
  for await (const picture of greyPictures(file)) {
    if (last) change.push(tileDiff(last, picture));
    first ??= picture;
    last = picture;
  }
  if (!first || !last) throw new PlainError(`${file} has no pictures`);
  return { change, seam: tileDiff(last, first) };
}
