export type EdgeSide = 'top' | 'bottom';
export type EdgeColor = string | { sampled: string } | null;
export interface PageEdges {
  page: string;
  top: EdgeColor;
  bottom: EdgeColor;
}

type Paint = [number, number, number, number];
interface EdgeSource {
  element: Element | null;
  color: EdgeColor;
  lasts: boolean;
}
interface EdgeMemory {
  changed: boolean;
  moving: Animation[];
  scrolled: string;
  background(el: Element, pseudo?: string): Paint;
  paintOf(color: string): Paint;
  over(a: Paint, b: Paint): Paint;
  top: EdgeSource;
  bottom: EdgeSource;
}

export interface EdgePoints {
  page: Paint;
  top: [number, number];
  bottom: [number, number];
  scrolled: [number, number];
}

export function edgesDue(): EdgePoints | null {
  const [settling, frame, inset] = [33, 17, 4];
  const w = window as unknown as { __takeEdges?: EdgeMemory };
  if (!w.__takeEdges) {
    const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    canvas.canvas.width = canvas.canvas.height = 1;
    const paintOf = (color: string): Paint => {
      const plain = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
      if (plain) return [Number(plain[1]), Number(plain[2]), Number(plain[3]), Math.round(Number(plain[4] ?? 1) * 255)];
      canvas.clearRect(0, 0, 1, 1);
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
      return [...canvas.getImageData(0, 0, 1, 1).data] as Paint;
    };
    const over = (a: Paint, b: Paint): Paint => {
      const [upper, lower] = [a[3] / 255, (b[3] / 255) * (1 - a[3] / 255)];
      const alpha = upper + lower;
      const mixed = (i: number) => (alpha ? Math.floor((a[i] * upper + b[i] * lower) / alpha + 1e-6) : 0);
      return [mixed(0), mixed(1), mixed(2), Math.round(alpha * 255)];
    };
    const background = (el: Element, pseudo?: string) => paintOf(getComputedStyle(el, pseudo).backgroundColor);
    const fresh: EdgeMemory = { changed: true, moving: [], scrolled: '', background, paintOf, over, top: { element: null, color: null, lasts: false }, bottom: { element: null, color: null, lasts: false } };
    Object.defineProperty(window, '__takeEdges', { value: fresh });
    new MutationObserver(() => void (fresh.changed = true)).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }
  const memory = w.__takeEdges!;
  const offMain = new Set(['transform', 'translate', 'rotate', 'scale', 'opacity', 'filter', 'backdropFilter', 'offset', 'computedOffset', 'easing', 'composite']);
  const moving = document.getAnimations().filter((a) => a.playState === 'running' && a.timeline && !('axis' in a.timeline));
  const smooth = moving.every((a) => (a.effect as KeyframeEffect).getKeyframes().every((k) => Object.keys(k).every((name) => offMain.has(name))));
  const settled = moving.some((a) => Math.abs(Number(a.currentTime) - settling) < frame / 2);
  const finished = memory.moving.some((a) => !moving.includes(a));
  const scrolled = `${scrollX} ${scrollY} ${innerHeight}`;
  const due = !moving.length || !smooth || settled || finished || memory.changed || scrolled !== memory.scrolled;
  Object.assign(memory, { changed: false, moving, scrolled });
  if (!due) return null;
  const root = document.documentElement;
  const own = getComputedStyle(root).colorScheme;
  const scheme = own === 'normal' ? document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content ?? '' : own;
  const dark = /dark/.test(scheme) && (!/light/.test(scheme) || matchMedia('(prefers-color-scheme: dark)').matches);
  const page = [root, document.body].filter(Boolean).reduce<Paint>((under, el) => memory.over(memory.background(el), under), dark ? [18, 18, 18, 255] : [255, 255, 255, 255]);
  return { page, top: [innerWidth / 2, inset], bottom: [innerWidth / 2, innerHeight - inset], scrolled: [scrollX, scrollY] };
}

