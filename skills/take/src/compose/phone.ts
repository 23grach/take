import type { Event, EventLog, PageTop } from '../drivers/web/events.ts';
import { ease, frames } from '../drivers/web/pacing.ts';
import { PHONE, phonePage } from '../take/format.ts';
import type { Theme } from './stage.ts';

type Colors = Record<string, string>;

export interface PhoneTheme {
  art: string;
  artSize: [number, number];
  screen: [number, number, number, number];
  screenRadius: number;
  shadow: string;
  statusBar: { time: string; font: string; wifi: string; battery: string };
  ink: InkRule;
  edge: { blur: number; full: number; depth: number; steps: number };
  safari: { font: string; pillFont: string; pillPadding: number };
  glass: GlassLook;
  keyboard: { pressFrames: number; lead: number; blur: number; letterFont: string; labelFont: string; languageFont: string; calloutFont: string };
  icons: Record<string, string>;
  light: Colors;
  dark: Colors;
  finger: { size: number; lead: number; lift: number; from: number; liftTo: number; fill: string; border: string; shadow: string };
}

interface GlassTone {
  gain: number;
  bend: number;
  chroma: number;
  over: string;
  fill: string[];
  ring: { width: number; top: string; side: string };
  specular: { width: number; color: string; reach: number };
}

interface GlassLook {
  blur: number;
  bevel: number;
  curve: number;
  light: GlassTone;
  dark: GlassTone;
}

const channels = (color: string): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const [r, g, b, a = '1'] = color.match(/[\d.]+/g) ?? [];
  return [Number(r), Number(g), Number(b), Number(a)];
};
const colorLuma = (color: string) => { const [r, g, b] = channels(color); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const alpha = (color: string) => channels(color)[3];

export function glassTone({ gain, bend, chroma, over, fill, ring, specular }: GlassTone) {
  const stops = fill.map((stop) => [parseFloat(stop.slice(stop.lastIndexOf(' ') + 1)) / 100, colorLuma(stop.slice(0, stop.lastIndexOf(' ')))]);
  const seen = gain * colorLuma(over) + bend * colorLuma(over) ** 2;
  return {
    gain, bend, chroma,
    glow: stops.map(([at, g]) => [at, g - seen]),
    ring: { width: ring.width, top: alpha(ring.top), side: alpha(ring.side) },
    specular: { width: specular.width, strength: alpha(specular.color), reach: specular.reach },
  };
}

export interface PhoneLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  screenLeft: number;
  screenTop: number;
  screenWidth: number;
  screenHeight: number;
  screenRadius: number;
  contentLeft: number;
  contentTop: number;
  k: number;
  pageTop: number;
}

export function phoneLayout(theme: Theme, phone: PhoneTheme, page: [number, number]): PhoneLayout {
  const [W, H] = theme.stage.size;
  const P = theme.stage.padding;
  const [artWidth, artHeight] = phone.artSize;
  const s = Math.min((W - 2 * P) / artWidth, (H - 2 * P) / artHeight);
  const [width, height] = [artWidth * s, artHeight * s];
  const [left, top] = [Math.round((W - width) / 2), Math.round((H - height) / 2)];
  const [x, y, w, h] = phone.screen;
  const k = (w * s) / page[0];
  const [screenLeft, screenTop, screenWidth, screenHeight] = [left + x * s, top + y * s, w * s, h * s];
  const contentTop = screenTop + PHONE.pageTop * k;
  return {
    left, top, width, height,
    screenLeft, screenTop, screenWidth, screenHeight, screenRadius: phone.screenRadius * s,
    contentLeft: screenLeft, contentTop, k,
    pageTop: PHONE.pageTop,
  };
}

