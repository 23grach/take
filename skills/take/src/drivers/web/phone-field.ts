import type { BrowserContext, Page } from 'playwright-core';
import { frameInFocus } from './embedded-frames.ts';
import type { KeyboardField } from './events.ts';
import type { Span } from './geometry.ts';
import { focusedElement, withHelpers } from './page-function.ts';

export type RaisedWindow = Window & { __takeRaised?: Element | null; __takeTurn?: number };

const SAFARI_RING = '3px solid rgb(0 136 255 / 0.5)';

export async function focusLikeSafari(context: BrowserContext): Promise<void> {
  await context.addInitScript(withHelpers(safariFocus, focusedElement), SAFARI_RING);
}

function safariFocus(ring: string) {
  const w = window as RaisedWindow;
  const { port1, port2 } = new MessageChannel();
  const sheet = new CSSStyleSheet();
  let tapped = false;
  let leaving: symbol | null = null;
  w.__takeRaised = null;
  port1.onmessage = () => (tapped = false);
  const drawRing = () => {
    const el = focusedElement();
    if (!el) return;
    const root = el.getRootNode() as Document | ShadowRoot;
    if (!root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets.push(sheet);
    sheet.disabled = true;
    const { appearance, borderRadius, borderTopColor, borderTopStyle, outlineOffset, outlineStyle } = getComputedStyle(el);
    sheet.disabled = false;
    const bare = el.matches('input:read-only, textarea:read-only') || (w.__takeRaised === el && el.matches('[type=date], [type=time], [type=datetime-local], [type=month], [type=week]'));
    const unstyled = borderTopStyle === 'inset' || (appearance === 'auto' && ['rgb(118, 118, 118)', 'rgb(133, 133, 133)'].includes(borderTopColor));
    const roundCorners = borderRadius === '0px' && outlineOffset === '0px' && !unstyled ? 'border-radius: 0.01px !important;' : '';
    sheet.replaceSync(outlineStyle !== 'auto' ? '' : `:focus-visible { outline: ${bare ? 'none' : ring} !important; ${roundCorners} }`);
  };
  for (const type of ['touchend', 'mousedown', 'mouseup', 'click'])
    addEventListener(type, (e) => {
      if (!e.isTrusted) return;
      tapped = true;
      port2.postMessage(null);
      const el = focusedElement();
      if (type === 'click' && el && e.composedPath().includes(el)) w.__takeRaised = el;
    }, true);
  addEventListener('focusout', (e) => {
    if (e.relatedTarget) return;
    const left = w.__takeRaised?.matches(':read-write') ? Symbol('left') : null;
    leaving = left;
    w.__takeRaised = null;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (leaving === left) leaving = null;
    }));
  }, true);
  addEventListener('focusin', () => {
    w.__takeRaised = tapped || leaving || w.__takeRaised?.matches(':read-write') ? focusedElement() : null;
    w.__takeTurn = (w.__takeTurn ?? 0) + 1;
    drawRing();
    requestAnimationFrame(drawRing);
  }, true);
}

export type Silent = 'readonly' | 'inputmode' | 'picker' | 'untapped';

export interface FocusedField {
  turn: string;
  span: Span;
  silent: Silent | null;
  look: KeyboardField;
}

