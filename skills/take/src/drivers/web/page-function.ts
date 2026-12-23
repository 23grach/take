type InPage = (...args: never[]) => unknown;

export function withHelpers<F extends InPage>(main: F, ...helpers: InPage[]): F {
  const source = `(...args) => { ${helpers.join('\n')}\n return (${main})(...args); }`;
  return Object.assign((() => {}) as unknown as F, { toString: () => source });
}

export function elementAt(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  for (;;) {
    const inner = el?.shadowRoot?.elementFromPoint(x, y);
    if (!inner || inner === el) return el;
    el = inner;
  }
}

export function parentOf(el: Element): Element | null {
  return el.assignedSlot ?? el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
}

export function holds(outer: Element, inner: Element): boolean {
  for (let el: Element | null = inner; el; el = parentOf(el)) if (el === outer) return true;
  return false;
}

export function focusedElement(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}
