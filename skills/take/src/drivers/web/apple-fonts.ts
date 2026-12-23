import fs from 'node:fs';
import path from 'node:path';
import type { CDPSession } from 'playwright-core';

const MAC_FONTS = '/System/Library/Fonts';

const LENT = [
  { family: 'ui-rounded', file: 'SFNSRounded.ttf', style: 'normal' },
  { family: 'ui-serif', file: 'NewYork.ttf', style: 'normal' },
  { family: 'ui-serif', file: 'NewYorkItalic.ttf', style: 'italic' },
  { family: 'ui-monospace', file: 'SFNSMono.ttf', style: 'normal' },
  { family: 'ui-monospace', file: 'SFNSMonoItalic.ttf', style: 'italic' },
];

type LentFace = (typeof LENT)[number];

export const LENT_FAMILIES = [...new Set(LENT.map((face) => face.family))];

export function nameSystemFont(families: string[]): void {
  for (const family of families) document.fonts.add(new FontFace(family, 'local("System Font Regular")', { weight: '1 1000' }));
}

export const SYSTEM_FONT_NAMES = ['-apple-system', 'ui-sans-serif'];

const hasFace = ({ family, style }: LentFace) => [...document.fonts].some((face) => face.family === family && face.style === style);

const addFace = ({ family, style, data }: LentFace & { data: string }) => {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  document.fonts.add(new FontFace(family, bytes.buffer, { weight: '1 1000', style }));
};

export async function lendFonts(session: CDPSession, contextId: number, css: string): Promise<void> {
  const inPage = async <T>(run: (arg: T) => unknown, arg: T) => (await session.send('Runtime.evaluate', { contextId, expression: `(${run})(${JSON.stringify(arg)})`, returnByValue: true })).result.value;
  for (const face of LENT) {
    const file = path.join(MAC_FONTS, face.file);
    if (!css.includes(face.family) || !fs.existsSync(file) || (await inPage(hasFace, face))) continue;
    await inPage(addFace, { ...face, data: fs.readFileSync(file).toString('base64') });
  }
}
