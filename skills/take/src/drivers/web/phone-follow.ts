import type { CDPSession, Page, Request } from 'playwright-core';
import { keyboardAt, keyboardRise, PHONE } from '../../take/phone-geometry.ts';
import { keyboardOpening, type Box, type KeyboardField, type KeyboardUp, type PageTop } from './events.ts';
import type { FilmAbove } from './capture.ts';
import { type Span } from './geometry.ts';
import { pageEdges } from './edge-reader.ts';
import type { PageEdges } from './page-edges.ts';
import { acrossReload } from './new-document.ts';
import { pageTop } from './page-top.ts';
import { KEYBOARD_SLIDE, ease, frames } from './pacing.ts';
import { fieldInFocus, type FocusedField } from './phone-field.ts';
import { nextSafariBar, SAFARI_BAR_OPEN, safariInnerHeight, type SafariBar } from './safari-bar.ts';
import { sheetsTranslated } from './safari-css.ts';
import { resizeSafariWindow } from './safari-window.ts';

export interface PhoneTrack {
  glass: CDPSession;
  safari: boolean;
  keys: boolean;
  keyboardDisagrees: number;
  letGo: boolean;
  centring: { turn: string; entry: number; scrolled: number; pans: boolean } | null;
  innerHeight: number;
  keyboard: [number, KeyboardUp | null][];
  tops: [number, PageTop][];
  edges: [number, PageEdges][];
  above: [number, string | null][];
  bar: SafariBar;
  loading: boolean;
  folds: [number, number][];
  arrived: number | null;
  backs: [number, boolean][];
}

export const phoneTrack = (glass: CDPSession, { safari, keys, height }: { safari: boolean; keys: boolean; height: number }): PhoneTrack => ({
  glass,
  safari,
  keys,
  keyboardDisagrees: 0,
  letGo: false,
  centring: null,
  innerHeight: safari ? PHONE.innerHeight.open : height,
  keyboard: [],
  tops: [],
  edges: [],
  above: [],
  bar: SAFARI_BAR_OPEN,
  loading: false,
  folds: [],
  arrived: null,
  backs: [],
});

export function noticeLoading(p: PhoneTrack, request: Request): void {
  if (request.isNavigationRequest() && !request.frame().parentFrame()) p.loading = true;
}

export async function followHistory(p: PhoneTrack, frame: number) {
  if (!p.safari) return;
  const now = await p.glass.send('Page.getNavigationHistory').then(({ currentIndex }) => currentIndex, () => null);
  if (now === null) return;
  p.arrived = Math.min(p.arrived ?? now, now);
  const back = now > p.arrived;
  if ((p.backs.at(-1)?.[1] ?? false) !== back) p.backs.push([frame, back]);
}

const KEYBOARD_DEBOUNCE = 2;

interface Centring {
  field: Span;
  aboveKeyboard: number;
  scrolled: number;
  pans: boolean;
  progress: number;
}

function pinnedInView(): boolean {
  const pinned = (root: Document | ShadowRoot): boolean =>
    [...root.querySelectorAll('*')].some((e) => {
      if (e.shadowRoot && pinned(e.shadowRoot)) return true;
      if (!/fixed|sticky/.test(getComputedStyle(e).position)) return false;
      const { width, height, top, bottom } = e.getBoundingClientRect();
      return width > 0 && height > 0 && bottom > 0 && top < innerHeight;
    });
  return pinned(document);
}

function centreFocusedField({ field: [top, bottom], aboveKeyboard, scrolled, pans, progress }: Centring): { moved: number; lift: number } {
  const root = document.scrollingElement!;
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  let pinned = false;
  for (let e = el; e && !pinned; e = e.assignedSlot ?? e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null) pinned = getComputedStyle(e).position === 'fixed';

  const between = (low: number, value: number, high: number) => Math.max(low, Math.min(value, high));
  const start = root.scrollTop - scrolled;
  const wanted = (top + bottom) / 2 + (pinned ? 0 : scrolled) - aboveKeyboard / 2;
  const pan = pans ? between(0, wanted, innerHeight - aboveKeyboard) : 0;
  const scroll = between(-start, wanted - pan, Math.max(-start, root.scrollHeight - root.clientHeight - start));
  const tail = pans ? 0 : root.scrollHeight - start - scroll - aboveKeyboard;

  const before = root.scrollTop;
  root.scrollTo({ top: start + scroll * progress, behavior: 'instant' });
  return { moved: root.scrollTop - before, lift: Math.round(pan + Math.max(0, Math.min(wanted - pan - scroll, tail))) };
}

