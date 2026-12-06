import type { EventLog } from '../drivers/web/events.ts';

export const KEY_SHOW = 42;
const KEY_FADE = 10;

const GLYPH: Record<string, string> = {
  Meta: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧', Enter: '↩', Escape: 'esc', Tab: '⇥',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: '⌫', Delete: '⌦', Space: '␣',
};

export function shortcutLabels(key: string): string[] | null {
  if (!key.includes('+')) return null;
  const parts = key === '+' ? ['+'] : key.split(/\+(?!$)/);
  if (parts.length < 2) return null;
  return parts.map((part) => GLYPH[part] ?? ([...part].length === 1 ? part.toUpperCase() : part));
}

export function keysAt(log: EventLog, f: number): { labels: string[]; opacity: number } | null {
  if (f >= log.frames) return null;
  let hit: { frame: number; key: string } | undefined;
  for (const e of log.events) {
    if (e.type !== 'key' || e.frame > f || f >= e.frame + KEY_SHOW) continue;
    if (!shortcutLabels(e.key)) continue;
    hit = e;
  }
  if (!hit) return null;
  const labels = shortcutLabels(hit.key);
  if (!labels) return null;
  const age = f - hit.frame;
  const opacity = age < KEY_SHOW - KEY_FADE ? 1 : (KEY_SHOW - age) / KEY_FADE;
  return { labels, opacity };
}
