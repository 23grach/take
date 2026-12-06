import type { CDPSession, Page } from 'playwright';
import { PHONE } from '../../take/phone-geometry.ts';
import { keyboardOpening, type Box, type KeyboardUp, type PageTop } from './events.ts';
import { fits, type Span } from './geometry.ts';
import { pageChin } from './page-chin.ts';
import { pageTop } from './page-top.ts';
import { KEYBOARD_SLIDE, ease } from './pacing.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight, type SafariBar } from './safari-bar.ts';
import { resizeSafariWindow, safariUnitsSettled } from './safari-window.ts';

export interface PhoneTrack {
  glass: CDPSession;
  safari: boolean;
  keys: boolean;
  room: number;
  keyboardDisagrees: number;
  reachLift: number | null;
  scrolledForField: number;
  innerHeight: number;
  keyboard: [number, KeyboardUp | null][];
  tops: [number, PageTop][];
  chins: [number, string | null][];
  bar: SafariBar;
  folds: [number, number][];
}

export const phoneTrack = (glass: CDPSession, { safari, keys }: { safari: boolean; keys: boolean }): PhoneTrack => ({
  glass,
  safari,
  keys,
  room: safari ? PHONE.keyboard.top - PHONE.pageTop : PHONE.keyboard.accessory,
  keyboardDisagrees: 0,
  reachLift: null,
  scrolledForField: 0,
  innerHeight: safari ? PHONE.innerHeight.open : PHONE.screen[1],
  keyboard: [],
  tops: [],
  chins: [],
  bar: SAFARI_BAR_OPEN,
  folds: [],
});

const KEYBOARD_DEBOUNCE = 2;

interface FocusedField {
  span: Span;
  previous: boolean;
  next: boolean;
}

export function focusedField(): FocusedField | null {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el) return null;
  const notText = ['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden'];
  const takesText = (e: Element) =>
    e instanceof HTMLElement && ((e.isContentEditable && !e.parentElement?.isContentEditable) || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !notText.includes((e as HTMLInputElement).type)));
  if (!takesText(el)) return null;
  const stop = (e: Element) => (takesText(e) || e.tagName === 'SELECT') && !(e as HTMLInputElement).disabled && !(e as HTMLInputElement).readOnly && e.getClientRects().length > 0;
  const stops: Element[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const e of root.querySelectorAll('*')) {
      if (stop(e)) stops.push(e);
      if (e.shadowRoot) walk(e.shadowRoot);
    }
  };
  walk(document);
  const i = stops.indexOf(el);
  const r = el.getBoundingClientRect();
  return { span: [r.top, r.bottom], previous: i !== 0, next: i !== stops.length - 1 };
}

function keyboardLift(room: number, field: Span): number {
  return Math.round(Math.min(room, Math.max(0, field[1] + PHONE.keyboard.clearance - room)));
}

interface Centring {
  aboveKeyboard: number;
  scrolled: number;
  progress: number;
}

function centreFocusedField({ aboveKeyboard, scrolled, progress }: Centring): { moved: number; lift: number } {
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el) return { moved: 0, lift: 0 };
  const r = el.getBoundingClientRect();
  const root = document.scrollingElement!;
  const chain: Element[] = [];
  let [up, down, pinned] = [0, 0, false];
  for (let e = el.parentElement; e && e !== root && e !== document.body && !pinned; e = e.parentElement) {
    const style = getComputedStyle(e);
    pinned = style.position === 'fixed';
    if (!/(auto|scroll|overlay)/.test(style.overflowY) || e.scrollHeight <= e.clientHeight) continue;
    chain.push(e);
    up += e.scrollTop;
    down += e.scrollHeight - e.clientHeight - e.scrollTop;
  }
  if (!pinned) {
    chain.push(root);
    [up, down] = [up + root.scrollTop, down + root.scrollHeight - root.clientHeight - root.scrollTop];
  }
  const bottom = root.scrollHeight - root.scrollTop;
  const wanted = (r.top + r.bottom) / 2 - aboveKeyboard / 2;
  const scrolls = Math.min(Math.max(0, down), Math.max(-up, wanted));
  const by = (scrolled + scrolls) * progress - scrolled;
  let moved = 0;
  for (const e of chain) {
    const before = e.scrollTop;
    e.scrollTo({ top: before + by - moved, behavior: 'instant' });
    moved += e.scrollTop - before;
  }
  const tail = bottom - Math.max(0, scrolls) - aboveKeyboard;
  return { moved, lift: Math.round(Math.max(0, Math.min(wanted - scrolls, tail))) };
}

const keyboardNow = (p: PhoneTrack) => p.keyboard.at(-1)?.[1] ?? null;

