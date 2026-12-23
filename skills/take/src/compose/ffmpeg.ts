import { spawn } from 'node:child_process';
import type { Appearance } from '../take/format.ts';
import { ffmpegPath, rawPictures } from '../media-tools.ts';
import { PlainError } from '../setup-error.ts';

export function pageAppearance(frame: string): Appearance {
  return rawPictures(frame, 'scale=1:1:flags=area,format=gray')[0] < 128 ? 'dark' : 'light';
}

export function encoder(out: string, fps: number, [width, height]: [number, number]) {
  const proc = spawn(ffmpegPath(), [
    '-v', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-filter_threads', '1',
    '-vf', `crop=${width}:${height}:0:0,setparams=range=pc:colorspace=bt470bg:color_primaries=bt709:color_trc=bt709,colorspace=space=bt709:range=tv:primaries=bt709:trc=bt709:format=yuv420p,`
      + 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '14', '-rc-lookahead', '20', '-profile:v', 'high', '-threads', '4',
    '-r', String(fps), '-fps_mode', 'cfr',
    '-movflags', '+faststart', '-f', 'mp4', out,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  let failure: Error | undefined;
  proc.stderr.on('data', (d) => (err += d));
  proc.stdin.on('error', () => {});
  const done = new Promise<void>((resolve, reject) => {
    const fail = (e: Error) => reject((failure ??= e));
    proc.on('error', fail);
    proc.on('close', (code) => (code === 0 ? resolve() : fail(new PlainError(`ffmpeg failed (${code}): ${err.trim()}`))));
  });
  done.catch(() => {});
  return Object.assign(proc, { done, failed: () => failure }) as typeof proc & {
    stdin: NodeJS.WritableStream & { destroy(): void };
    done: Promise<void>;
    failed: () => Error | undefined;
  };
}