function scrollPageBy(distance: number): number {
  const root = document.scrollingElement!;
  const before = root.scrollTop;
  root.scrollTo({ top: before + distance, behavior: 'instant' });
  return root.scrollTop - before;
}

const roomAbove = (p: PhoneTrack, look: KeyboardField) => (p.safari ? PHONE.keyboard.top - PHONE.pageTop : keyboardAt(p.innerHeight).accessory) - keyboardRise(look);

const sameLook = (a: KeyboardField, b: KeyboardField) => (Object.keys(b) as (keyof KeyboardField)[]).every((name) => a[name] === b[name]);

const keyboardNow = (p: PhoneTrack) => p.keyboard.at(-1)?.[1] ?? null;

export const keyboardSettled = (p: PhoneTrack, { turn }: FocusedField, frame: number) =>
  p.keys ? p.centring?.turn === turn && frame >= p.keyboard[p.centring.entry][0] + KEYBOARD_SLIDE : keyboardNow(p) !== null;

const keyboardOpenedAt = (p: PhoneTrack) => (keyboardNow(p) ? p.keyboard[keyboardOpening(p.keyboard)][0] : null);

export function phoneShown(p: PhoneTrack): Span {
  const up = p.keys && keyboardNow(p);
  return up ? [up.lift, up.lift + roomAbove(p, up)] : [0, p.innerHeight];
}

export function liftKeyboardOver(p: PhoneTrack, frame: number, box: Box): boolean {
  const up = p.keys && keyboardNow(p);
  if (!up || box.y < 0 || box.y + box.height > p.innerHeight) return false;
  const { clearance } = PHONE.keyboard, room = roomAbove(p, up);
  const lift = Math.round(box.y < up.lift ? Math.max(0, box.y - clearance) : Math.max(0, Math.min(box.y + box.height + clearance, p.innerHeight) - room));
  p.letGo = true;
  p.keyboard.push([frame, { ...up, lift }]);
  return true;
}

export async function followFold(p: PhoneTrack, page: Page, frame: number, { touching, swiping }: { touching: boolean; swiping: boolean }) {
  await sheetsTranslated(page);
  if (!p.safari) return;
  const top = p.tops.at(-1)?.[1];
  const opened = p.keys ? keyboardOpenedAt(p) : null;
  if (top && opened !== null) p.bar = frame >= opened + KEYBOARD_SLIDE ? { ...SAFARI_BAR_OPEN, scrollY: top.scrollY } : { ...p.bar, scrollY: top.scrollY, driven: false, slide: null };
  else if (top) p.bar = nextSafariBar(p.bar, { frame, scrollY: top.scrollY, scrollHeight: top.scrollHeight, touching, swiping, loading: p.loading });
  p.loading = false;
  const fold = Math.round(p.bar.fold * 1e4) / 1e4;
  if ((p.folds.at(-1)?.[1] ?? 0) !== fold) p.folds.push([frame, fold]);
  const height = safariInnerHeight(fold);
  if (height !== p.innerHeight) {
    p.innerHeight = height;
    await resizeSafariWindow(page, height).catch(() => {});
  }
}

