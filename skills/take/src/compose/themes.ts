import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPEARANCES, DEFAULTS, type Frame } from '../take/format.ts';
import type { FocusLook } from '../drivers/web/focus.ts';
import { themeFor, type Theme } from './stage.ts';
import { atResolution } from './video-size.ts';
import type { PhoneTheme } from './phone.ts';
import type { GlassLook } from './glass.ts';
import { PlainError } from '../setup-error.ts';

const THEMES = fileURLToPath(new URL('../../themes/', import.meta.url));

const themeNames = () => fs.readdirSync(THEMES).filter((d) => fs.existsSync(path.join(THEMES, d, 'tokens.json'))).sort();

export function loadTheme(name = DEFAULTS.theme, resolution?: [number, number]): { theme: Theme; dir: string } {
  const dir = path.join(THEMES, name);
  if (!themeNames().includes(name)) {
    const mode = APPEARANCES.find((appearance) => appearance === name);
    throw new PlainError(`there's no theme "${name}"${mode ? `: ${mode} is set in the take, with "target": { "appearance": "${mode}" }` : ''}. Themes: ${themeNames().join(', ')}`);
  }
  const theme: Theme = JSON.parse(fs.readFileSync(path.join(dir, 'tokens.json'), 'utf8'));
  if (theme.frame === 'safari' ? !theme.window || !theme.glass : theme.frame !== 'plain') throw new PlainError(`the "${name}" theme needs "frame": "safari" with a "window" and a "glass", or "frame": "plain" (themes/${name}/tokens.json)`);
  return { theme: { ...theme, stage: { ...theme.stage, ...atResolution(theme.stage, resolution) } }, dir };
}

export function focusLook(name: string, resolution?: [number, number]): { light: FocusLook; dark: FocusLook } {
  const { theme } = loadTheme(name);
  const light = theme.focus;
  const dark = themeFor(theme, 'dark').focus;
  if (!light || !dark) throw new PlainError(`the "${name}" theme has no look for component videos; use the default theme`);
  const stage = atResolution({ size: light.size, output: light.size }, resolution);
  return { light: { ...light, ...stage }, dark: { ...dark, ...stage } };
}

export function phoneLook(name: string): { phone: PhoneTheme; glass: GlassLook; dir: string; frame: Frame } {
  const own = loadTheme(name);
  const { theme, dir } = own.theme.phone && own.theme.glass ? own : loadTheme(DEFAULTS.theme);
  return { phone: theme.phone!, glass: theme.glass!, dir, frame: own.theme.frame };
}
