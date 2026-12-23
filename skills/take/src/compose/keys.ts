import type { EventLog } from '../drivers/web/events.ts';

export const KEY_SHOW = 42;
const KEY_FADE = 10;

const MODIFIERS = ['Control', 'Alt', 'Shift', 'Meta'];

const GLYPH: Record<string, string> = {
  Meta: '⌘', Control: '⌃', Alt: '⌥', Shift: '⇧', Enter: '↩', Escape: 'esc', Tab: '⇥',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backspace: '⌫', Delete: '⌦', Space: '␣',
  Comma: ',', Period: '.', Slash: '/', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`',
};

const onTheMac = (key: string) => (key === 'ControlOrMeta' ? 'Meta' : key.replace(/^(Control|Alt|Shift|Meta)(Left|Right)$/, '$1').replace(/^(Key|Digit)(?=.$)/, ''));

export function shortcutLabels(key: string): string[] | null {
  if (!key.includes('+')) return null;
  const parts = key.split(/\+(?!$)/).map(onTheMac);
  if (parts.length < 2) return null;
  const held = MODIFIERS.filter((key) => parts.includes(key));
  return [...held, ...parts.filter((part) => !MODIFIERS.includes(part))].map((part) => GLYPH[part] ?? ([...part].length === 1 ? part.toUpperCase() : part));
}

export function keysAt(log: EventLog, f: number): { labels: string[]; opacity: number } | null {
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
