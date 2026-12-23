import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { CursorKeyword } from '../drivers/web/cursor.ts';
import { frames } from '../drivers/web/pacing.ts';
import type { Theme } from './stage.ts';

export interface CursorArt {
  src: string;
  size: [number, number];
  hotspot: [number, number];
  shadow?: { y: number; blur: number; alpha: number };
  spin?: { steps: number; every: number };
}
export type ArtSet = Partial<Record<CursorKeyword, CursorArt>> & { default: CursorArt };

const HISERVICES = '/System/Library/Frameworks/ApplicationServices.framework/Versions/A/Frameworks/HIServices.framework/Versions/A/Resources/cursors';

const MACOS: Partial<Record<CursorKeyword, { ns: string } | { dir: string }>> = {
  default: { ns: 'arrowCursor' },
  text: { ns: 'IBeamCursor' },
  'vertical-text': { dir: 'ibeamhorizontal' },
  pointer: { dir: 'pointinghand' },
  grab: { dir: 'openhand' },
  grabbing: { dir: 'closedhand' },
  crosshair: { dir: 'cross' },
  move: { dir: 'move' },
  'not-allowed': { dir: 'notallowed' },
  copy: { dir: 'copy' },
  alias: { dir: 'makealias' },
  'context-menu': { dir: 'contextualmenu' },
  help: { dir: 'help' },
  progress: { dir: 'busybutclickable' },
  wait: { dir: 'busybutclickable' },
  cell: { dir: 'cell' },
  'zoom-in': { dir: 'zoomin' },
  'zoom-out': { dir: 'zoomout' },
  'ew-resize': { dir: 'resizeeastwest' },
  'ns-resize': { dir: 'resizenorthsouth' },
  'nesw-resize': { dir: 'resizenortheastsouthwest' },
  'nwse-resize': { dir: 'resizenorthwestsoutheast' },
  'col-resize': { dir: 'resizeleftright' },
  'row-resize': { dir: 'resizeupdown' },
  'n-resize': { dir: 'resizenorth' },
  'e-resize': { dir: 'resizeeast' },
  's-resize': { dir: 'resizesouth' },
  'w-resize': { dir: 'resizewest' },
  'ne-resize': { dir: 'resizenortheast' },
  'nw-resize': { dir: 'resizenorthwest' },
  'se-resize': { dir: 'resizesoutheast' },
  'sw-resize': { dir: 'resizesouthwest' },
};

const ART_VERSION = 2;

const MAC_SHADOW = { y: 1, blur: 2, alpha: 0.45 };

const dataUrl = (file: string, type: string) => `data:${type};base64,${fs.readFileSync(file).toString('base64')}`;

function macosArt(): ArtSet | undefined {
  if (process.platform !== 'darwin' || !fs.existsSync(HISERVICES)) return undefined;
  const build = execFileSync('sw_vers', ['-buildVersion'], { encoding: 'utf8' }).trim();
  const dir = path.join(os.homedir(), '.take', 'cursors', `macos-${build}-v${ART_VERSION}`);
  const manifest = path.join(dir, 'cursors.json');
  if (!fs.existsSync(manifest)) {
    fs.mkdirSync(dir, { recursive: true });
    const jobs: { name: string; ns?: string; pdf?: string }[] = [];
    const plists: Record<string, string> = {};
    for (const [name, where] of Object.entries(MACOS)) {
      if ('ns' in where) jobs.push({ name, ns: where.ns });
      else {
        const folder = [path.join(HISERVICES, 'macos27', where.dir), path.join(HISERVICES, where.dir)].find((d) => fs.existsSync(path.join(d, 'cursor.pdf')));
        if (!folder) continue;
        jobs.push({ name, pdf: path.join(folder, 'cursor.pdf') });
        plists[name] = path.join(folder, 'info.plist');
      }
    }
    const script = fileURLToPath(new URL('./macos-cursors.js', import.meta.url));
    const drawn: { name: string; file: string; size: [number, number]; hotspot?: [number, number] }[] =
      JSON.parse(execFileSync('osascript', ['-l', 'JavaScript', script, dir, JSON.stringify(jobs)], { encoding: 'utf8' }));
    const entries = drawn.map((d) => {
      const info = plists[d.name] ? JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', plists[d.name]], { encoding: 'utf8' })) : {};
      const hotspot = d.hotspot ?? [info.hotx ?? 0, info.hoty ?? 0];
      const shadow = info.shadowcolor ? { y: -(info.shadowoffsety ?? -1), blur: info.blur ?? 2, alpha: info.shadowcolor[3] ?? 0.45 } : MAC_SHADOW;
      const steps = info.frames ?? 1;
      const spin = steps > 1 ? { spin: { steps, every: frames(info.delay * 1000) } } : {};
      return [d.name, { file: path.basename(d.file), size: [d.size[0], d.size[1] / steps], hotspot, shadow, ...spin }];
    });
    fs.writeFileSync(manifest, JSON.stringify(Object.fromEntries(entries), null, 1));
  }
  const list: Record<string, Omit<CursorArt, 'src'> & { file: string }> = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (!list.default) return undefined;
  return Object.fromEntries(Object.entries(list).map(([name, { file, ...art }]) => [name, { ...art, src: dataUrl(path.join(dir, file), 'image/png') }])) as ArtSet;
}

function themeArt(theme: Theme, themeDir: string): ArtSet {
  const s = theme.cursor.size / 30;
  const art = (shape: 'arrow' | 'hand' | 'text'): CursorArt => {
    const c = theme.cursor.shapes[shape];
    return { src: dataUrl(path.join(themeDir, c.file), 'image/svg+xml'), size: [theme.cursor.size, theme.cursor.size], hotspot: [c.hotspot[0] * s, c.hotspot[1] * s], shadow: { y: 1, blur: 2, alpha: 0.25 } };
  };
  return { default: art('arrow'), pointer: art('hand'), text: art('text') };
}

let cached: ArtSet | undefined;
let failed: string | undefined;

export const cursorArtNote = () => failed && `the Mac's own cursors couldn't be drawn, so the video has the theme's cursor instead: ${failed}`;

export function cursorArt(theme: Theme, themeDir: string): ArtSet {
  if (theme.cursor.art === 'system') {
    try {
      cached ??= macosArt();
    } catch (e) {
      failed = (e as Error).message.split('\n')[0];
    }
    if (cached) return cached;
  }
  return themeArt(theme, themeDir);
}