export async function followKeyboard(p: PhoneTrack, page: Page, frame: number, swiping: boolean) {
  const { keyboard } = p;
  p.letGo ||= swiping;
  const focused = await fieldInFocus(page).catch(() => null);
  const field = focused?.silent === null ? focused : null;
  const now = keyboardNow(p);
  if (field && now) {
    if (p.keys && p.centring?.turn !== field.turn) await startCentring(p, page, frame, field);
    if (p.keys && !p.letGo) await centreField(p, page, frame, field);
    const last = keyboard.at(-1)!;
    if (last[1] && !sameLook(last[1], field.look)) {
      if (last[0] === frame) last[1] = { ...last[1], ...field.look };
      else keyboard.push([frame, { ...last[1], ...field.look }]);
    }
  }
  if ((field !== null) === !!now) return void (p.keyboardDisagrees = 0);
  if (++p.keyboardDisagrees < KEYBOARD_DEBOUNCE) return;
  p.keyboardDisagrees = 0;
  if (!field) return closeKeyboard(p, page, frame);
  keyboard.push([frame, { ...field.look, since: frame, lift: 0 }]);
  if (!p.keys) return;
  await startCentring(p, page, frame, field);
  await centreField(p, page, frame, field);
}

async function startCentring(p: PhoneTrack, page: Page, frame: number, { turn, look }: FocusedField) {
  const pans = await page.evaluate(pinnedInView).catch(() => false);
  if (p.keyboard.at(-1)![0] !== frame) p.keyboard.push([frame, { ...look, since: frame, lift: keyboardNow(p)!.lift }]);
  else keyboardNow(p)!.since = frame;
  p.letGo = false;
  p.centring = { turn, entry: p.keyboard.length - 1, scrolled: 0, pans };
}

async function centreField(p: PhoneTrack, page: Page, frame: number, { span, look }: FocusedField) {
  const { entry, scrolled, pans } = p.centring!;
  const since = frame - p.keyboard[entry][0];
  const moves = await page.evaluate(centreFocusedField, { field: span, aboveKeyboard: roomAbove(p, { ...look, passwords: false }), scrolled, pans, progress: ease(Math.min(1, (since + 1) / KEYBOARD_SLIDE)) }).catch(() => null);
  if (!moves) return;
  p.centring!.scrolled += moves.moved;
  if (since < KEYBOARD_SLIDE) for (const [, up] of p.keyboard.slice(entry)) up!.lift = moves.lift;
  else if (Math.abs(moves.lift - keyboardNow(p)!.lift) > 1) p.keyboard.push([frame, { ...keyboardNow(p)!, ...look, lift: moves.lift }]);
}

async function closeKeyboard(p: PhoneTrack, page: Page, frame: number) {
  const up = keyboardNow(p)!;
  const scrolled = up.lift > 0 ? await page.evaluate(scrollPageBy, up.lift).catch(() => 0) : 0;
  if (scrolled > 0) p.keyboard.push([frame, { ...up, lift: up.lift - scrolled, atOnce: true }]);
  p.keyboard.push([frame, null]);
  p.centring = null;
}

export async function followTop(p: PhoneTrack, page: Page, frame: number) {
  if (!p.safari) return;
  const last = p.tops.at(-1)?.[1];
  const now = await page.evaluate(pageTop, (last?.page ?? 0) + 1).catch(() => last);
  if (now && JSON.stringify(now) !== JSON.stringify(last)) p.tops.push([frame, now]);
}

export async function followEdges(p: PhoneTrack, page: Page, frame: number) {
  if (!p.safari) return;
  const last = p.edges.at(-1)?.[1];
  const now = await acrossReload(page, () => pageEdges(page, p.glass, last)).catch(() => last);
  if (now && JSON.stringify(now) !== JSON.stringify(last)) p.edges.push([frame, now]);
}

export async function followAbove(p: PhoneTrack, frame: number, film: FilmAbove) {
  const [top, edges] = [p.tops.at(-1)?.[1], p.edges.at(-1)];
  if (top?.transition) return;
  const covered = !!edges?.[1].top && frame - edges[0] >= frames(PHONE.edgeFade);
  const file = top && top.scrollY > 0 && !top.inBody && !covered ? await film(top.scrollY) : null;
  if ((p.above.at(-1)?.[1] ?? null) !== file) p.above.push([frame, file]);
}
