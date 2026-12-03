import type { Event, EventLog } from '../drivers/web/events.ts';
import { ease, KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import type { PhoneTheme } from './phone.ts';

function glide(changes: readonly (readonly [number, number])[], f: number, n: number): number {
  let [from, to, at] = [0, 0, -Infinity];
  const value = (g: number) => from + (to - from) * ease(Math.min(1, Math.max(0, (g - at + 1) / n)));
  for (const [frame, target] of changes) {
    if (frame > f) break;
    [from, to, at] = [value(frame - 1), target, frame];
  }
  return value(f);
}

const toggled = (changes: [number, boolean][], f: number, n: number) => glide(changes.map(([frame, on]) => [frame, on ? 1 : 0]), f, n);

export type KeyboardLayout = 'letters' | 'russian' | 'numbers';
type KeyboardLanguage = 'en' | 'ru';
export const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
export const RUSSIAN = ['йцукенгшщзх', 'фывапролджэ', 'ячсмитьбю'];
export const NUMBERS = ['1234567890', '-/:;()$&@"', ".,?!'"];
const ON_NUMBERS = new Set([...NUMBERS.join('')]);
const NAMED: Record<string, string> = { ' ': 'space', Enter: 'return', Backspace: 'delete' };

interface Key {
  key: string;
  layout: KeyboardLayout | null;
  shift: boolean;
  callout: boolean;
}

function keyFor(key: string): Key | null {
  if (NAMED[key]) return { key: NAMED[key], layout: null, shift: false, callout: false };
  const lower = key.toLowerCase();
  const shift = key !== lower;
  if (/^[a-z]$/.test(lower)) return { key: lower, layout: 'letters', shift, callout: true };
  if (/^[а-яё]$/.test(lower)) return { key: lower === 'ё' ? 'е' : lower, layout: 'russian', shift, callout: true };
  if (ON_NUMBERS.has(key)) return { key, layout: 'numbers', shift: false, callout: true };
  return null;
}

interface KeyboardFrame {
  up: number;
  opacity: number;
  lift: number;
  layout: KeyboardLayout;
  language: KeyboardLanguage;
  shift: boolean;
  pressed: string | null;
  callout: boolean;
  previous: boolean;
  next: boolean;
}

export function keyboardAt(log: EventLog, look: PhoneTheme['keyboard'], f: number, loop: number): KeyboardFrame {
  const changes = log.keyboard ?? [];
  const at = (g: number) => ({
    up: toggled(changes.map(([frame, open]) => [frame, !!open]), g, KEYBOARD_SLIDE),
    lift: glide(changes.map(([frame, open]) => [frame, open?.lift ?? 0]), g, KEYBOARD_SLIDE),
  });
  const g = Math.min(f, log.frames - 1);
  const end = at(g);
  const start = loop > 0 ? at(0) : end;
  const shown = (s: { up: number }) => (s.up > 0 ? 1 : 0);
  const i = changes.findLastIndex(([frame, up], j) => frame <= g + look.lead && up && !changes[j - 1]?.[1]);
  const [opened, closed] = i < 0 ? [Infinity, Infinity] : [changes[i][0], changes.slice(i).find(([, up]) => !up)?.[0] ?? Infinity];
  const session = log.events
    .filter((e): e is Extract<Event, { type: 'key' }> => e.type === 'key' && e.frame >= opened && e.frame < closed)
    .map((e) => ({ frame: e.frame, typed: e.key, ...keyFor(e.key) }));
  const typed = session.filter((e) => e.frame <= g);
  const next = session.find((e) => e.frame > g && e.key !== undefined);
  const pressed = typed.findLast((e) => g < e.frame + look.pressFrames && e.key !== undefined);
  const coming = next && next.frame - look.lead <= g ? next : undefined;
  const lettered = (e?: { layout?: KeyboardLayout | null }) => e?.layout === 'letters' || e?.layout === 'russian';
  const language = (typed.findLast(lettered) ?? session.find(lettered))?.layout === 'russian' ? 'ru' : 'en';
  const text = typed.map((e) => (e.typed.length === 1 ? e.typed : ' ')).join('');
  const sentence = text === '' || /[.!?]\s$/.test(text);
  const shift = pressed ? !!pressed.shift : (coming?.shift ?? false) || (sentence && (!next || (lettered(next) && !!next.shift)));
  const mode = pressed?.layout ?? coming?.layout;
  const arrows = changes.findLast(([frame, up]) => frame <= g && up)?.[1];
  return {
    up: Math.max(end.up, start.up),
    opacity: shown(end) + (shown(start) - shown(end)) * loop,
    lift: end.lift + (start.lift - end.lift) * loop,
    layout: mode === 'numbers' ? 'numbers' : language === 'ru' ? 'russian' : 'letters',
    language,
    shift,
    pressed: pressed?.key ?? null,
    callout: pressed?.callout ?? false,
    previous: arrows?.previous ?? true,
    next: arrows?.next ?? true,
  };
}
