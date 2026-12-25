import type { CDPSession, Page } from 'playwright-core';
import { PHONE, phonePage, SAFARI_WINDOW, type WindowShape } from '../../take/phone-geometry.ts';
import type { Point } from './geometry.ts';
import { addPageStyle, type StyledWindow } from './page-style.ts';

export const UPRIGHT = { type: 'portraitPrimary', angle: 0 } as const;

const layoutDensity = (scale: number) => [3, 2].find((density) => phonePage().every((side) => Number.isInteger((side * scale) / density)))!;

export const screenDensity = (scale: number) => `--force-device-scale-factor=${scale}`;

export const safariWindowArgs = (scale: number) => ['--blink-settings=mainFrameClipsContent=false', screenDensity(layoutDensity(scale))];

interface SafariWindow {
  shape: CDPSession;
  surface: CDPSession;
  pictureScale: number;
  height: number;
}

const windows = new WeakMap<Page, SafariWindow>();

export const hasSafariWindow = (page: Page) => windows.has(page);

const ROOT_HEIGHTS = 'take-root-heights';

function keepOpenHeights({ id, width, open }: WindowShape & { id: string }): void {
  if (window.top !== window) return;
  const real = Object.getOwnPropertyDescriptor(Element.prototype, 'clientHeight')!;
  const openHeight = () => Math.round((document.documentElement.clientWidth * open) / width);
  Object.defineProperty(Element.prototype, 'clientHeight', { ...real, get(this: Element) { return this === document.scrollingElement ? openHeight() : real.get!.call(this); } });
  const keep = () => {
    const root = document.documentElement;
    const kept = (window as StyledWindow).__takeStyles!.get(id)!;
    kept.replaceSync('');
    if (getComputedStyle(root).overflowY === 'hidden') return;
    const asked = root.computedStyleMap();
    const inPercent = ['height', 'min-height', 'max-height'].flatMap((name) => {
      const size = asked.get(name);
      return size instanceof CSSUnitValue && size.unit === 'percent' ? [`${name}: ${(size.value * openHeight()) / 100}px !important;`] : [];
    });
    if (inPercent.length) kept.replaceSync(`:root { ${inPercent.join(' ')} }`);
  };
  addEventListener('resize', keep);
  addEventListener('DOMContentLoaded', () => new MutationObserver(keep).observe(document.documentElement, { attributeFilter: ['class', 'style'] }));
}

function keepInitialScale(): void {
  if (window.top !== window) return;
  new MutationObserver(() => {
    for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="viewport" i]')) {
      const [, initial] = /initial-scale\s*=\s*([\d.]+)/i.exec(meta.content) ?? [];
      if (initial && !/minimum-scale/i.test(meta.content)) meta.content += `, minimum-scale=${initial}`;
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['content'] });
}

function fullSizeTouches(scale: number): void {
  if (typeof Touch === 'undefined') return;
  for (const side of ['X', 'Y'] as const) {
    const moved = Object.getOwnPropertyDescriptor(MouseEvent.prototype, `movement${side}`)!;
    Object.defineProperty(MouseEvent.prototype, `movement${side}`, { ...moved, get(this: MouseEvent) { return moved.get!.call(this) / (this.isTrusted ? scale : 1); } });
    for (const { prototype } of [Touch, MouseEvent]) {
      const onScreen = Object.getOwnPropertyDescriptor(prototype, `screen${side}`)!;
      Object.defineProperty(prototype, `screen${side}`, { ...onScreen, get(this: Touch & MouseEvent) { return this.isTrusted === false || window.top !== window ? onScreen.get!.call(this) : this[`client${side}`]; } });
    }
  }
}

export async function openSafariWindow(page: Page, scale: number): Promise<void> {
  const window = { shape: await page.context().newCDPSession(page), surface: await page.context().newCDPSession(page), pictureScale: scale / layoutDensity(scale), height: PHONE.innerHeight.open };
  windows.set(page, window);
  await page.addInitScript(addPageStyle, [ROOT_HEIGHTS, ''] as [string, string]);
  await page.addInitScript(keepOpenHeights, { id: ROOT_HEIGHTS, ...SAFARI_WINDOW });
  await page.addInitScript(keepInitialScale);
  await page.addInitScript(fullSizeTouches, window.pictureScale);
  await shapeWindow(window);
  await showPart(window, phonePage());
}

export async function resizeSafariWindow(page: Page, height: number): Promise<void> {
  const window = windows.get(page)!;
  window.height = height;
  await shapeWindow(window);
}

const showPart = ({ shape, pictureScale }: SafariWindow, size: [number, number]) => {
  const [width, height] = size.map((side) => Math.ceil(side * pictureScale));
  return shape.send('Emulation.setVisibleSize', { width, height });
};

const shapeWindow = ({ shape, height, pictureScale }: SafariWindow) =>
  shape.send('Emulation.setDeviceMetricsOverride', { width: PHONE.screen[0], height, screenWidth: PHONE.screen[0], screenHeight: PHONE.screen[1], screenOrientation: UPRIGHT, deviceScaleFactor: PHONE.density, mobile: true, dontSetVisibleSize: true, scale: pictureScale });

export const onGlass = (page: Page, at: Point): Point => at.map((side) => side * (windows.get(page)?.pictureScale ?? 1)) as Point;

interface Photo {
  type: 'png' | 'jpeg';
  quality?: number;
  size?: [number, number];
}

export async function photograph(page: Page, { type, quality, size }: Photo): Promise<Buffer> {
  const window = windows.get(page);
  if (!window) return page.screenshot({ type, quality, clip: size && { x: 0, y: 0, width: size[0], height: size[1] } });
  if (size) await showPart(window, size);
  const { data } = await window.surface.send('Page.captureScreenshot', { format: type, quality });
  if (size) await showPart(window, phonePage());
  return Buffer.from(data, 'base64');
}

const UNDER_THE_PAGE = 2;

export async function photographAbove(page: Page, scrollY: number, quality: number): Promise<Buffer> {
  const { shape, pictureScale } = windows.get(page)!;
  const clip = { x: 0, y: scrollY - PHONE.pageTop, width: PHONE.screen[0], height: PHONE.pageTop + UNDER_THE_PAGE, scale: pictureScale };
  return Buffer.from((await shape.send('Page.captureScreenshot', { format: 'jpeg', quality, clip })).data, 'base64');
}
