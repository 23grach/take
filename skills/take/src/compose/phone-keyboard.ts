import { keyboardOpening, type Event, type EventLog, type KeyboardField, type KeyboardLanguage, type KeyboardUp } from '../drivers/web/events.ts';
import { ease, KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import { keyboardRise } from '../take/phone-geometry.ts';
import type { PhoneTheme } from './phone.ts';

function glide(changes: readonly (readonly [number, number, true?])[], f: number, n: number): number {
  let [from, to, at] = [0, 0, -Infinity];
  const value = (g: number) => from + (to - from) * ease(Math.min(1, Math.max(0, (g - at + 1) / n)));
  for (const [frame, target, atOnce] of changes) {
    if (frame > f) break;
    if (atOnce) [from, to, at] = [target, target, frame];
    else if (target !== to) [from, to, at] = [value(frame - 1), target, frame];
  }
  return value(f);
}

const toggled = (changes: [number, boolean][], f: number, n: number) => glide(changes.map(([frame, on]) => [frame, on ? 1 : 0]), f, n);

type LetterLayout = 'letters' | 'russian' | 'german' | 'french' | 'spanish';
type KeyboardLayout = LetterLayout | 'numbers' | 'symbols' | 'pad' | 'padSymbols';
type BottomRow = 'plain' | 'wide' | 'email' | 'url' | 'search';
type Keys = KeyboardField['keys'];

export const LETTERS: Record<KeyboardLanguage, LetterLayout> = { en: 'letters', ru: 'russian', de: 'german', fr: 'french', es: 'spanish' };

export const PAGES = {
  letters: ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'],
  russian: ['йцукенгшщзх', 'фывапролджэ', 'ячсмитьбю'],
  german: ['qwertzuiopü', 'asdfghjklöä', 'yxcvbnm'],
  french: ['azertyuiop', 'qsdfghjklm', 'wxcvbn’'],
  spanish: ['qwertyuiop', 'asdfghjklñ', 'zxcvbnm'],
  numbers: ['1234567890', '-/:;()$&@”', '.,?!’'],
  symbols: ['[]{}#%^*+=', '_\\|~<>€£¥•', '.,?!’'],
};
const BOTTOM_ROW_KEYS: Record<BottomRow, string> = { plain: '', wide: '', email: '@.', url: './', search: '.' };
const PAD_KEYS: Partial<Record<Keys, Partial<Record<KeyboardLayout, string>>>> = {
  digits: { pad: '1234567890' },
  decimal: { pad: '1234567890.' },
  phone: { pad: '1234567890', padSymbols: '*#+' },
};
const NAMED: Record<string, string> = { ' ': 'space', Space: 'space', Enter: 'return', '\n': 'return', Backspace: 'delete' };
const SAME_KEY: Record<string, string> = { ё: 'е', ß: 's', œ: 'o', æ: 'a', '"': '”', '“': '”', "'": '’', '‘': '’' };
const isLetter = (char: string) => /\p{L}/u.test(char);

function bottomRow(keys: Keys, layout: KeyboardLayout): BottomRow {
  if (keys === 'number' || keys === 'password') return 'wide';
  if (keys === 'search') return 'search';
  return (keys === 'email' || keys === 'url') && layout !== 'russian' && layout !== 'numbers' && layout !== 'symbols' ? keys : 'plain';
}

function layoutsWith(char: string, keys: Keys, language: KeyboardLanguage): KeyboardLayout[] {
  const pad = PAD_KEYS[keys];
  if (pad) return (Object.keys(pad) as KeyboardLayout[]).filter((layout) => pad[layout]!.includes(char));
  return [LETTERS[language], 'numbers' as const, 'symbols' as const].filter((layout) => (PAGES[layout].join('') + BOTTOM_ROW_KEYS[bottomRow(keys, layout)]).includes(char));
}

function firstLayout(keys: Keys, language: KeyboardLanguage): KeyboardLayout {
  if (PAD_KEYS[keys]) return 'pad';
  if (keys === 'number') return 'numbers';
  return LETTERS[language];
}

interface Tap {
  frame: number;
  key: string | null;
  on: KeyboardLayout;
  then: KeyboardLayout;
  shift?: boolean;
}

function tapsOf(typed: { frame: number; key: string }[], fieldAt: (f: number) => KeyboardUp, languageAt: (f: number) => KeyboardLanguage): Tap[] {
  const taps: Tap[] = [];
  for (const { frame, key } of typed) {
    const { keys, since } = fieldAt(frame);
    const language = languageAt(frame);
    const first = firstLayout(keys, language);
    const now = taps.findLast((t) => t.frame >= since)?.then ?? first;
    const typedKey = SAME_KEY[key.toLowerCase()] ?? key.toLowerCase();
    const char = layoutsWith(typedKey, keys, language).length ? typedKey : typedKey.normalize('NFD')[0];
    if (NAMED[key]) taps.push({ frame, key: NAMED[key], on: now, then: key === ' ' || key === 'Space' ? first : now });
    else {
      const layouts = layoutsWith(char, keys, language);
      const on = layouts.includes(now) ? now : layouts[0] ?? now;
      taps.push({ frame, key: layouts.length ? char : null, on, then: on, ...(isLetter(char) ? { shift: key !== key.toLowerCase() } : {}) });
    }
  }
  return taps;
}

interface KeyboardFrame extends Omit<KeyboardUp, 'since'> {
  up: number;
  opacity: number;
  rise: number;
  layout: KeyboardLayout;
  bottom: BottomRow;
  language: KeyboardLanguage;
  pressed: string | null;
}

const NO_FIELD: KeyboardUp = { since: 0, lift: 0, keys: 'text', passwords: false, enter: 'return', shift: true, autofill: false, previous: false, next: false };

export const pageLiftAt = (log: EventLog, f: number) => glide((log.keyboard ?? []).map(([frame, open]) => [frame, open?.lift ?? 0, open?.atOnce]), f, KEYBOARD_SLIDE);

export function keyboardAt(log: EventLog, look: PhoneTheme['keyboard'], f: number, loop: number): KeyboardFrame {
  const changes = log.keyboard ?? [];
  const at = (g: number) => ({
    up: toggled(changes.map(([frame, open]) => [frame, !!open]), g, KEYBOARD_SLIDE),
    lift: pageLiftAt(log, g),
  });
  const g = Math.min(f, log.frames - 1);
  const end = at(g);
  const start = loop > 0 ? at(0) : end;
  const shown = (s: { up: number }) => (s.up > 0 ? 1 : 0);
  const i = Math.max(0, keyboardOpening(changes, g + look.lead));
  const closes = changes.findIndex(([, up], j) => j > i && !up);
  const fields = changes.slice(i, closes < 0 ? undefined : closes).map(([frame, up]): [number, KeyboardUp] => [frame, up!]);
  const [opened, closed] = [fields[0]?.[0] ?? Infinity, changes[closes]?.[0] ?? Infinity];
  const fieldAt = (h: number) => (fields.findLast(([frame]) => frame <= h) ?? fields[0])?.[1] ?? NO_FIELD;
  const typed = log.events.filter((e): e is Extract<Event, { type: 'key' }> => e.type === 'key' && e.frame >= opened && e.frame < closed);
  const letters = typed.filter((e) => e.key.length === 1 && isLetter(e.key));
  const languageAt = (h: number): KeyboardLanguage => {
    const site = fieldAt(h).language ?? 'en';
    const letter = (letters.findLast((e) => e.frame <= h) ?? letters[0])?.key;
    if (letter === undefined) return site;
    return /[а-яё]/i.test(letter) ? 'ru' : site === 'ru' ? 'en' : site;
  };
  const taps = tapsOf(typed, fieldAt, languageAt);
  const { since, ...field } = fieldAt(g);
  const last = taps.findLast((t) => t.frame <= g && t.frame >= since);
  const coming = taps.find((t) => t.frame > g && t.frame - look.lead <= g && t.key !== null);
  const pressed = last && last.key !== null && g < last.frame + look.pressFrames ? last : undefined;
  const language = languageAt(coming?.frame ?? g);
  const layout = pressed?.on ?? coming?.on ?? last?.then ?? firstLayout(field.keys, language);
  return {
    ...field,
    up: Math.max(end.up, start.up),
    opacity: shown(end) + (shown(start) - shown(end)) * loop,
    lift: end.lift + (start.lift - end.lift) * loop,
    rise: keyboardRise(field),
    layout,
    bottom: bottomRow(field.keys, layout),
    language,
    shift: pressed?.shift ?? coming?.shift ?? field.shift,
    pressed: pressed?.key ?? null,
  };
}