export const keyboardOpenedAt = (p: PhoneTrack) => (keyboardNow(p) ? p.keyboard[keyboardOpening(p.keyboard)][0] : null);

export function phoneShown(p: PhoneTrack): Span {
  const up = p.keys && keyboardNow(p);
  return up ? [up.lift, up.lift + p.room] : [0, p.innerHeight];
}

export function liftKeyboardOver(p: PhoneTrack, frame: number, box: Box, pageHeight: number): boolean {
  const up = p.keys && keyboardNow(p);
  if (!up || box.y < 0 || box.y + box.height > pageHeight) return false;
  p.reachLift = box.y < up.lift ? Math.max(0, Math.round(box.y - PHONE.keyboard.clearance)) : keyboardLift(p.room, [box.y, box.y + box.height]);
  p.keyboard.push([frame, { ...up, lift: p.reachLift }]);
  return true;
}

export async function followFold(p: PhoneTrack, page: Page, frame: number, { touching, swiping }: { touching: boolean; swiping: boolean }) {
  if (!p.safari) return;
  const top = p.tops.at(-1)?.[1];
  const opened = p.keys ? keyboardOpenedAt(p) : null;
  if (top && opened !== null) p.bar = frame >= opened + KEYBOARD_SLIDE ? { ...SAFARI_BAR_OPEN, scrollY: top.scrollY } : { ...p.bar, scrollY: top.scrollY, driven: false, slide: null };
  else if (top) p.bar = nextSafariBar(p.bar, { frame, scrollY: top.scrollY, scrollHeight: top.scrollHeight, touching, swiping });
  const fold = Math.round(p.bar.fold * 1e4) / 1e4;
  if ((p.folds.at(-1)?.[1] ?? 0) !== fold) p.folds.push([frame, fold]);
  const height = safariInnerHeight(fold);
  if (height !== p.innerHeight) {
    p.innerHeight = height;
    await resizeSafariWindow(page, height).catch(() => {});
  }
  await safariUnitsSettled(page);
}

export async function followKeyboard(p: PhoneTrack, page: Page, frame: number) {
  const { keyboard } = p;
  const field = await page.evaluate(focusedField).catch(() => null);
  const now = keyboardNow(p);
  if (field !== null && now) {
    const arrows = { previous: field.previous, next: field.next };
    if (p.keys && p.reachLift === null) {
      const opening = keyboard.at(-1)!;
      const k = frame - opening[0] + 1;
      const [top, bottom] = field.span;
      if (!keyboard.at(-2)?.[1] && k <= KEYBOARD_SLIDE) opening[1] = { ...arrows, lift: await centreField(p, page, k) };
      else if (!fits(top, bottom - top, [now.lift, now.lift + p.room])) keyboard.push([frame, { ...arrows, lift: keyboardLift(p.room, field.span) }]);
      else {
        const lift = await centreField(p, page, KEYBOARD_SLIDE);
        if (Math.abs(lift - now.lift) > 1) keyboard.push([frame, { ...arrows, lift }]);
      }
    }
    const last = keyboard.at(-1)!;
    if (last[1] && (last[1].previous !== arrows.previous || last[1].next !== arrows.next)) {
      if (last[0] === frame) last[1] = { ...last[1], ...arrows };
      else keyboard.push([frame, { ...last[1], ...arrows }]);
    }
  }
  if ((field !== null) === !!now) return void (p.keyboardDisagrees = 0);
  if (++p.keyboardDisagrees < KEYBOARD_DEBOUNCE) return;
  p.keyboardDisagrees = 0;
  p.reachLift = null;
  p.scrolledForField = 0;
  keyboard.push([frame, field === null ? null : { previous: field.previous, next: field.next, lift: p.keys ? await centreField(p, page, 1) : 0 }]);
}

async function centreField(p: PhoneTrack, page: Page, k: number): Promise<number> {
  const { moved, lift } = await page.evaluate(centreFocusedField, { aboveKeyboard: p.room, scrolled: p.scrolledForField, progress: ease(k / KEYBOARD_SLIDE) }).catch(() => ({ moved: 0, lift: 0 }));
  p.scrolledForField += moved;
  return lift;
}

export async function followChin(p: PhoneTrack, page: Page, frame: number) {
  if (!p.safari) return;
  const previous = p.chins.at(-1);
  const now = await page.evaluate(pageChin).catch(() => previous?.[1] ?? null);
  if (!previous || now !== previous[1]) p.chins.push([frame, now]);
}

export async function followTop(p: PhoneTrack, page: Page, frame: number) {
  if (!p.safari) return;
  const last = p.tops.at(-1)?.[1];
  const now = await page.evaluate(pageTop).catch(() => last);
  if (now && JSON.stringify(now) !== JSON.stringify(last)) p.tops.push([frame, now]);
}
