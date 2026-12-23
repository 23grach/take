export function rootsIn(root: Document | ShadowRoot): (Document | ShadowRoot)[] {
  const roots = [root];
  for (const el of root.querySelectorAll('*')) {
    const inside = el.shadowRoot ?? ('contentDocument' in el ? (el as HTMLIFrameElement).contentDocument : null);
    if (inside) roots.push(...rootsIn(inside));
  }
  return roots;
}
