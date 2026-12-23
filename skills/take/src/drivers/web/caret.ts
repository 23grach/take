import type { Page } from 'playwright-core';
import { frameInFocus } from './embedded-frames.ts';
import { focusedElement, holds, parentOf, withHelpers } from './page-function.ts';
import { addPageStyle, styleFocusedComponent, type StyledWindow } from './page-style.ts';
import type { RaisedWindow } from './phone-field.ts';

export interface Caret {
  x: number;
  y: number;
  height: number;
  color: string;
}

const HIDE_ID = 'take-hidden-caret';

const HIDE: [string, string] = [HIDE_ID, `:read-write:not(#${HIDE_ID}) { caret-color: transparent !important; }`];

export async function hideCaret(page: Page): Promise<void> {
  await page.addInitScript(addPageStyle, HIDE);
  await page.addInitScript(styleFocusedComponent, HIDE_ID);
  await Promise.all(page.frames().map((f) => f.evaluate(addPageStyle, HIDE).then(() => f.evaluate(styleFocusedComponent, HIDE_ID)).catch(() => {})));
}

type CaretWindow = RaisedWindow & StyledWindow & {
  __takeMirror?: HTMLElement;
  __takeFading?: { el: Element; opacity: number; since: number };
  __takeTint?: { of: Element; key: string; color: string };
};

interface Spot {
  x: number;
  middle: number;
  of: Element;
}

function px(v: string): number {
  return parseFloat(v) || 0;
}

function round(n: number): number {
  return Math.round(n * 10) / 10;
}

function insets(s: CSSStyleDeclaration) {
  return {
    left: px(s.borderLeftWidth) + px(s.paddingLeft),
    right: px(s.borderRightWidth) + px(s.paddingRight),
    top: px(s.borderTopWidth) + px(s.paddingTop),
    bottom: px(s.borderBottomWidth) + px(s.paddingBottom),
  };
}

function scaleOf(of: HTMLElement): number {
  const s = getComputedStyle(of);
  const { left, right } = insets(s);
  const laidOut = px(s.width) + (s.boxSizing === 'border-box' ? 0 : left + right);
  return (laidOut && of.getBoundingClientRect().width / laidOut) || 1;
}

function fadingIn(el: Element): boolean {
  const w = window as CaretWindow;
  let opacity = 1;
  for (let e: Element | null = el; e; e = parentOf(e)) opacity *= Number(getComputedStyle(e).opacity);
  const now = performance.now();
  const fading = w.__takeFading?.el === el ? w.__takeFading : null;
  if (opacity < 0.01 || (fading && (fading.opacity !== opacity || now - fading.since < 100))) {
    w.__takeFading = { el, opacity, since: fading?.opacity === opacity ? fading.since : now };
    return true;
  }
  delete w.__takeFading;
  return false;
}

function followsText(of: Element): boolean {
  const recoloured = of.animate({ color: ['rgb(1, 2, 3)', 'rgb(1, 2, 3)'] }, { duration: 1, fill: 'both' });
  const { caretColor, color } = getComputedStyle(of);
  recoloured.cancel();
  return caretColor === color;
}

function settle(of: Element): void {
  for (const a of of.getAnimations()) if (a instanceof CSSTransition && a.transitionProperty === 'caret-color') a.cancel();
}

function tintOf(of: Element, hideId: string, phone: boolean): string {
  const w = window as CaretWindow;
  const key = `${w.__takeTurn} ${of.className} ${of.getAttribute('style')} ${getComputedStyle(of).color}`;
  if (w.__takeTint?.of === of && w.__takeTint.key === key) return w.__takeTint.color;
  const hide = w.__takeStyles?.get(hideId);
  if (hide) hide.disabled = true;
  settle(of);
  const color = phone && followsText(of) ? 'auto' : getComputedStyle(of).caretColor;
  if (hide) hide.disabled = false;
  settle(of);
  w.__takeTint = { of, key, color };
  return color;
}

