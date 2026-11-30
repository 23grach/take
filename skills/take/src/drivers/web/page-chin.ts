export function pageChin(): string | null {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  paint.canvas.width = paint.canvas.height = 1;
  const painted = (bg: string) => {
    paint.globalAlpha = 1;
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = bg;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return a ? `rgb(${r} ${g} ${b} / ${+(a / 255).toFixed(3)})` : null;
  };
  const alphaOf = (bg: string) => {
    const slash = /\/\s*([\d.]+)(%)?/.exec(bg);
    if (slash) return slash[2] ? Number(slash[1]) / 100 : Number(slash[1]);
    const nums = bg.match(/[\d.]+/g);
    return nums ? (nums.length >= 4 ? Number(nums[3]) : 1) : 0;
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
  const bars: Element[] = [];
  const walk = (root: ParentNode) => {
    for (const el of root.querySelectorAll('*')) {
      const style = getComputedStyle(el);
      const veil = style.backdropFilter || style.getPropertyValue('-webkit-backdrop-filter');
      if (style.position === 'fixed' && style.visibility === 'visible' && shown(el) && (!veil || veil === 'none') && alphaOf(style.backgroundColor) >= 0.95) {
        const map = el.computedStyleMap();
        if (String(map.get('top')) === 'auto' && String(map.get('bottom')) !== 'auto') {
          const r = el.getBoundingClientRect();
          if (r.width >= innerWidth * 0.88 && r.height >= 11) bars.push(el);
        }
      }
      if (el.shadowRoot) walk(el.shadowRoot);
    }
  };
  walk(document);
  if (!bars.length) return null;
  const bottom = Math.max(...bars.map((el) => el.getBoundingClientRect().bottom));
  const row = bars.filter((el) => bottom - el.getBoundingClientRect().bottom <= 0.5);
  const y = Math.min(innerHeight - 1, Math.max(0, bottom - 1));
  for (const hit of document.elementsFromPoint(innerWidth / 2, y)) {
    for (let n: Node | null = hit; n instanceof Element; ) {
      if (row.includes(n)) return painted(getComputedStyle(n).backgroundColor);
      const root = n.getRootNode();
      n = n.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    }
  }
  return painted(getComputedStyle(row[0]).backgroundColor);
}
