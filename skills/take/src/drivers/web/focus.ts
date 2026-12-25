import type { Locator, Page } from 'playwright-core';
import { PAGE_LIMITS, type Focus, type Room, type Target } from '../../take/format.ts';
import type { Box } from './events.ts';
import { needsTint } from './ground.ts';
import { withHelpers } from './page-function.ts';
import { addPageStyle, type StyledWindow } from './page-style.ts';
import { rootsIn } from './roots.ts';
import { SCROLL_HELPERS, takesScroll } from './scroll-owner.ts';
import { describe, locate, matches } from './targets.ts';
import { TakeError } from './take-error.ts';

export interface FocusTokens {
  size: [number, number];
  background: string;
  tinted: string;
  maxZoom: number;
}

export interface FocusLook extends FocusTokens {
  output: [number, number];
}

export function focusRegion(element: Box, [top, right, bottom, left]: Room, [W, H]: [number, number], maxZoom: number): Box {
  const aspect = W / H;
  const across = element.width + 2 * Math.max(left, right);
  const down = element.height + 2 * Math.max(top, bottom);
  const width = Math.max(across, down * aspect, W / maxZoom);
  const r = (n: number) => Math.round(n * 100) / 100;
  return { x: r(element.x + element.width / 2 - width / 2), y: r(element.y + element.height / 2 - width / aspect / 2), width: r(width), height: r(width / aspect) };
}

export function clipToViewport(region: Box, [vw, vh]: [number, number]): Box {
  const x = Math.max(0, region.x);
  const y = Math.max(0, region.y);
  return { x, y, width: Math.min(vw, region.x + region.width) - x, height: Math.min(vh, region.y + region.height) - y };
}

const ALONE = 'take-focus';

const aloneOn = ([light, dark]: string[], still: boolean) => `[data-take-off] { visibility: hidden !important; } :where([data-take-on]) { visibility: visible; }
:where(html) { color-scheme: light dark; }
html { background: light-dark(${light}, ${dark}) !important; box-sizing: content-box !important; width: 100% !important; padding: 100vh 100vw !important; ${still ? 'transition: none !important; ' : ''}}`;

function repaint([id, css]: [string, string]): string {
  (window as StyledWindow).__takeStyles!.get(id)!.replaceSync(css);
  return getComputedStyle(document.documentElement).backgroundColor;
}

function hideAllBut(element: Element, id: string): void {
  const isEmpty = (el: Element) => {
    const { width, height } = el.getBoundingClientRect();
    return !(width * height);
  };
  const opensLater = (el: Element) => {
    const { position } = getComputedStyle(el);
    if (position !== 'absolute' && position !== 'fixed') return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
    if ([el, ...el.querySelectorAll('*')].every(isEmpty)) return true;
    const { top, right, bottom, left } = el.getBoundingClientRect();
    return position === 'fixed' ? bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth : bottom + scrollY <= 0 || right + scrollX <= 0;
  };
  const home = element.getRootNode() === document ? document.body : (element.getRootNode() as ShadowRoot);
  const alike = (parent: ParentNode, el: Element) => [...parent.children].filter((child) => child.localName === el.localName);
  const line: { el: Element; nth: number }[] = [];
  for (let el: Element | null = element; el && el !== home; el = el.parentElement) line.push({ el, nth: alike(el.parentNode!, el).indexOf(el) });
  const filmed = () => line[0].el;
  const followReplaced = () => {
    if (filmed().isConnected) return;
    const standing = line.findIndex(({ el }) => el.isConnected);
    for (let i = (standing < 0 ? line.length : standing) - 1; i >= 0; i--) {
      const { el, nth } = line[i];
      const parent: ParentNode = line[i + 1]?.el ?? home;
      const added = [...parent.children].filter((child) => !child.matches('[data-take-on], [data-take-off], script, style, link, template'));
      const same = alike(parent, el);
      const next = added.includes(same[nth]) ? same[nth] : added.find((child) => same.includes(child)) ?? (i ? undefined : added[0]);
      if (!next) return;
      line[i].el = next;
    }
    filmed().setAttribute('data-take-on', '');
  };
  const floats = (el: Element) => {
    const { position } = getComputedStyle(el);
    return position === 'fixed' || (position === 'absolute' && [document.body, null].includes((el as HTMLElement).offsetParent as HTMLElement | null));
  };
  const place = (added: Element, part: HTMLElement | ShadowRoot) => {
    if (added.parentElement?.closest('[data-take-on]')) return;
    const own = [added, ...added.querySelectorAll('*')].filter((el) => !filmed().contains(el));
    const shown = added.parentNode === part && !added.contains(filmed()) ? [added] : own.filter(floats);
    for (const el of shown) el.setAttribute('data-take-on', '');
    for (const el of own) if (!shown.some((s) => s.contains(el))) el.setAttribute('data-take-off', '');
  };
  const hideIn = (part: HTMLElement | ShadowRoot) => {
    const others = [...part.querySelectorAll('*')].filter((el) => !element.contains(el));
    const waiting = others.filter(opensLater);
    for (const el of waiting) el.setAttribute('data-take-on', '');
    for (const el of others) if (!waiting.some((w) => w.contains(el))) el.setAttribute('data-take-off', '');
    new MutationObserver((changes) => {
      if (part === home) followReplaced();
      for (const change of changes)
        for (const added of change.addedNodes)
          if (added instanceof Element && !filmed().contains(added) && !added.hasAttribute('data-take-off')) place(added, part);
    }).observe(part, { childList: true, subtree: true });
  };
  for (let root = element.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, (window as StyledWindow).__takeStyles!.get(id)!];
    hideIn(root);
  }
  document.body.setAttribute('data-take-off', '');
  hideIn(document.body);
  element.setAttribute('data-take-on', '');
  addEventListener('wheel', (e) => takesScroll({ at: [e.clientX, e.clientY], by: [e.deltaX, e.deltaY], finger: false }).el ?? e.preventDefault(), { passive: false });
}