function mirrorOf(field: HTMLElement, text: string, width: number, more: string): HTMLElement {
  const w = window as CaretWindow;
  if (!w.__takeMirror?.isConnected) {
    const host = document.createElement('div');
    host.style.cssText = 'all: initial; position: absolute; left: 0; top: 0; width: 0; height: 0; contain: strict; visibility: hidden';
    w.__takeMirror = host.attachShadow({ mode: 'closed' }).appendChild(document.createElement('div'));
    document.documentElement.append(host);
  }
  const mirror = w.__takeMirror!;
  const style = getComputedStyle(field);
  const written = [...style].filter((name) => /^(font|letter|word|text|white|line-height|direction|overflow-wrap|tab)/.test(name));
  mirror.style.cssText = `${written.map((name) => `${name}: ${style.getPropertyValue(name)}`).join('; ')}; width: ${width}px; ${more}`;
  mirror.textContent = text.replace(/^$|\n$/, '$&\u200b');
  return mirror;
}

function besideButtons(field: HTMLInputElement, right: number, middle: number): number {
  const root = field.getRootNode();
  const shadowRoots = root instanceof ShadowRoot ? [root] : [];
  for (let x = right; x > right - 60; x -= 4) {
    const spot = document.caretPositionFromPoint(x, middle, { shadowRoots });
    const caret = spot?.offsetNode === field && spot.offset === (field.selectionEnd ?? field.value.length) ? spot.getClientRect() : null;
    if (caret?.height) return caret.left;
  }
  return right;
}

function spotInField(field: HTMLInputElement): Spot | null {
  if (field.readOnly || field.selectionStart !== field.selectionEnd) return null;
  const scale = scaleOf(field);
  const { left, right, top, bottom } = insets(getComputedStyle(field));
  const r = field.getBoundingClientRect();
  const width = r.width / scale - left - right;
  const single = field.tagName === 'INPUT' ? `white-space: pre; -webkit-text-security: ${field.type === 'password' ? 'disc' : 'none'}` : '';
  const mirror = mirrorOf(field, field.value, width, single);
  const range = document.createRange();
  range.setStart(mirror.firstChild!, field.selectionEnd ?? field.value.length);
  const [at, from, size] = [range.getBoundingClientRect(), mirror.getBoundingClientRect(), scaleOf(mirror)];
  const line = single ? (r.height / scale - top - bottom) / 2 : ((at.top + at.bottom) / 2 - from.top) / size - field.scrollTop;
  const middle = r.top + (top + line) * scale;
  const along = (at.left - from.left) / size - field.scrollLeft;
  if (single && (along < -2 || along > width + 2)) return null;
  const x = r.left + (left + Math.min(width, Math.max(0, along))) * scale;
  return { x: ['number', 'search'].includes(field.type) ? besideButtons(field, x, middle) : x, middle, of: field };
}

