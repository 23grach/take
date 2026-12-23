import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULTS, type Frame, type Take } from '../take/format.ts';
import { PLAIN_PHONE_SCALE, phonePage } from '../take/phone-geometry.ts';
import type { FocusLook } from '../drivers/web/focus.ts';
import { themeFor, windowProblem, type Theme } from './stage.ts';
import type { PhoneTheme } from './phone.ts';
import type { GlassLook } from './glass.ts';

const THEMES = fileURLToPath(new URL('../../themes/', import.meta.url));

const themeNames = () => fs.readdirSync(THEMES).filter((d) => fs.existsSync(path.join(THEMES, d, 'tokens.json'))).sort();

export function themeProblem(name: string): string | undefined {
  if (!themeNames().includes(name)) return `there's no theme "${name}". Themes: ${themeNames().join(', ')}`;
  return undefined;
}

export function loadTheme(name = DEFAULTS.theme): { theme: Theme; dir: string } {
  const dir = path.join(THEMES, name);
  const problem = themeProblem(name);
  if (problem) throw new Error(problem);
  const theme: Theme = JSON.parse(fs.readFileSync(path.join(dir, 'tokens.json'), 'utf8'));
  if (theme.frame === 'safari' ? !theme.window || !theme.glass : theme.frame !== 'plain') throw new Error(`the "${name}" theme needs "frame": "safari" with a "window" and a "glass", or "frame": "plain" (themes/${name}/tokens.json)`);
  return { theme, dir };
}

export function focusLook(name: string): { light: FocusLook; dark: FocusLook } {
  const { theme } = loadTheme(name);
  const light = theme.focus;
  const dark = themeFor(theme, 'dark').focus;
  if (!light || !dark) throw new Error(`the "${name}" theme has no look for component videos; use the default theme`);
  return { light, dark };
}

export function phoneLook(name: string): { phone: PhoneTheme; glass: GlassLook; dir: string; frame: Frame } {
  const own = loadTheme(name);
  const { theme, dir } = own.theme.phone && own.theme.glass ? own : loadTheme(DEFAULTS.theme);
  return { phone: theme.phone!, glass: theme.glass!, dir, frame: own.theme.frame };
}

export function narrowProblem({ theme, target }: Take): string | undefined {
  if (target.device === 'phone' || target.focus) return undefined;
  return windowProblem(loadTheme(theme).theme, target.viewport);
}

export function lookedAs(take: Take, name = take.theme): Take {
  const looked = { ...take, theme: name };
  if (themeProblem(name)) return looked;
  const { frame } = loadTheme(name).theme;
  if (take.target.device !== 'phone' || frame === 'safari') return { ...looked, target: { ...take.target, frame } };
  return { ...looked, target: { ...take.target, viewport: phonePage(false), scale: PLAIN_PHONE_SCALE, frame } };
}
