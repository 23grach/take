import type { Page } from 'playwright';
import { HIDE_ID, type Caret } from './caret.ts';
import type { StyledWindow } from './page-style.ts';
import { frameInFocus, type RaisedWindow } from './phone-field.ts';

type CaretWindow = RaisedWindow & StyledWindow & {
  __takeMirror?: HTMLElement;
  __takeFading?: { el: Element; opacity: number; since: number };
  __takeTint?: { of: Element; key: string; color: string };
};

export async function measurePhoneCaret(page: Page): Promise<Caret | null> {
  const { frame, at } = await frameInFocus(page);
  const caret = await frame.evaluate(caretInField, HIDE_ID);
  return caret && { ...caret, x: caret.x + at[0], y: caret.y + at[1] };
}

function caretInField(hideId: string): Caret | null {
  const w = window as CaretWindow;
  let el = document.activeElement as HTMLElement | null;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement as HTMLElement;
  if (!el || w.__takeRaised !== el || w.__takeClipped) return null;

  let opacity = 1;
  for (let e: Element | null = el; e; e = e.assignedSlot ?? e.parentElement ?? (e.getRootNode() as ShadowRoot).host ?? null) opacity *= Number(getComputedStyle(e).opacity);
  const now = performance.now();
  const fading = w.__takeFading?.el === el ? w.__takeFading : null;
  if (opacity < 0.01 || (fading && (fading.opacity !== opacity || now - fading.since < 100))) {
    w.__takeFading = { el, opacity, since: fading?.opacity === opacity ? fading.since : now };
    return null;
  }
  delete w.__takeFading;

  const px = (v: string) => parseFloat(v) || 0;
  const sides = (s: CSSStyleDeclaration) => ({ left: px(s.borderLeftWidth) + px(s.paddingLeft), right: px(s.borderRightWidth) + px(s.paddingRight), top: px(s.borderTopWidth) + px(s.paddingTop), bottom: px(s.borderBottomWidth) + px(s.paddingBottom) });
  const scaleOf = (of: HTMLElement) => {
    const s = getComputedStyle(of);
    const { left, right } = sides(s);
    return of.getBoundingClientRect().width / (px(s.width) + (s.boxSizing === 'border-box' ? 0 : left + right)) || 1;
  };
  const scale = scaleOf(el);

  const followsText = (of: Element) => {
    const recoloured = of.animate({ color: ['rgb(1, 2, 3)', 'rgb(1, 2, 3)'] }, { duration: 1, fill: 'both' });
    const { caretColor, color } = getComputedStyle(of);
    recoloured.cancel();
    return caretColor === color;
  };
  const settle = (of: Element) => {
    for (const a of of.getAnimations()) if (a instanceof CSSTransition && a.transitionProperty === 'caret-color') a.cancel();
  };
  const colorOf = (of: Element) => {
    const key = `${w.__takeTurn} ${of.className} ${of.getAttribute('style')}`;
    if (w.__takeTint?.of === of && w.__takeTint.key === key) return w.__takeTint.color;
    const hide = w.__takeStyles?.get(hideId);
    if (hide) hide.disabled = true;
    settle(of);
    const color = followsText(of) ? 'auto' : getComputedStyle(of).caretColor;
    if (hide) hide.disabled = false;
    settle(of);
    w.__takeTint = { of, key, color };
    return color;
  };

  const round = (n: number) => Math.round(n * 10) / 10;
  const caret = (x: number, middle: number, of: Element): Caret => {
    const s = getComputedStyle(of);
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')!;
    ctx.font = `${s.fontStyle} ${s.fontWeight} 1000px ${s.fontFamily}`;
    const { fontBoundingBoxAscent, fontBoundingBoxDescent } = ctx.measureText('');
    const height = (((fontBoundingBoxAscent + fontBoundingBoxDescent) / 1000) * px(s.fontSize) + 1) * scale;
    return { x: round(x - 1), y: round(middle - height / 2), height: round(height), color: colorOf(of) };
  };

  const mirrored = (field: HTMLElement, text: string, width: number, more: string) => {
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
  };

  if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && ['text', 'search', 'email', 'url', 'tel', 'password', 'number'].includes((el as HTMLInputElement).type))) {
    const field = el as HTMLInputElement;
    if (field.readOnly || field.selectionStart !== field.selectionEnd) return null;
    const style = getComputedStyle(field);
    const { left, right, top, bottom } = sides(style);
    const r = field.getBoundingClientRect();
    const width = r.width / scale - left - right;
    const single = field.tagName === 'INPUT' ? `white-space: pre; -webkit-text-security: ${field.type === 'password' ? 'disc' : 'none'}` : '';
    const mirror = mirrored(field, field.value, width, single);
    const range = document.createRange();
    range.setStart(mirror.firstChild!, field.selectionEnd ?? field.value.length);
    const [at, from, size] = [range.getBoundingClientRect(), mirror.getBoundingClientRect(), scaleOf(mirror)];
    const x = Math.min(width, Math.max(0, (at.left - from.left) / size - field.scrollLeft));
    const line = single ? (r.height / scale - top - bottom) / 2 : ((at.top + at.bottom) / 2 - from.top) / size - field.scrollTop;
    return caret(r.left + (left + x) * scale, r.top + (top + line) * scale, field);
  }

  const selection = (el.getRootNode() as Document).getSelection();
  if (!el.isContentEditable || !selection?.rangeCount || !selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  const { startContainer, startOffset } = range;
  const host = startContainer instanceof Element ? startContainer : startContainer.parentElement!;
  const spot = [...range.getClientRects(), ...((startContainer.childNodes[startOffset] as Element | undefined)?.getClientRects?.() ?? [])][0];
  if (spot) return caret(spot.left, (spot.top + spot.bottom) / 2, host);
  const [box, style] = [host.getBoundingClientRect(), getComputedStyle(host)];
  const { left, top } = sides(style);
  return caret(box.left + left * scale, box.top + (top + (px(style.lineHeight) || px(style.fontSize) * 1.2) / 2) * scale, host);
}