function spotInText(el: HTMLElement): Spot | null {
  const selection = (el.getRootNode() as Document).getSelection();
  if (!el.isContentEditable || !selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const { startContainer, startOffset } = range;
  const of = startContainer instanceof HTMLElement ? startContainer : startContainer.parentElement!;
  const [next, previous] = [startContainer.childNodes[startOffset], startContainer.childNodes[startOffset - 1]] as (Element | undefined)[];
  const spot = range.getClientRects()[0] ?? next?.getClientRects?.()[0];
  if (spot) return { x: spot.left, middle: (spot.top + spot.bottom) / 2, of };
  if (previous && previous.localName !== 'br') range.selectNodeContents(previous);
  const end = [...range.getClientRects()].at(-1);
  if (end) return { x: getComputedStyle(of).direction === 'rtl' ? end.left : end.right, middle: (end.top + end.bottom) / 2, of };
  const [box, style, scale] = [of.getBoundingClientRect(), getComputedStyle(of), scaleOf(of)];
  const { left, top } = insets(style);
  return { x: box.left + left * scale, middle: box.top + (top + (px(style.lineHeight) || px(style.fontSize) * 1.2) / 2) * scale, of };
}

function outOfSight(el: Element, { x, middle }: Spot, phone: boolean): boolean {
  const layers = (el.getRootNode() as Document).elementsFromPoint(x, middle);
  const own = layers.findIndex((layer) => holds(el, layer));
  return layers.length > 0 && (own < 0 || (!phone && layers.slice(0, own).some((layer) => !holds(layer, el))));
}

const caretInFocus = withHelpers(
  ([hideId, phone]: [string, boolean]): Caret | null => {
    const el = focusedElement() as HTMLInputElement | null;
    if (!el || (phone && (window as CaretWindow).__takeRaised !== el) || fadingIn(el)) return null;
    const typed = el.localName === 'textarea' || (el.localName === 'input' && ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes(el.type));
    const spot = typed ? spotInField(el) : spotInText(el);
    if (!spot || outOfSight(el, spot, phone)) return null;
    const color = tintOf(spot.of, hideId, phone);
    if (color === 'rgba(0, 0, 0, 0)') return null;
    const s = getComputedStyle(spot.of);
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
    ctx.font = `${s.fontStyle} ${s.fontWeight} 1000px ${s.fontFamily}`;
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText('');
    const taller = phone ? 1 : 0;
    const height = (((fontBoundingBoxAscent + fontBoundingBoxDescent) / 1000) * px(s.fontSize) + taller) * scaleOf(el);
    return { x: round(spot.x - taller), y: round(spot.middle - height / 2), height: round(height), color };
  },
  focusedElement, parentOf, holds, px, round, insets, scaleOf, fadingIn, followsText, settle, tintOf, mirrorOf, besideButtons, spotInField, spotInText, outOfSight,
);

export async function measureCaret(page: Page, device: 'desktop' | 'phone'): Promise<Caret | null> {
  const { frame, at, scale } = await frameInFocus(page);
  const caret = await frame.evaluate(caretInFocus, [HIDE_ID, device === 'phone'] as [string, boolean]);
  return caret && { ...caret, x: round(at[0] + caret.x * scale), y: round(at[1] + caret.y * scale), height: round(caret.height * scale) };
}

const ACCENT = 'rgb(0, 122, 255)';
const UNSTYLED = ['rgb(0, 0, 0)', 'rgb(255, 255, 255)'];

export function caretReader(page: Page) {
  let measured = '';
  let shown: Caret | null = null;
  return async (): Promise<Caret | null> => {
    const caret = await measureCaret(page, 'desktop').catch(() => null);
    const now = JSON.stringify(caret);
    if (now === measured) return shown;
    const accented = caret && UNSTYLED.includes(caret.color) && !(await frameInFocus(page).then(({ frame }) => frame.evaluate(pageColorsField)).catch(() => true));
    [measured, shown] = [now, accented ? { ...caret, color: ACCENT } : caret];
    return shown;
  };
}

const pageColorsField = withHelpers((): boolean => {
  const sets = ({ color, caretColor }: CSSStyleDeclaration) => color !== '' || !['', 'auto', 'transparent'].includes(caretColor);
  const shows = ({ mediaText }: MediaList) => matchMedia(mediaText).matches;
  const colored = (rules: CSSRuleList, el: Element, around = ''): boolean => [...rules].some((rule) => {
    if (rule instanceof CSSImportRule) return !!rule.styleSheet && shows(rule.media) && colored(rule.styleSheet.cssRules, el);
    if (rule instanceof CSSMediaRule && !shows(rule.media)) return false;
    const selector = rule instanceof CSSStyleRule ? rule.selectorText.replaceAll('&', `:is(${around || ':root'})`) : around;
    if (selector && 'style' in rule && sets(rule.style as CSSStyleDeclaration) && el.matches(selector)) return true;
    return 'cssRules' in rule && colored(rule.cssRules as CSSRuleList, el, selector);
  });
  const readable = (sheet: CSSStyleSheet) => {
    try {
      return sheet.cssRules;
    } catch {
      return null;
    }
  };
  for (let el = focusedElement(); el; el = parentOf(el)) {
    const root = el.getRootNode() as Document | ShadowRoot;
    const sheets = [...root.styleSheets, ...root.adoptedStyleSheets].filter((sheet) => !sheet.disabled && shows(sheet.media)).map(readable);
    if (sheets.includes(null) || sets((el as HTMLElement).style) || sheets.some((rules) => colored(rules!, el!))) return true;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return false;
  }
  return false;
}, focusedElement, parentOf);
