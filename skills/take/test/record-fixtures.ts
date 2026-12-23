import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { mediaTool } from '../src/media-tools.ts';

export function boxLeft(out: string, capture: { size: [number, number]; frames: string[] }): number {
  const [w, h] = capture.size;
  const rgb = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', path.join(out, capture.frames.at(-1)!), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 2 ** 30 });
  for (let x = 0; x < w; x++)
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 3;
      if (rgb[i] < 90 && rgb[i + 1] > 70 && rgb[i + 1] < 140 && rgb[i + 2] > 200) return x;
    }
  return -1;
}
