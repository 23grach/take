import type { Page } from 'playwright';
import { PAGE_LIMITS, type Focus, type Room } from '../../take/format.ts';
import type { Box } from './events.ts';
import { addPageStyle } from './page-style.ts';
import { describe, locate } from './targets.ts';
import { TakeError } from './take-error.ts';

export interface FocusTokens {
  size: [number, number];
  background: string;
  maxZoom: number;
}

export interface FocusLook extends FocusTokens {
  output: [number, number];
}

export function focusRegion(element: Box, [top, right, bottom, left]: Room, [vw, vh]: [number, number], [W, H]: [number, number], maxZoom: number): Box {
  const aspect = W / H;
  const across = element.width + 2 * Math.max(left, right);
  const down = element.height + 2 * Math.max(top, bottom);
  const width = Math.min(Math.max(across, down * aspect, W / maxZoom), vw, vh * aspect);
  const height = width / aspect;
  const r = (n: number) => Math.round(n * 100) / 100;
  return { x: r(element.x + element.width / 2 - width / 2), y: r(element.y + element.height / 2 - height / 2), width: r(width), height: r(height) };
}

export function clipToViewport(region: Box, [vw, vh]: [number, number]): Box {
  const x = Math.max(0, region.x);
  const y = Math.max(0, region.y);
  return { x, y, width: Math.min(vw, region.x + region.width) - x, height: Math.min(vh, region.y + region.height) - y };
}

const aloneOn = (light: string, dark: string) => `[data-take-off] { visibility: hidden !important; } :where([data-take-on]) { visibility: visible; }
:where(html) { color-scheme: light dark; }
html { background: light-dark(${light}, ${dark}) !important; padding-bottom: 100vh !important; }`;

function hideAllBut(element: Element): void {
  const opensLater = (el: Element) => {
    const { position } = getComputedStyle(el);
    if (position !== 'absolute' && position !== 'fixed') return false;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return true;
    const { top, right, bottom, left, width, height } = el.getBoundingClientRect();
    return position === 'fixed' && (bottom <= 0 || right <= 0 || top >= innerHeight || left >= innerWidth || (!el.childElementCount && !(width * height)));
  };
  const others = [...document.body.querySelectorAll('*')].filter((el) => !element.contains(el));
  const waiting = others.filter(opensLater);
  document.body.setAttribute('data-take-off', '');
  for (const el of waiting) el.setAttribute('data-take-on', '');
  for (const el of others) if (!waiting.some((w) => w.contains(el))) el.setAttribute('data-take-off', '');
  element.setAttribute('data-take-on', '');
  new MutationObserver((changes) => {
    for (const change of changes)
      for (const added of change.addedNodes)
        if (added instanceof Element && !element.contains(added) && !added.hasAttribute('data-take-off')) added.setAttribute('data-take-on', '');
  }).observe(document.body, { childList: true, subtree: true });
}

export const FILMED_ALONE = '[data-take-on]';

export async function stopIfLeft(page: Page, step: number): Promise<void> {
  if (await page.evaluate(() => document.body.hasAttribute('data-take-off'))) return;
  throw new TakeError(step, `this step opened another page (${page.url()}), and a component video films one component on the page it is on. End the video before it, or film the whole page: leave target.focus out`);
}

const MOST = PAGE_LIMITS[1];

function tooLarge(element: Box, focus: Focus, [vw, vh]: [number, number]): string | undefined {
  if (element.width <= vw + 1 && element.height <= vh + 1) return undefined;
  const [top, right, bottom, left] = focus.room;
  const needed = [Math.max(vw, Math.ceil(element.width + left + right)), Math.max(vh, Math.ceil(element.height + top + bottom))];
  const sizes = `the component to film, ${describe(focus.on)}, is ${Math.round(element.width)}×${Math.round(element.height)}, larger than the ${vw}×${vh} page, so part of it would be cut off`;
  return `${sizes}: ${Math.max(...needed) > MOST ? 'film a smaller part of it' : `set target.viewport to [${needed.join(', ')}]`}`;
}

export async function isolate(page: Page, focus: Focus, viewport: [number, number], look: { light: FocusLook; dark: FocusLook }): Promise<Box> {
  const found = locate(page, focus.on).filter({ visible: true });
  const n = await found.count();
  if (n !== 1)
    throw new TakeError(-1, n ? `${n} elements match the component to film, ${describe(focus.on)}; give target.focus.on a target that matches one` : `the component to film, ${describe(focus.on)}, isn't on the page`);
  await page.evaluate(addPageStyle, ['take-focus', aloneOn(look.light.background, look.dark.background)] as [string, string]);
  await found.evaluate(hideAllBut);
  await found.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }));
  const box = await found.boundingBox();
  if (!box) throw new TakeError(-1, `the component to film, ${describe(focus.on)}, has no size on the page`);
  const problem = tooLarge(box, focus, viewport);
  if (problem) throw new TakeError(-1, problem);
  return focusRegion(box, focus.room, viewport, look.light.size, look.light.maxZoom);
}