const filmAlone = withHelpers(hideAllBut, takesScroll, ...SCROLL_HELPERS);

export const FILMED_ALONE = '[data-take-on]';

export async function stopIfLeft(page: Page, step: number): Promise<void> {
  if (await page.evaluate(() => document.body.hasAttribute('data-take-off'))) return;
  throw new TakeError(step, `this step opened another page (${page.url()}), and a component video films one component on the page it is on. End the video before it, or film the whole page: leave target.focus out`);
}

const MOST = PAGE_LIMITS[1];
const FITS = 1;
const LAST_LOOK_MS = 3000;

export interface Framing {
  region: Box;
  element: Box;
  viewport: [number, number];
  tinted: boolean;
}

async function theOne(page: Page, on: Target): Promise<Locator> {
  const found = locate(page, on).filter({ visible: true });
  const n = await found.count();
  if (n === 1) return found;
  const what = `the component to film, ${describe(on)},`;
  if (n) throw new TakeError(-1, `${n} elements match ${what.slice(0, -1)}; give target.focus.on a target that matches one`);
  const embedded = await matches(page, on, { patience: LAST_LOOK_MS });
  if (!embedded.total) throw new TakeError(-1, `${what} isn't on the page`);
  const address = await embedded.loc.first().evaluate(() => location.href);
  throw new TakeError(-1, `${what} is inside a page embedded in this one: ${/^https?:/.test(address) ? `film that page itself, set target.url to ${address}` : 'film the whole page, leave target.focus out'}`);
}

export async function isolate(page: Page, focus: Focus, viewport: [number, number], look: { light: FocusLook; dark: FocusLook }, grow: (viewport: [number, number]) => Promise<unknown>): Promise<Framing> {
  const found = await theOne(page, focus.on);
  const grounds = (tinted: boolean) => [look.light, look.dark].map((l) => (tinted ? l.tinted : l.background));
  const paint = (tinted: boolean, still = true) => page.evaluate(repaint, [ALONE, aloneOn(grounds(tinted), still)] as [string, string]);
  await page.evaluate(addPageStyle, [ALONE, ''] as [string, string]);
  await found.evaluate(filmAlone, ALONE);
  await paint(false, false);
  const placed = async () => {
    await found.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
    const box = await found.boundingBox();
    if (!box) throw new TakeError(-1, `the component to film, ${describe(focus.on)}, has no size on the page`);
    return box;
  };
  const [top, right, bottom, left] = focus.room;
  const pageFor = ({ width, height }: Box, [vw, vh]: [number, number]): [number, number] => [width > vw + FITS ? Math.ceil(width + left + right) : vw, height > vh + FITS ? Math.ceil(height + top + bottom) : vh];
  const fits = ([w, h]: [number, number], [vw, vh]: [number, number]) => w === vw && h === vh;
  let element = await placed();
  const wanted = pageFor(element, viewport);
  const grown = !fits(wanted, viewport) && Math.max(...wanted) <= MOST;
  if (grown) {
    await grow(wanted);
    element = await placed();
  }
  const now = grown ? wanted : viewport;
  if (!fits(pageFor(element, now), now)) throw new TakeError(-1, `the component to film, ${describe(focus.on)}, is ${Math.round(element.width)}×${Math.round(element.height)}, larger than any page Take can film it on: film a smaller part of it`);
  const tinted = await needsTint(page, element, now, paint);
  await paint(tinted, true);
  await paint(tinted, false);
  return { region: focusRegion(element, focus.room, look.light.size, look.light.maxZoom), element, viewport: now, tinted };
}