export function chinAt(log: EventLog, f: number): { color: string; opacity: number } | null {
  const fade = frames(PHONE.chinFade);
  let [color, gone] = [null as string | null, Infinity];
  for (const [frame, next] of log.chins ?? []) {
    if (frame > f) break;
    if (!next && color) gone = frame;
    if (next) [color, gone] = [next, Infinity];
  }
  if (!color) return null;
  const opacity = 1 - (f - gone + 1) / (fade + 1);
  return opacity > 0 ? { color, opacity: Math.min(1, opacity) } : null;
}

export function pageTops(changes: readonly [number, PageTop][], count: number): PageTop[] {
  const tops: PageTop[] = [];
  for (let f = 0, i = 0; f < count; f++) {
    while (i + 1 < changes.length && changes[i + 1][0] <= f) i++;
    tops.push(changes[i][1]);
  }
  return tops;
}

type Rows = { top: number; height: number };
type BandPiece = Rows & ({ color: string } | { frame: number; row: number });
interface Band {
  pieces: BandPiece[];
}

function furthest(f: number, rows: (g: number) => number | undefined, all: number): number | undefined {
  let [best, most] = [undefined as number | undefined, -Infinity];
  for (let g = f - 1; g >= 0 && most < all; g--) {
    const end = rows(g);
    if (end !== undefined && end > most) [best, most] = [g, end];
  }
  return best;
}

export function bandAt(tops: readonly PageTop[], f: number): Band {
  const [height, pageHeight] = [PHONE.pageTop, phonePage()[1]];
  const now = tops[f];
  if (now.cover) return { pieces: [{ top: 0, height, color: now.cover }] };
  const pieces: BandPiece[] = [];
  const add = (piece: BandPiece) => {
    const last = pieces.at(-1);
    if (last && 'color' in last && 'color' in piece && last.color === piece.color) last.height += piece.height;
    else pieces.push(piece);
  };
  const docTop = now.scrollY - height;
  const filmed = (g: number): [number, number] => [tops[g].scrollY + tops[g].depth - docTop, tops[g].scrollY + pageHeight - docTop];
  const shows = (g: number, y: number) => {
    const [lo, hi] = filmed(g);
    return lo <= y && y < hi && tops[g].inner === now.inner && tops[g].scrollHeight === now.scrollHeight;
  };
  const rest = tops.slice(0, f + 1).findLast((t) => t.scrollY <= 0)?.color ?? now.color;
  const above = Math.min(height, Math.max(0, -docTop));
  if (above > 0) add({ top: 0, height: above, color: rest });
  for (let y = above; y < height;) {
    const g = furthest(f, (g) => (shows(g, y) ? filmed(g)[1] : undefined), height);
    const end = g === undefined ? Math.min(height, Math.floor(y) + 1) : Math.min(height, filmed(g)[1]);
    add(g === undefined ? { top: y, height: end - y, color: now.color } : { top: y, height: end - y, frame: g, row: docTop + y - tops[g].scrollY });
    y = end;
  }
  return { pieces };
}

interface Finger {
  x: number;
  y: number;
  opacity: number;
  scale: number;
}

const easeOut = (t: number) => 1 - (1 - t) ** 3;

export function fingerAt(log: EventLog, finger: PhoneTheme['finger'], f: number): Finger | null {
  const { lead, lift, from, liftTo } = finger;
  const touches = log.events.filter((e): e is Extract<Event, { type: 'down' | 'up' }> => e.type === 'down' || e.type === 'up');
  let strongest: Finger | null = null;
  for (const [i, down] of touches.entries()) {
    if (down.type !== 'down') continue;
    const up = touches[i + 1]?.type === 'up' ? touches[i + 1] : undefined;
    const upFrame = up?.frame ?? Infinity;
    let c: Finger | null = null;
    if (f >= down.frame - lead && f < down.frame) {
      const q = easeOut((f - down.frame + lead + 1) / (lead + 1));
      c = { x: down.x, y: down.y, opacity: q, scale: from + (1 - from) * q };
    } else if (f >= down.frame && f < upFrame) {
      const [x, y] = log.pointer[Math.min(f, log.pointer.length - 1)];
      c = { x, y, opacity: 1, scale: 1 };
    } else if (up && f >= upFrame && f < upFrame + lift) {
      const r = (f - upFrame + 1) / lift;
      c = { x: up.x, y: up.y, opacity: 1 - ease(r), scale: 1 + (liftTo - 1) * easeOut(r) };
    }
    if (c && c.opacity > 0 && (!strongest || c.opacity > strongest.opacity)) strongest = c;
  }
  return strongest;
}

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

