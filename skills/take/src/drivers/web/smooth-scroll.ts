import { parentOf, withHelpers } from './page-function.ts';

export type GlidingWindow = Window & { __takeGlides?: Map<Element, (ms: number) => void> };

function chromeEase(along: number): number {
  let [from, to] = [0, 1];
  for (let i = 0; i < 20; i++) {
    const t = (from + to) / 2;
    if (3 * (1 - t) ** 2 * t * 0.4 + t ** 3 < along) from = t;
    else to = t;
  }
  return 3 * (1 - from) * from ** 2 + from ** 3;
}

function smoothScrolls(): void {
  const w = window as GlidingWindow & typeof globalThis;
  if (w.__takeGlides) return;
  const glides = (w.__takeGlides = new Map());
  const landed = new WeakMap<Element, number[]>();
  const { scrollTo, scrollIntoView } = Element.prototype;
  const root = () => document.scrollingElement ?? document.documentElement;
  const isSmooth = (el: Element, asked?: ScrollBehavior) =>
    asked === 'smooth' || (asked !== 'instant' && getComputedStyle(el === root() ? document.documentElement : el).scrollBehavior === 'smooth');
  const jumpTo = (el: Element, to: ScrollToOptions) => (scrollTo as (to: ScrollToOptions) => void).call(el, { ...to, behavior: 'instant' });
  const put = (el: Element, [left, top]: number[]) => jumpTo(el, { left, top });
  const at = (el: Element) => [el.scrollLeft, el.scrollTop];
  const chainOf = (el: Element) => {
    const chain = [root()];
    for (let e = parentOf(el); e; e = parentOf(e)) if (e !== chain[0]) chain.push(e);
    return chain;
  };

  const start = (el: Element, from: number[], to: number[]) => {
    const { style } = el as HTMLElement;
    const snap = getComputedStyle(el).scrollSnapType === 'none' ? null : ([style.getPropertyValue('scroll-snap-type'), style.getPropertyPriority('scroll-snap-type')] as const);
    if (snap) style.setProperty('scroll-snap-type', 'none', 'important');
    put(el, from);
    let last = at(el);
    let gone = -1;
    const length = (Math.min(Math.sqrt(Math.max(...to.map((v, i) => Math.abs(v - from[i])))), 90) / 60) * 1000;
    const end = () => {
      glides.delete(el);
      if (snap) style.setProperty('scroll-snap-type', ...snap);
    };
    glides.set(el, Object.assign((ms: number) => {
      const taken = at(el).some((v, i) => Math.abs(v - last[i]) > 1);
      if (taken || gone === length) end();
      if (taken) return;
      if (gone === length) {
        landed.set(el, last);
        return void (el === root() ? document : el).dispatchEvent(new Event('scrollend', { bubbles: el === root() }));
      }
      gone = gone < 0 ? 0 : Math.min(length, gone + ms);
      const share = chromeEase(gone / length);
      put(el, from.map((v, i) => v + (to[i] - v) * share));
      last = at(el);
    }, { end }));
  };
  const withoutSmoothStyle = (els: Element[], jump: () => void) => {
    const styles = els.map((el) => ((el === root() ? document.documentElement : el) as HTMLElement).style);
    const written = styles.map((style) => [style.getPropertyValue('scroll-behavior'), style.getPropertyPriority('scroll-behavior')] as const);
    for (const style of styles) style.setProperty('scroll-behavior', 'auto', 'important');
    jump();
    els.forEach(at);
    styles.forEach((style, i) => style.setProperty('scroll-behavior', ...written[i]));
  };
  const glide = (els: Element[], asked: ScrollBehavior | undefined, jump: () => void) => {
    const moving = els.filter((el) => isSmooth(el, asked)).map((el) => ({ el, from: at(el) }));
    for (const { el } of moving) glides.get(el)?.end();
    jump();
    for (const { el, from } of moving) {
      const to = at(el);
      if (to.some((v, i) => v !== from[i])) start(el, from, to);
    }
  };

  for (const name of ['scroll', 'scrollTo', 'scrollBy'] as const) {
    const [onElement, onWindow] = [Element.prototype[name], w[name]] as ((...a: unknown[]) => void)[];
    const run = (el: Element, a: unknown[], plain: () => void) => {
      const options = (a.length > 1 ? { left: a[0], top: a[1] } : a[0]) as ScrollToOptions | undefined;
      if (!isSmooth(el, options?.behavior)) return plain();
      glide([el], options?.behavior, () => onElement.call(el, { ...options, behavior: 'instant' }));
    };
    Element.prototype[name] = function (this: Element, ...a: unknown[]) {
      run(this, a, () => onElement.apply(this, a));
    };
    w[name] = (...a: unknown[]) => run(root(), a, () => onWindow.apply(w, a));
  }
  Element.prototype.scrollIntoView = function (this: Element, how?: boolean | ScrollIntoViewOptions) {
    const options = typeof how === 'object' ? how : { block: how === false ? ('end' as const) : ('start' as const) };
    const chain = chainOf(this);
    if (!chain.some((el) => isSmooth(el, options?.behavior))) return scrollIntoView.call(this, how);
    glide(chain, options?.behavior, () => scrollIntoView.call(this, { ...options, behavior: 'instant' }));
  };
  for (const [name, side] of [['scrollTop', 'top'], ['scrollLeft', 'left']] as const) {
    const own = Object.getOwnPropertyDescriptor(Element.prototype, name)!;
    Object.defineProperty(Element.prototype, name, {
      ...own,
      set(this: Element, to: number) {
        if (isSmooth(this)) glide([this], undefined, () => jumpTo(this, { [side]: Number(to) }));
        else own.set!.call(this, to);
      },
    });
  }

  addEventListener('click', (e) => {
    const link = e.composedPath().find((el) => el instanceof HTMLAnchorElement);
    const [page, name] = link?.href.split('#') ?? [];
    if (!link || name === undefined || page !== location.href.split('#')[0] || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || !['', '_self'].includes(link.target)) return;
    const target = document.getElementById(name) ?? document.getElementById(decodeURIComponent(name)) ?? document.getElementsByName(name)[0];
    const chain = target ? chainOf(target) : [root()];
    const smooth = chain.filter((el) => isSmooth(el));
    if (!smooth.length) return;
    e.preventDefault();
    glide(smooth, undefined, () => withoutSmoothStyle(smooth, () => (location.href = link.href)));
  });
  addEventListener('scrollend', (e) => {
    const el = e.target === document ? root() : (e.target as Element);
    if (e.isTrusted && (glides.has(el) || landed.get(el)?.join() === at(el).join())) e.stopImmediatePropagation();
    else if (e.isTrusted) landed.delete(el);
  }, true);
}

export const smoothScrollsWithTime = withHelpers(smoothScrolls, parentOf, chromeEase);
