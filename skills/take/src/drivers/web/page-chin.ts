export function pageChin(): string | null {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  paint.canvas.width = paint.canvas.height = 1;
  const opaque = (bg: string) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = bg;
    paint.fillRect(0, 0, 1, 1);
    return paint.getImageData(0, 0, 1, 1).data[3] > 0;
  };
  const shown = (el: Element) => {
    let o = 1;
    for (let n: Node | null = el; n instanceof Element && o > 0.1; ) {
      o *= Number(getComputedStyle(n).opacity);
      const root = n.getRootNode();
      n = n.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
    return o > 0.1;
  };
  const bars: { el: HTMLElement; bottom: number }[] = [];
  const walk = (root: ParentNode) => {
    for (const el of root.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      if (el instanceof HTMLElement && /fixed|sticky/.test(style.position) && style.visibility === 'visible' && shown(el)) {
        const map = el.computedStyleMap();
        const bottom = parseFloat(String(map.get('bottom')));
        if (String(map.get('top')) === 'auto' && !Number.isNaN(bottom) && el.offsetWidth >= innerWidth * 0.88 && el.offsetHeight >= 11) bars.push({ el, bottom });
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  if (!bars.length) return null;
  const lowest = Math.min(...bars.map((b) => b.bottom));
  const bar = bars.filter((b) => b.bottom === lowest).at(-1)!.el;
  const page = [document.documentElement, document.body].map((el) => el && getComputedStyle(el).backgroundColor).find((bg) => bg && opaque(bg)) ?? '#fff';
  paint.fillStyle = '#fff';
  paint.fillRect(0, 0, 1, 1);
  paint.fillStyle = page;
  paint.fillRect(0, 0, 1, 1);
  paint.fillStyle = getComputedStyle(bar).backgroundColor;
  paint.fillRect(0, 0, 1, 1);
  const [r, g, b] = paint.getImageData(0, 0, 1, 1).data;
  return `rgb(${r} ${g} ${b} / 1)`;
}