interface InkRule {
  toDark: number;
  toLight: number;
  fade: number;
}

export interface Ink {
  dark: boolean;
  amount: number;
}

export function nextInk(ink: Ink | undefined, luma: number, rule: InkRule): Ink {
  const dark = !ink ? luma < (rule.toDark + rule.toLight) / 2 : ink.dark ? luma <= rule.toLight : luma < rule.toDark;
  if (!ink) return { dark, amount: dark ? 1 : 0 };
  const step = 1 / Math.max(1, rule.fade);
  return { dark, amount: dark ? Math.min(1, ink.amount + step) : Math.max(0, ink.amount - step) };
}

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

export const KEYBOARD_SLIDE = frames(PHONE.keyboard.slide);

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

export interface SafariBar {
  fold: number;
  folded: boolean;
  scrollY: number;
  driven: boolean;
  ended: boolean;
  slide: { from: number; to: number; at: number; n: number } | null;
}

interface SafariFrame {
  frame: number;
  scrollY: number;
  scrollHeight: number;
  touching: boolean;
  swiping: boolean;
}

export const SAFARI_BAR_OPEN: SafariBar = { fold: 0, folded: false, scrollY: 0, driven: false, ended: false, slide: null };

export function nextSafariBar(bar: SafariBar, now: SafariFrame): SafariBar {
  const { follow, unfold, commit, settle, spring } = PHONE.fold;
  const dy = now.scrollY - bar.scrollY;
  const driven = now.touching || now.swiping || (bar.driven && dy !== 0);
  const atEnd = now.scrollY > 0 && now.scrollY + safariInnerHeight(bar.fold) >= now.scrollHeight - 2;
  const ended = atEnd || (bar.ended && dy >= 0);
  let { fold, folded, slide } = bar;
  const settleTo = (to: boolean, ms = settle) => {
    folded = to;
    slide = { from: fold, to: +to, at: now.frame, n: frames(ms) };
  };
  const against = (s: NonNullable<SafariBar['slide']>) => Math.sign(dy) !== Math.sign(s.to - s.from);
  if (ended) {
    if (folded || (fold > 0 && !slide)) settleTo(false);
  } else if (driven && dy && (!slide || against(slide))) {
    slide = null;
    fold = Math.min(1, Math.max(0, fold + dy / (folded ? unfold : follow)));
    if (!folded && fold >= commit) settleTo(true);
    else if (folded && fold <= 1 - commit) settleTo(false);
  } else if (!driven && !slide && fold !== +folded) settleTo(folded, spring);
  if (slide) {
    const t = (now.frame - slide.at + 1) / slide.n;
    fold = t >= 1 ? slide.to : slide.from + (slide.to - slide.from) * easeOut(t);
    if (t >= 1) slide = null;
  }
  return { fold, folded, scrollY: now.scrollY, driven, ended, slide };
}

export const safariInnerHeight = (fold: number) => Math.round(PHONE.innerHeight.open + (PHONE.innerHeight.folded - PHONE.innerHeight.open) * fold);

export function safariAt(log: EventLog, f: number, loop: number): number {
  const foldAt = (g: number) => log.folds?.findLast(([frame]) => frame <= g)?.[1] ?? 0;
  const end = foldAt(Math.min(f, log.frames - 1));
  return end + (foldAt(0) - end) * loop;
}
