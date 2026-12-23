import type { Page } from 'playwright-core';

export function siteOf(host: string): string {
  const parts = host.toLowerCase().split('.').filter(Boolean);
  if (parts.length <= 2 || /^\d+$/.test(parts.at(-1)!)) return parts.join('.');
  const second = parts.at(-2)!;
  const keep = parts.at(-1)!.length === 2 && ['co', 'com', 'net', 'org', 'gov', 'ac', 'edu'].includes(second) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

const RECOVERED_BY_REACT = /Minified React error #(418|419|421|422|423|425)\b|Hydration failed|hydrat\w* (mismatch|error)|server.rendered (HTML|text) didn't match|Text content does not match server-rendered/i;

export const recovered = (error: Error) => RECOVERED_BY_REACT.test(error.message);

export function ownError(error: Error, pageUrl: string): boolean {
  let site: string;
  try {
    site = siteOf(new URL(pageUrl).hostname);
  } catch {
    return true;
  }
  const urls = [...(error.stack ?? '').matchAll(/\bhttps?:\/\/[^\s)'"]+/g)].map((m) => m[0]);
  const own = urls.some((u) => {
    try {
      const url = new URL(u);
      return siteOf(url.hostname) === site && !url.pathname.startsWith('/cdn-cgi/');
    } catch {
      return true;
    }
  });
  return urls.length === 0 || own;
}

function brokenScreenHere(): string | undefined {
  const crashed = document.querySelector('vite-error-overlay, #webpack-dev-server-client-overlay') || /^\s*Application error: a (client|server)-side exception/.test(document.body?.innerText ?? '');
  if (crashed) return 'its error screen';

  const drawn = 'img, svg, canvas, video, iframe, object, embed, input, textarea, select, button';
  const range = document.createRange();
  const onScreen = (r: DOMRect) => r.width > 1 && r.height > 1 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  const says = (el: Element) => [...el.childNodes].some((node) => {
    if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return false;
    range.selectNodeContents(node);
    return onScreen(range.getBoundingClientRect());
  });
  const sealed = (el: Element) => el.localName.includes('-') && !el.shadowRoot && !el.childNodes.length;
  const shows = (el: Element) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && (says(el) || ((el.matches(drawn) || sealed(el) || getComputedStyle(el).backgroundImage !== 'none') && onScreen(el.getBoundingClientRect())));
  const empty = (root: Document | ShadowRoot): boolean => ![...root.querySelectorAll('*')].some((el) => shows(el) || (el.shadowRoot && !empty(el.shadowRoot)));
  return empty(document) ? 'an empty page' : undefined;
}

export const brokenScreen = (page: Page) => page.evaluate(brokenScreenHere).catch(() => undefined);

export function reportTimerErrors(): void {
  type Called = { timerFound: boolean; error?: unknown };
  const clock = (globalThis as { __pwClock?: { controller?: { _callFirstTimer(before: number): Promise<Called>; __takeReports?: true } } }).__pwClock?.controller;
  if (!clock || clock.__takeReports) return;
  clock.__takeReports = true;
  const call = clock._callFirstTimer.bind(clock);
  clock._callFirstTimer = async (before) => {
    const { timerFound, error } = await call(before);
    if (error !== undefined) reportError(error);
    return { timerFound };
  };
}
