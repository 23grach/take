import type { CDPSession, Page } from 'playwright-core';
import type { WindowShape } from '../../take/phone-geometry.ts';
import { LENT_FAMILIES, lendFonts } from './apple-fonts.ts';

export function safariCss(css: string, shape: WindowShape | null): string {
  const textStyles: Record<string, [weight: number, size: number, line: number]> = {
    headline: [590, 17, 22],
    'short-headline': [590, 17, 20.28],
    subheadline: [400, 15, 20],
    body: [400, 17, 22],
    'short-body': [400, 17, 20.28],
    'tall-body': [400, 17, 24],
    footnote: [400, 13, 17],
    caption1: [400, 12, 16],
    caption2: [400, 11, 13.13],
    title0: [400, 34, 40],
    title1: [400, 28, 35],
    title2: [400, 22, 28],
    title3: [400, 20, 25],
    title4: [860, 38, 48],
  };
  const textStyle = (all: string, property: string, name: string) => {
    const [weight, size, line] = textStyles[name.toLowerCase()] ?? [];
    return weight ? `${property}${weight} ${size}px/${+(line! / size!).toFixed(6)} -apple-system` : all;
  };
  const fonts = (part: string) => part.replace(/(\bfont\s*:\s*)-apple-system-([a-z][a-z\d-]*)/gi, textStyle);
  const notStyle = /\/\*[\s\S]*?\*\/|url\((?!\s*["'])[^)]*\)|"(?:[^"\\\n]|\\[\s\S])*"|'(?:[^'\\\n]|\\[\s\S])*'/;
  const screenHeights = /(?<![\w.#-])(-?(?:\d+\.?\d*|\.\d+))([sl]?)v(?:h|max|b)(?![\w-])/;
  const units = (part: string) =>
    shape ? part.replace(new RegExp(`${notStyle.source}|${screenHeights.source}`, 'gi'), (all, n?: string, small?: string) => (n ? `calc(${n} * ${(/s/i.test(small!) ? shape.open : shape.folded) / 100}px)` : all)) : part;
  const heightQuery = (_: string, asked: string): string => {
    const { width, open } = shape!;
    const [, end = '', named, value] = /^\s*(min-|max-)?(height|aspect-ratio)\s*:\s*([^]+?)\s*$/i.exec(asked) ?? [];
    const parts = named ? [named, { 'min-': '>=', 'max-': '<=' }[end.toLowerCase()] ?? '=', value] : asked.trim().split(/\s*([<>]=?|=)\s*/);
    const name = parts.map((part) => part.toLowerCase()).find((part) => part === 'height' || part === 'aspect-ratio');
    if (!name || parts.length < 3) return `(${asked.replace(feature, heightQuery)})`;
    const sides = parts.map((part, i) => (i % 2 ? part : part.toLowerCase() === name ? null : part));
    if (name === 'height') return `(${sides.map((part, i) => (part === null ? 'width' : i % 2 ? part : `calc(${/^0+$/.test(part) ? '0px' : part} * ${width} / ${open})`)).join(' ')})`;
    const ratio = (part: string | null) => (part === null ? width / open : part.split('/').reduce((sum, n, i) => (i ? sum / Number(n) : Number(n)), 0));
    const holds = { '<': (a: number, b: number) => a < b, '<=': (a: number, b: number) => a <= b, '>': (a: number, b: number) => a > b, '>=': (a: number, b: number) => a >= b, '=': (a: number, b: number) => a === b };
    return sides.every((sign, i) => i % 2 === 0 || holds[sign as keyof typeof holds](ratio(sides[i - 1]), ratio(sides[i + 1]))) ? '(width >= 0px)' : '(width < 0px)';
  };
  const feature = /\(((?:[^()]|\([^()]*\))*)\)/g;
  const condition = (part: string) => {
    if (/^@media/i.test(part) && shape) return part.replace(feature, heightQuery);
    return /^@supports/i.test(part) ? fonts(part).replace(/-webkit-(touch-callout|overflow-scrolling)\s*:\s*[a-z]+/gi, 'display: block') : part;
  };
  return css
    .split(/(@[a-z-]+[^{;]*[{;])/gi)
    .map((part, i) => (i % 2 ? condition(part) : units(fonts(part))))
    .join('');
}

type FontAsking = Window & { __takeFonts?: (css: string) => void };
const FONT_BINDING = '__takeFonts';

function translateCss(translate: typeof safariCss, safari: WindowShape | null, lentFamilies: string[]): void {
  const shape = window.top === window ? safari : null;
  const missing = new Set(lentFamilies);
  const read = (css: unknown) => {
    const text = String(css);
    const named = [...missing].filter((family) => text.includes(family));
    if (named.length) (window as FontAsking).__takeFonts?.(named.join());
    for (const family of named) missing.delete(family);
    return translate(text, shape);
  };

  for (const proto of [CSSStyleSheet.prototype, CSSGroupingRule.prototype]) {
    const insert = proto.insertRule;
    proto.insertRule = function (this: CSSStyleSheet, rule: string, index?: number) { return insert.call(this, read(rule), index); };
  }
  const { replace, replaceSync } = CSSStyleSheet.prototype;
  CSSStyleSheet.prototype.replace = function (this: CSSStyleSheet, text: string) { return replace.call(this, read(text)); };
  CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) { replaceSync.call(this, read(text)); };
  const setProperty = CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
    setProperty.call(this, name, value && read(`${name}:${value}`).slice(name.length + 1), priority);
  };
  const inKeyframes = (part: unknown): unknown => (typeof part === 'string' ? read(part) : Array.isArray(part) ? part.map(inKeyframes) : part && typeof part === 'object' ? Object.fromEntries(Object.entries(part).map(([name, value]) => [name, inKeyframes(value)])) : part);
  const { animate } = Element.prototype;
  Element.prototype.animate = function (this: Element, keyframes, options) { return animate.call(this, inKeyframes(keyframes) as Keyframe[], options); };
  const question = (rule: string, asked: string) => translate(`${rule} ${asked} {`, shape).slice(rule.length + 1, -' {'.length);
  const { supports } = CSS;
  CSS.supports = (...query: [string, string?]) => supports.call(CSS, question('@supports', query.length > 1 ? `(${query.join(': ')})` : query[0]));
  const { matchMedia } = window;
  window.matchMedia = (query) => matchMedia.call(window, question('@media', String(query)));

  const sample = document.createElement('i').style;
  const readInline = (el: Element) => {
    const inline = el.getAttribute('style');
    const next = inline && read(inline);
    if (!next || next === inline) return;
    const { style } = el as HTMLElement;
    sample.cssText = inline;
    const allowedBySite = style?.length === sample.length;
    if (allowedBySite) style.cssText = next;
  };
  const watched = new WeakSet<Document | ShadowRoot>();
  const watch = (root: Document | ShadowRoot) => {
    if (watched.has(root)) return;
    watched.add(root);
    const readAll = (added: Iterable<Node>) => {
      for (const node of added)
        if (node instanceof Element)
          for (const el of [node, ...node.querySelectorAll('*')]) {
            readInline(el);
            if (el.shadowRoot) watch(el.shadowRoot);
          }
    };
    readAll(root.children);
    new MutationObserver((records) => {
      for (const { type, target, addedNodes } of records) {
        if (type === 'attributes') readInline(target as Element);
        else readAll(addedNodes);
      }
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  };
  watch(document);
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = attach.call(this, init);
    watch(root);
    return root;
  };
}

export const translateCssScript = (shape: WindowShape | null) => `(${translateCss})(${safariCss}, ${JSON.stringify(shape)}, ${JSON.stringify(LENT_FAMILIES)})`;

const pendingSheets = new WeakMap<Page, Set<Promise<unknown>>>();

export async function translateSheets(page: Page, shape: WindowShape | null): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const pending = new Set<Promise<unknown>>();
  pendingSheets.set(page, pending);
  const track = (work: Promise<unknown>) => {
    const done = work.catch(() => {});
    pending.add(done);
    void done.then(() => pending.delete(done));
  };
  let lending = Promise.resolve();
  const lend = (contextId: number, css: string) => {
    lending = lending.then(() => lendFonts(session, contextId, css)).catch(() => {});
    return lending;
  };
  const mainFrame = (await session.send('Page.getFrameTree')).frameTree.frame.id;
  session.on('CSS.styleSheetAdded', ({ header }) => {
    if (header.origin === 'regular') track(translateSheet(session, header, header.frameId === mainFrame ? shape : null, lend));
  });
  session.on('Runtime.bindingCalled', ({ name, payload, executionContextId }) => {
    if (name === FONT_BINDING) track(lend(executionContextId, payload));
  });
  await session.send('Runtime.enable');
  await session.send('Runtime.addBinding', { name: FONT_BINDING });
  await session.send('DOM.enable');
  await session.send('CSS.enable');
}

async function translateSheet(session: CDPSession, { styleSheetId, frameId }: { styleSheetId: string; frameId: string }, shape: WindowShape | null, lend: (contextId: number, css: string) => Promise<void>): Promise<void> {
  const { text } = await session.send('CSS.getStyleSheetText', { styleSheetId });
  const next = safariCss(text, shape);
  if (next !== text) await session.send('CSS.setStyleSheetText', { styleSheetId, text: next });
  if (!LENT_FAMILIES.some((family) => text.includes(family))) return;
  const { executionContextId } = await session.send('Page.createIsolatedWorld', { frameId, worldName: 'take-fonts' });
  await lend(executionContextId, text);
}

export async function sheetsTranslated(page: Page): Promise<void> {
  const pending = pendingSheets.get(page);
  while (pending?.size) await Promise.all(pending);
}