function focusedField(): FocusedField | null {
  const el = focusedElement() as HTMLElement | null;
  if (!el) return null;
  const notText = ['button', 'checkbox', 'radio', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden'];
  const takesText = (e: Element) =>
    e instanceof HTMLElement && ((e.isContentEditable && !e.parentElement?.isContentEditable) || e.tagName === 'TEXTAREA' || (e.tagName === 'INPUT' && !notText.includes((e as HTMLInputElement).type)));
  if (!takesText(el) || !el.getClientRects().length) return null;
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

  const field = el as HTMLInputElement;
  const { form, labels } = field.isContentEditable ? { form: null, labels: null } : field;
  const own = (name: string) => el.getAttribute(name)?.trim().toLowerCase() ?? '';
  const ownOrForm = (name: string) => own(name) || (form?.getAttribute(name)?.trim().toLowerCase() ?? '');
  const type = el.tagName === 'INPUT' ? field.type : 'textarea';
  const mode = own('inputmode');
  const text = field.isContentEditable ? el.textContent ?? '' : field.value;
  const beforeCaret = () => {
    if (!field.isContentEditable) return text.slice(0, field.selectionEnd ?? text.length);
    const selection = (el.getRootNode() as Document).getSelection();
    if (!selection?.rangeCount) return text;
    const range = selection.getRangeAt(0).cloneRange();
    range.setStart(el, 0);
    return range.toString();
  };

  const byMode = new Map<string, KeyboardField['keys']>([['text', 'text'], ['search', 'search'], ['email', 'email'], ['url', 'url'], ['tel', 'phone'], ['numeric', 'digits'], ['decimal', 'decimal']]);
  const byType = new Map<string, KeyboardField['keys']>([['email', 'email'], ['url', 'url'], ['tel', 'phone'], ['number', 'number'], ['password', 'password']]);
  const digitsOnly = type === 'text' && ['[0-9]*', '\\d*'].includes(own('pattern'));
  const keys = byMode.get(mode) ?? (digitsOnly ? 'digits' : byType.get(type) ?? 'text');

  const named = (el.getAttribute('name') ?? '').replace(/[_-]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
  const said = [...[...(labels ?? [])].map((l) => l.textContent), own('aria-label'), own('placeholder'), named].join(' | ');
  const inputs = form ? ([...form.elements].filter((e) => e.tagName === 'INPUT' && takesText(e)) as HTMLInputElement[]) : [];
  const beforePassword = inputs[inputs.findIndex((e) => e.type === 'password') - 1] === el;
  const signsIn = type === 'password' || beforePassword || /(^|\s)(username|current-password|new-password)$/.test(own('autocomplete')) || /\buser ?name\b/i.test(said);
  const isPad = keys === 'phone' || keys === 'digits' || keys === 'decimal';

  const hint = own('enterkeyhint');
  const hinted = (['done', 'go', 'next', 'search', 'send'] as const).find((h) => h === hint);
  const submits = type !== 'textarea' && !!form?.getAttribute('action')?.trim();
  const plainReturn = hint === 'enter' || hint === 'previous';
  const enter = hinted ?? (plainReturn ? 'return' : type === 'search' && submits ? 'search' : submits || keys === 'search' ? 'go' : 'return');

  const before = beforeCaret();
  const capitals = ['email', 'url', 'password'].includes(type) ? 'none' : ownOrForm('autocapitalize');
  const shift = capitals === 'characters' || (capitals === 'words' ? /(^|\s)$/ : /(^|[.!?]\s+|\n\s*)$/).test(before);
  const contact = /\b((e-?)?mail|name|phone|address|street|city|state|zip|post ?code|country|company|organi[sz]ation|birthday|job title)\b|телефон/i;
  const site = (el.closest('[lang]')?.getAttribute('lang') || navigator.language).slice(0, 2).toLowerCase();
  const language = (['ru', 'de', 'fr', 'es'] as const).find((l) => l === site) ?? 'en';
  const r = el.getBoundingClientRect();
  return {
    turn: `${location.href} ${(window as RaisedWindow).__takeTurn}`,
    span: [r.top, r.bottom],
    silent: field.readOnly ? 'readonly' : ['date', 'time', 'datetime-local', 'month', 'week'].includes(type) ? 'picker' : mode === 'none' ? 'inputmode' : (window as RaisedWindow).__takeRaised === el ? null : 'untapped',
    look: {
      language,
      keys,
      passwords: signsIn && !isPad,
      enter,
      shift: shift && capitals !== 'none' && capitals !== 'off',
      autofill: type !== 'password' && contact.test(said) && !/\bsearch\b|\buser ?name\b/i.test(said),
      previous: i !== 0,
      next: i !== stops.length - 1,
    },
  };
}

export async function fieldInFocus(page: Page): Promise<FocusedField | null> {
  const { frame, at, scale } = await frameInFocus(page);
  const field = await frame.evaluate(withHelpers(focusedField, focusedElement));
  return field && { ...field, span: [at[1] + field.span[0] * scale, at[1] + field.span[1] * scale] };
}
