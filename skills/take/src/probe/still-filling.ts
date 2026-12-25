import fs from 'node:fs';
import path from 'node:path';
import type { Box } from '../drivers/web/events.ts';
import { blocksOf, blocksUnder, filledIn, STILL_FILLING } from '../picture-blocks.ts';
import type { Condition } from '../take/format.ts';

interface Picture {
  file: string;
  outline: string;
}

function brought(before: string, after: string): Condition | undefined {
  const named = (outline: string) => [...outline.matchAll(/^\s*- '?(heading|link) "([^"\\…]+)"/gm)].map(([, role, name]) => ({ role, name }));
  const known = new Set(named(before).map(({ role, name }) => `${role} ${name}`));
  const [first] = named(after).filter(({ role, name }) => !known.has(`${role} ${name}`)).sort((a, b) => a.role.localeCompare(b.role));
  return first && { visible: first };
}

export function stillFilling(dir: string, first: Picture, held: Picture, videos: Box[], [width, height]: [number, number]): string | undefined {
  const played = blocksUnder(videos, { x: 0, y: 0, width, height });
  const [was, is] = [first, held].map(({ file }) => blocksOf(path.join(dir, file)));
  if (filledIn(was, is, played) < STILL_FILLING) return undefined;
  const [before, after] = [first, held].map(({ outline }) => fs.readFileSync(path.join(dir, outline), 'utf8'));
  const ready = brought(before, after);
  return `the page is still filling in when the video opens. ${ready ? `Add "ready": ${JSON.stringify(ready)} to the take, next to "target", and Take waits for it` : 'Name something only the finished page shows in "ready"'}`;
}