export function readEdge(node: Node | { element: Element } | null, side: EdgeSide, [x, y]: [number, number], page: Paint, tallest: number): EdgeColor {
  type Kind = 'bar' | 'sidebar' | 'dim' | 'full' | 'none';
  const [hidden, solid, samples, majority, tallestBar] = [0.1, 0.75, 29, 0.67, 0.25];
  const { innerWidth, innerHeight, document } = window.top!;
  const { background, paintOf, over, [side]: memory } = (window.top as unknown as { __takeEdges: EdgeMemory }).__takeEdges;
  const above = (el: Element): Element | null => el.assignedSlot ?? el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
  const upFrom = (el: Element | null, last: Element | null = null) => {
    const chain: Element[] = [];
    for (let e = el; e; e = e === last ? null : above(e)) chain.push(e);
    return chain;
  };
  const text = ([r, g, b]: Paint) => `rgb(${r} ${g} ${b})`;

  const share = (el: Element, along: 'width' | 'height') => el.getBoundingClientRect()[along] / (along === 'width' ? innerWidth : innerHeight);
  const wide = (el: Element) => share(el, 'width') >= 0.9;
  const pinned = (el: Element) => /fixed|sticky/.test(getComputedStyle(el).position);
  const opacity = (el: Element) => {
    const from = el.getAnimations().find((a) => a.playState === 'running' && (a.effect as KeyframeEffect).getKeyframes().some((k) => k.opacity !== undefined));
    return Number((from?.effect as KeyframeEffect | undefined)?.getKeyframes()[0].opacity ?? getComputedStyle(el).opacity);
  };
  const image = (el: Element, pseudo?: string) => getComputedStyle(el, pseudo).backgroundImage !== 'none';
  const framed = (el: Element) => {
    if (el.tagName !== 'IFRAME') return false;
    const inside = (el as HTMLIFrameElement).contentDocument;
    const box = el.getBoundingClientRect();
    return !inside || [inside.body, ...upFrom(inside.elementFromPoint(x - box.left, y - box.top))].some((e) => background(e)[3] > 0 || image(e));
  };
  const drawn = (el: Element) => framed(el) || image(el) || ['::before', '::after'].some((p) => getComputedStyle(el, p).content !== 'none' && (image(el, p) || background(el, p)[3] > 0));
  const blurs = (el: Element) => getComputedStyle(el).backdropFilter !== 'none';
  const unseen = (el: Element) => getComputedStyle(el).visibility !== 'visible' || opacity(el) < hidden || (!background(el)[3] && !drawn(el) && !blurs(el) && !el.childNodes.length && !/^(IMG|VIDEO|CANVAS|IFRAME|SVG)$/i.test(el.tagName));

  const kindOf = (el: Element): Kind => {
    if (unseen(el)) return 'none';
    const [width, height] = [share(el, 'width'), share(el, 'height')];
    const alpha = background(el)[3];
    if (width >= 0.9 && height >= 0.9 && alpha && !el.childNodes.length && (alpha < 255 || opacity(el) < 1)) return 'dim';
    if (width < 0.9) return height >= 0.9 ? 'sidebar' : 'none';
    if (el.getBoundingClientRect().height > tallest * 1.05) return 'none';
    if (height < 0.9 || width > 1.05) return 'bar';
    return Number(getComputedStyle(el).zIndex) < 0 ? 'none' : 'full';
  };

  const colorOf = (chain: Element[]): Paint | null => {
    let color: Paint | null = null;
    for (const el of chain) {
      const paint = background(el);
      const { width, height } = el.getBoundingClientRect();
      if (paint[3] && width > 10 && height > 10 && wide(el)) color = color ? over(color, paint) : paint;
      if (color?.[3] === 255) break;
    }
    return color;
  };

  const deepest = (px: number, py: number) => {
    let el = document.elementFromPoint(px, py);
    for (let inner = el?.shadowRoot?.elementFromPoint(px, py); inner && inner !== el; inner = el?.shadowRoot?.elementFromPoint(px, py)) el = inner;
    return el;
  };
  const strip = (): 'clear' | 'mixed' | 'drawn' | Paint => {
    const step = innerWidth / (samples - 0.5);
    const seen = Array.from({ length: samples }, (_, i) => {
      const chain = upFrom(deepest(Math.min(innerWidth - 1, step * (i + 1)), y));
      const last = chain.findLastIndex((el) => pinned(el) && !unseen(el));
      const layers = chain.slice(0, last + 1);
      const paint = layers.map((el) => background(el)).reduce<Paint>((upper, lower) => over(upper, lower), [0, 0, 0, 0]);
      return layers.some(drawn) && paint[3] < 255 ? 'drawn' : paint[3] ? paint.join(' ') : 'clear';
    });
    const most = seen.find((s) => seen.filter((other) => other === s).length > samples * majority);
    if (!most) return 'mixed';
    return most === 'clear' || most === 'drawn' ? most : (most.split(' ').map(Number) as Paint);
  };

  const remember = (element: Element | null, color: EdgeColor) => {
    Object.assign(memory, { element, color, lasts: !!element && kindOf(element) === 'bar' && upFrom(hit, element).every((el) => share(el, 'height') <= tallestBar) });
    return color;
  };
  const keep = (): EdgeColor => {
    const el = memory.element;
    const shown = memory.lasts && el?.isConnected && el.getClientRects().length && (getComputedStyle(el).visibility === 'visible' || el.tagName === (side === 'top' ? 'HEADER' : 'FOOTER'));
    return shown ? memory.color : remember(null, null);
  };

  const containerOf = (hit: Element | null) => {
    const chain = upFrom(hit);
    const found = chain.find((el) => pinned(el) && kindOf(el) !== 'none');
    return { found, ignored: chain.some((el) => pinned(el) && kindOf(el) === 'none' && getComputedStyle(el).pointerEvents === 'none') };
  };

  let hit = node === null ? deepest(x, y) : 'element' in node ? node.element : node instanceof Element ? node : node.parentElement;
  while (hit && hit.ownerDocument.defaultView !== window.top) hit = hit.ownerDocument.defaultView?.frameElement ?? null;
  if (hit?.matches(':modal, :popover-open')) {
    const style = getComputedStyle(hit, '::backdrop');
    const dim = Number(style.opacity) < hidden ? ([0, 0, 0, 0] as Paint) : paintOf(style.backgroundColor);
    return remember(hit, memory.color ?? text(over(dim, page)));
  }
  let { found, ignored } = containerOf(hit);
  if (!found && ignored) [hit, found] = [deepest(x, y), containerOf(deepest(x, y)).found];
  if (!found) return keep();

  const chain = upFrom(hit, found);
  const kind = kindOf(found);
  if (memory.color !== null && kind !== 'bar') return remember(found, memory.color);
  if (chain.some(blurs)) return remember(found, text(page));
  const color = colorOf(chain);
  if (color) return remember(found, text(kind !== 'dim' && color[3] / 255 >= solid ? color : over(color, page)));
  if (memory.element === found && memory.color !== null) return memory.color;
  if (chain.some((el) => wide(el) && drawn(el))) return remember(found, { sampled: text(page) });
  const sampled = strip();
  if (sampled === 'clear') return memory.color === null ? remember(found, null) : keep();
  if (sampled === 'drawn') return remember(found, { sampled: text(page) });
  return remember(found, text(sampled === 'mixed' ? page : sampled[3] / 255 >= solid ? sampled : over(sampled, page)));
}
