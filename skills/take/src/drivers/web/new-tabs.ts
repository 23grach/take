export function openInThisTab(): void {
  const w = globalThis as typeof globalThis & { __takeOneTab?: true };
  if (w.__takeOneTab || typeof HTMLElement === 'undefined') return;
  w.__takeOneTab = true;
  const ALLOWED_AFTER_INPUT_MS = 5000;
  let input = -Infinity;
  for (const type of ['keydown', 'mousedown', 'pointerup']) addEventListener(type, (e) => { if (e.isTrusted) input = performance.now(); }, true);

  const isNewTab = (name: string) => !/^(_self|_parent|_top)?$/i.test(name) && name !== window.name && !document.querySelector(`:is(iframe, frame)[name="${CSS.escape(name)}"]`);

  const changed: (() => void)[] = [];
  const later = new MessageChannel();
  later.port1.onmessage = () => changed.shift()?.();
  addEventListener('click', (e) => {
    const link = e.composedPath().find((el) => el instanceof HTMLAnchorElement || el instanceof HTMLAreaElement);
    if (!link?.href || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    const own = link.getAttribute('target');
    if (!isNewTab(own ?? document.querySelector('base[target]')?.getAttribute('target') ?? '')) return;
    link.setAttribute('target', '_top');
    changed.push(() => (own === null ? link.removeAttribute('target') : link.setAttribute('target', own)));
    later.port2.postMessage(0);
  }, true);

  const open = window.open;
  window.open = function (url, name, features = '') {
    const wholeTab = features.split(',').every((feature) => /^\s*((noopener|noreferrer)\s*(=.*)?)?$/i.test(feature));
    const asked = performance.now() - input < ALLOWED_AFTER_INPUT_MS;
    const here = asked && wholeTab && url && `${url}` !== 'about:blank' && isNewTab(name || '_blank');
    return here ? open.call(window, url, '_top') : open.call(window, url, name, features);
  };
}
