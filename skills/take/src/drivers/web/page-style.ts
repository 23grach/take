export type StyledWindow = Window & { __takeStyles?: Map<string, CSSStyleSheet> };

export function addPageStyle([id, css]: [string, string]): void {
  const page = window as StyledWindow;
  if (!page.__takeStyles) {
    const styles = (page.__takeStyles = new Map<string, CSSStyleSheet>());
    const real = Object.getOwnPropertyDescriptor(Document.prototype, 'adoptedStyleSheets')!;
    Object.defineProperty(Document.prototype, 'adoptedStyleSheets', {
      ...real,
      set(this: Document, sheets: CSSStyleSheet[]) {
        const ours = this === document ? [...styles.values()] : [];
        real.set!.call(this, [...[...sheets].filter((sheet) => !ours.includes(sheet)), ...ours]);
      },
    });
  }
  if (page.__takeStyles.has(id)) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  page.__takeStyles.set(id, sheet);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets];
}

export function togglePageStyle([id, on]: [string, boolean]): void {
  const sheet = (window as StyledWindow).__takeStyles?.get(id);
  if (sheet) sheet.disabled = !on;
}

export function styleFocusedComponent(id: string): void {
  addEventListener('focusin', (e) => {
    const root = (e.composedPath()[0] as Node).getRootNode();
    const sheet = (window as StyledWindow).__takeStyles?.get(id);
    if (sheet && root instanceof ShadowRoot && !root.adoptedStyleSheets.includes(sheet)) root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
  }, true);
}
