import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Page } from 'playwright-core';
import { rawPictures } from '../../media-tools.ts';
import type { Box } from './events.ts';
import { photograph } from './safari-window.ts';

const AROUND = 24;
const VISIBLE = 8;
const NEAR = 3;
const LOST = 0.25;

interface Picture {
  rgb: Uint8Array;
  width: number;
  height: number;
}

function vanishes(plain: Picture, tinted: Picture, edge: number): boolean {
  const { width, height } = plain;
  const shows = ({ rgb }: Picture) => {
    const differs = (i: number) => Math.max(...[0, 1, 2].map((c) => Math.abs(rgb[i * 3 + c] - rgb[c]))) >= VISIBLE;
    return Uint8Array.from({ length: width * height }, (_, i) => +differs(i));
  };
  const [onPlain, onTint] = [shows(plain), shows(tinted)];
  const nearby = (x: number, y: number) => {
    for (let b = Math.max(0, y - NEAR); b <= Math.min(height - 1, y + NEAR); b++) for (let a = Math.max(0, x - NEAR); a <= Math.min(width - 1, x + NEAR); a++) if (onPlain[b * width + a]) return true;
    return false;
  };
  let lost = 0;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const outline = onTint[i] && !(onTint[i - 1] && onTint[i + 1] && onTint[i - width] && onTint[i + width]);
      if (outline && !nearby(x, y)) lost++;
    }
  return lost >= LOST * edge;
}

export async function needsTint(page: Page, element: Box, [vw, vh]: [number, number], paint: (tinted: boolean) => Promise<unknown>): Promise<boolean> {
  const left = Math.max(0, Math.floor(element.x) - AROUND);
  const top = Math.max(0, Math.floor(element.y) - AROUND);
  const width = Math.min(vw, Math.ceil(element.x + element.width) + AROUND) - left;
  const height = Math.min(vh, Math.ceil(element.y + element.height) + AROUND) - top;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-ground-'));
  try {
    const pictureOn = async (tinted: boolean): Promise<Picture> => {
      await paint(tinted);
      const file = path.join(tmp, `${tinted}.png`);
      fs.writeFileSync(file, await photograph(page, { type: 'png' }));
      return { rgb: rawPictures(file, `scale=${vw}:${vh}:flags=area,crop=${width}:${height}:${left}:${top},format=rgb24`), width, height };
    };
    const tint = await pictureOn(true);
    return vanishes(await pictureOn(false), tint, 2 * (element.width + element.height));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
