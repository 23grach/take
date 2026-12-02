import type { Page } from 'playwright';

export function safariUnits(css: string): string {
  return css
    .split(/(@[a-z-]+[^{;]*[{;])/gi)
    .map((part, i) => (i % 2 ? part : part.replace(/(?<![\w.#-])(-?(?:\d+\.?\d*|\.\d+))([sld]?)vh(?![\w-])/g, (_, n: string, kind: string) => `calc(${n} * var(--take-${kind === 's' || kind === 'd' ? kind : 'l'}vh))`)))
    .join('');
}

export function safariWindow(units: (css: string) => string, { drawn, open, folded }: { drawn: number; open: number; folded: number }): void {
  type Lift = { by: number; base: string; inline: string; applied: string };
  let height = open;
  const room = () => drawn - height;
  const pinned = new Set<HTMLElement>();
  const lifted = new Map<HTMLElement, Lift>();

  const sizes = () => `:root { --take-lvh: ${folded / 100}px; --take-svh: ${open / 100}px; --take-dvh: ${height / 100}px; } html::after { content: ""; display: block; height: ${room()}px; }`;
  const style = document.createElement('style');
  style.id = 'take-safari-window';
  const ensureStyle = () => {
    if (style.textContent !== sizes()) style.textContent = sizes();
    if (document.documentElement && style.parentNode !== document.documentElement) document.documentElement.append(style);
  };

  const seen = (proto: object, name: string, adjust: (el: unknown, value: number) => number) => {
    const real = Object.getOwnPropertyDescriptor(proto, name)!;
    Object.defineProperty(proto, name, { ...real, get(this: unknown) { return adjust(this, real.get!.call(this)); } });
  };
  Object.defineProperty(window, 'innerHeight', { configurable: true, enumerable: true, get: () => height, set: () => {} });
  seen(Element.prototype, 'clientHeight', (el, h) => (el === document.scrollingElement ? h - room() : h));
  seen(Element.prototype, 'scrollHeight', (el, h) => (el === document.scrollingElement ? h - room() : h));
  seen(HTMLElement.prototype, 'offsetHeight', (el, h) => (el === document.documentElement ? h - room() : h));
  seen(VisualViewport.prototype, 'height', (_, h) => h - room());

  for (const proto of [CSSStyleSheet.prototype, CSSGroupingRule.prototype]) {
    const insert = proto.insertRule;
    proto.insertRule = function (this: CSSStyleSheet, rule: string, index?: number) { return insert.call(this, units(String(rule)), index); };
  }
  const { replace, replaceSync } = CSSStyleSheet.prototype;
  CSSStyleSheet.prototype.replace = function (this: CSSStyleSheet, text: string) { return replace.call(this, units(String(text))); };
  CSSStyleSheet.prototype.replaceSync = function (this: CSSStyleSheet, text: string) { replaceSync.call(this, units(String(text))); };
  const setProperty = CSSStyleDeclaration.prototype.setProperty;
  CSSStyleDeclaration.prototype.setProperty = function (this: CSSStyleDeclaration, name: string, value: string | null, priority?: string) {
    setProperty.call(this, name, value == null ? value : units(String(value)), priority);
  };
  const fixInline = (el: Element) => {
    const inline = el.getAttribute('style');
    if (inline && inline.includes('vh') && units(inline) !== inline) el.setAttribute('style', units(inline));
  };

  const scan = (root: Element) => {
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if (el.hasAttribute('style')) fixInline(el);
      if (el instanceof HTMLElement && /fixed|sticky/.test(getComputedStyle(el).position)) pinned.add(el);
    }
  };
  const insideLifted = (el: HTMLElement) => {
    for (let e = el.parentElement; e; e = e.parentElement) if (lifted.has(e)) return true;
    return false;
  };
  const wanted = (el: HTMLElement): number => {
    const style = getComputedStyle(el);
    if (!/fixed|sticky/.test(style.position) || insideLifted(el)) return 0;
    const by = room();
    const map = el.computedStyleMap();
    const anchored = String(map.get('top')) === 'auto' && String(map.get('bottom')) !== 'auto';
    const r = el.getBoundingClientRect();
    const now = lifted.get(el)?.by ?? 0;
    const [top, bottom] = [r.top + now, r.bottom + now];
    if (style.position === 'sticky') return anchored ? Math.min(by, Math.max(0, bottom - (drawn - by - parseFloat(style.bottom)))) : 0;
    if (anchored) return by;
    return r.width && r.height && top > 0 && bottom > drawn - by && bottom <= drawn + 1 ? by : 0;
  };
  const parts = (value: string) => (value === 'none' ? [] : value.match(/(?:[^\s()]|\((?:[^()]|\([^()]*\))*\))+/g) ?? []);
  const shifted = (base: string, by: number) => {
    const [x = '0px', y = '0px', z] = parts(base);
    return [x, `calc(${y} - ${by}px)`, ...(z ? [z] : [])].join(' ');
  };
  const slides = (style: CSSStyleDeclaration) =>
    style.transitionProperty.split(',').some((p) => /^(all|translate)$/.test(p.trim())) && style.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
  const apply = (el: HTMLElement, by: number) => {
    const had = lifted.get(el);
    const ours = had && el.style.translate === had.applied;
    if (!by) {
      if (had) {
        if (ours) el.style.translate = had.inline;
        lifted.delete(el);
      }
      return;
    }
    if (ours && had.by === by) return;
    const style = getComputedStyle(el);
    const base = ours ? had.base : style.translate;
    const inline = ours ? had.inline : el.style.translate;
    const applied = shifted(base, by);
    const instant = slides(style);
    const transition = el.style.transition;
    if (instant) el.style.transition = 'none';
    el.style.translate = applied;
    lifted.set(el, { by, base, inline, applied: el.style.translate });
    if (instant) {
      void getComputedStyle(el).translate;
      el.style.transition = transition;
    }
  };
  const follow = (els: Iterable<HTMLElement>) => {
    for (const el of els) {
      if (el.isConnected) apply(el, wanted(el));
      else {
        pinned.delete(el);
        lifted.delete(el);
      }
    }
  };
  const restyles = (n: Node) => n instanceof HTMLStyleElement || n instanceof HTMLLinkElement;
  new MutationObserver((records) => {
    ensureStyle();
    const roots = new Set<Element>();
    for (const r of records) {
      if (r.type === 'attributes' && r.target instanceof Element) roots.add(r.target);
      else if (restyles(r.target) || [...r.addedNodes, ...r.removedNodes].some(restyles)) roots.add(document.documentElement);
      else for (const n of r.addedNodes) if (n instanceof Element) roots.add(n);
    }
    const all = roots.has(document.documentElement) ? [document.documentElement] : [...roots].filter((root) => root.isConnected);
    for (const root of all) scan(root);
    follow([...pinned].filter((el) => all.some((root) => root.contains(el))));
  }).observe(document, { subtree: true, childList: true, attributes: true });
  const everything = () => {
    ensureStyle();
    if (document.documentElement) scan(document.documentElement);
    follow(pinned);
  };
  ensureStyle();
  document.addEventListener('load', (e) => restyles(e.target as Node) && everything(), true);
  document.addEventListener('DOMContentLoaded', everything);
  addEventListener('load', everything);
  Object.defineProperty(window, '__takeSafariWindow', {
    value: (next: number) => {
      if (next === height) return;
      height = next;
      ensureStyle();
      follow(pinned);
      dispatchEvent(new Event('resize'));
      visualViewport?.dispatchEvent(new Event('resize'));
    },
  });
  requestAnimationFrame(function keepLifting() {
    ensureStyle();
    follow(pinned);
    requestAnimationFrame(keepLifting);
  });
}

export const resizeSafariWindow = (page: Page, height: number) =>
  page.evaluate((h) => (window as unknown as { __takeSafariWindow: (h: number) => void }).__takeSafariWindow(h), height);

const pendingUnits = new WeakMap<Page, Set<Promise<unknown>>>();

export async function rewriteSafariUnits(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const pending = new Set<Promise<unknown>>();
  pendingUnits.set(page, pending);
  const rewrite = async (styleSheetId: string) => {
    const { text } = await cdp.send('CSS.getStyleSheetText', { styleSheetId });
    const next = safariUnits(text);
    if (next !== text) await cdp.send('CSS.setStyleSheetText', { styleSheetId, text: next });
  };
  cdp.on('CSS.styleSheetAdded', ({ header }) => {
    if (header.origin !== 'regular') return;
    const done = rewrite(header.styleSheetId).catch(() => {});
    pending.add(done);
    void done.then(() => pending.delete(done));
  });
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
}

export async function safariUnitsSettled(page: Page): Promise<void> {
  const pending = pendingUnits.get(page);
  while (pending?.size) await Promise.all(pending);
}
