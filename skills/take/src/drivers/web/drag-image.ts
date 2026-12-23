import type { BrowserContext } from 'playwright-core';

function drawDraggedCard(): void {
  const LIMIT = 600;
  const SEEN_THROUGH = 0.75;
  let given: { el: Element; x: number; y: number } | undefined;
  let card: { holder: HTMLElement; x: number; y: number } | undefined;

  const lookOf = (style: CSSStyleDeclaration) => `${[...style].map((name) => `${name}:${style.getPropertyValue(name)}`).join(';')};transition:none;animation:none;pointer-events:none;`;

  const copyOf = (from: Element, rules: string[]): Element => {
    const to = (from.localName.includes('-') || from.localName === 'slot' ? document.createElement('div') : from.cloneNode(false)) as HTMLElement;
    const style = getComputedStyle(from);
    to.setAttribute('style', lookOf(style));
    to.className = `n${rules.length}`;
    rules.push(...['before', 'after'].map((part) => {
      const drawn = getComputedStyle(from, `::${part}`);
      return drawn.content === 'none' || drawn.content === 'normal' ? '' : `.${to.className}::${part} {${lookOf(drawn)}}`;
    }));
    if (from instanceof HTMLCanvasElement) (to as HTMLCanvasElement).getContext('2d')?.drawImage(from, 0, 0);
    if (from instanceof HTMLInputElement || from instanceof HTMLTextAreaElement) (to as HTMLInputElement).value = from.value;
    const inside = from.shadowRoot?.childNodes ?? (from instanceof HTMLSlotElement && from.assignedNodes().length ? from.assignedNodes() : from.childNodes);
    for (const child of inside) {
      if (child instanceof Text) to.append(child.data);
      else if (child instanceof Element && !/^(script|style|iframe)$/.test(child.localName) && rules.length < 2 * LIMIT) to.append(copyOf(child, rules));
    }
    return to;
  };

  const putDown = () => {
    card?.holder.remove();
    card = undefined;
  };

  const follow = (e: DragEvent) => {
    if (card) card.holder.style.translate = `${e.clientX - card.x}px ${e.clientY - card.y}px`;
  };

  const pickUp = (e: DragEvent) => {
    putDown();
    const el = given?.el ?? e.target;
    if (e.defaultPrevented || !(el instanceof Element)) return;
    const box = el.getBoundingClientRect();
    const picture = el instanceof HTMLImageElement && !el.isConnected;
    const [width, height] = picture ? [el.naturalWidth, el.naturalHeight] : [box.width, box.height];
    if (width < 2 || height < 2) return;
    const rules: string[] = [];
    const copy = copyOf(el, rules) as HTMLElement;
    if (picture) copy.setAttribute('style', '');
    Object.assign(copy.style, { position: 'static', margin: '0', transform: 'none', translate: 'none', scale: 'none', opacity: '1' });
    const holder = document.createElement('div');
    holder.popover = 'manual';
    holder.setAttribute('style', `all: initial; position: fixed; inset: 0 auto auto 0; width: ${width}px; height: ${height}px; overflow: visible; pointer-events: none; opacity: ${SEEN_THROUGH};`);
    const inside = holder.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rules.join('\n'));
    inside.adoptedStyleSheets = [sheet];
    inside.append(copy);
    document.documentElement.append(holder);
    holder.showPopover();
    card = { holder, x: given?.x ?? e.clientX - box.x, y: given?.y ?? e.clientY - box.y };
    follow(e);
  };

  const setDragImage = DataTransfer.prototype.setDragImage;
  DataTransfer.prototype.setDragImage = function (el, x, y) {
    given = { el, x, y };
    setDragImage.call(this, el, x, y);
  };
  addEventListener('dragstart', (e) => ((given = undefined), pickUp(e)), true);
  addEventListener('dragstart', pickUp);
  addEventListener('dragenter', follow, true);
  addEventListener('dragover', follow, true);
  addEventListener('drop', putDown, true);
  addEventListener('dragend', putDown, true);
}

export const showDraggedCards = (context: BrowserContext) => context.addInitScript(drawDraggedCard);