const BESIDE = 120;

export function besideComponent({ region, element, viewport }: Framing): [number, number] {
  const seen = clipToViewport(region, viewport);
  const right = element.x + element.width;
  const bottom = element.y + element.height;
  const [across, down] = [seen.x + seen.width - right, seen.y + seen.height - bottom];
  const [x, y] = across >= down ? [right + Math.min(BESIDE, across / 2), element.y + element.height * 0.7] : [element.x + element.width * 0.7, bottom + Math.min(BESIDE, down / 2)];
  return [Math.round(x), Math.round(y)];
}

type Edge = [top: number, right: number, bottom: number, left: number];

function reachOfFilmed(): Edge | null {
  const reach: Edge[] = [];
  const everything: Edge = [-Infinity, Infinity, Infinity, -Infinity];
  const within = (a: Edge, b: Edge): Edge => [Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])];
  const paints = (el: Element, style: CSSStyleDeclaration) =>
    /^(img|svg|canvas|video|input|textarea|select|button|iframe)$/.test(el.localName) ||
    style.backgroundImage !== 'none' ||
    !/^rgba\(.*, 0\)$/.test(style.backgroundColor) ||
    (parseFloat(style.borderTopWidth) > 0 && !/^rgba\(.*, 0\)$/.test(style.borderTopColor)) ||
    [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim());
  const visit = (el: Element, clip: Edge) => {
    if (!el.checkVisibility({ opacityProperty: true })) return;
    const { top, right, bottom, left, width, height } = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    const seen = within([top, right, bottom, left], clip);
    const backdrop = width >= innerWidth && height >= innerHeight;
    const away = right <= 0 || left >= innerWidth || bottom <= 0;
    if (style.visibility === 'visible' && !backdrop && !away && seen[1] - seen[3] > 1 && seen[2] - seen[0] > 1 && paints(el, style)) reach.push(seen);
    const inside = style.overflow === 'visible' ? clip : seen;
    for (const child of [...(el.shadowRoot?.children ?? []), ...el.children]) visit(child, inside);
  };
  for (const root of rootsIn(document)) for (const el of root.querySelectorAll('[data-take-on]')) visit(el, everything);
  return reach.length ? reach.reduce(([t, r, b, l], e) => [Math.min(t, e[0]), Math.max(r, e[1]), Math.max(b, e[2]), Math.min(l, e[3])]) : null;
}

const measureReach = withHelpers(reachOfFilmed, rootsIn);
const CUT = 2;
const AIR = 24;

export async function cutOff(page: Page, { region, element, viewport }: Framing, room: Room): Promise<string | undefined> {
  const reach = await page.evaluate(measureReach).catch(() => undefined);
  if (reach === null) return 'nothing of the component is on the page after this step, so the picture is empty';
  if (!reach) return undefined;
  const [top, right, bottom, left] = reach;
  const out = [region.y - top, right - region.x - region.width, bottom - region.y - region.height, region.x - left];
  if (Math.max(...out) <= CUT) return undefined;
  const needed = [element.y - top, right - element.x - element.width, bottom - element.y - element.height, element.x - left];
  if (needed.some((n, i) => out[i] > CUT && n > viewport[(i + 1) % 2])) return 'part of what it shows is far outside the picture, further than any room reaches: film the whole page, leave target.focus out';
  return `part of what it shows is outside the picture: set target.focus.room to [${needed.map((n, i) => Math.max(room[i], out[i] > CUT ? Math.ceil(n) + AIR : 0)).join(', ')}]`;
}
