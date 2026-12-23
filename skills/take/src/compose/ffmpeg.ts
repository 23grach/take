import { spawn, spawnSync } from 'node:child_process';
import type { Appearance } from '../take/format.ts';
import { mediaTool, toolProblem } from '../media-tools.ts';

const NO_FFMPEG = "ffmpeg isn't installed (or isn't on the PATH). Run take doctor to see how to install it.";

export function ffmpegProblem(): string | undefined {
  return toolProblem('ffmpeg') ?? toolProblem('ffprobe');
}

export function pageAppearance(frame: string): Appearance {
  const r = spawnSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', frame, '-vf', 'scale=1:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1024 });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') throw new Error(NO_FFMPEG);
  if (r.status !== 0 || !r.stdout?.length) throw new Error(`ffmpeg failed (${r.status}): ${r.stderr?.toString().trim() || r.error?.message}`);
  return r.stdout[0] < 128 ? 'dark' : 'light';
}

export function encoder(out: string, fps: number, [width, height]: [number, number]) {
  const proc = spawn(mediaTool('ffmpeg'), [
    '-v', 'error', '-y',
    '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-',
    '-filter_threads', '1',
    '-vf', `crop=${width}:${height}:0:0,setparams=range=pc:colorspace=bt470bg:color_primaries=bt709:color_trc=bt709,colorspace=space=bt709:range=tv:primaries=bt709:trc=bt709:format=yuv420p,`
      + 'setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '16', '-profile:v', 'high', '-threads', '4',
    '-r', String(fps), '-fps_mode', 'cfr',
    '-movflags', '+faststart', '-f', 'mp4', out,
  ], { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  let failure: Error | undefined;
  proc.stderr.on('data', (d) => (err += d));
  proc.stdin.on('error', () => {});
  const done = new Promise<void>((resolve, reject) => {
    const fail = (e: Error) => reject((failure ??= e));
    proc.on('error', (e: NodeJS.ErrnoException) =>
      fail(e.code === 'ENOENT' ? new Error(NO_FFMPEG) : e));
    proc.on('close', (code) => (code === 0 ? resolve() : fail(new Error(`ffmpeg failed (${code}): ${err.trim()}`))));
  });
  done.catch(() => {});
  return Object.assign(proc, { done, failed: () => failure }) as typeof proc & {
    stdin: NodeJS.WritableStream & { destroy(): void };
    done: Promise<void>;
    failed: () => Error | undefined;
  };
}
