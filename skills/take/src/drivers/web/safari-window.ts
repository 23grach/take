import type { CDPSession, Page } from 'playwright';
import { PHONE, phonePage, SAFARI_WINDOW, type WindowShape } from '../../take/phone-geometry.ts';
import { addPageStyle, type StyledWindow } from './page-style.ts';

export const UPRIGHT = { type: 'portraitPrimary', angle: 0 } as const;

const layoutDensity = (scale: number) => [3, 2].find((density) => phonePage().every((side) => Number.isInteger((side * scale) / density)))!;

export const safariWindowArgs = (scale: number) => ['--blink-settings=mainFrameClipsContent=false', `--force-device-scale-factor=${layoutDensity(scale)}`];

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

export async function openSafariWindow(page: Page, scale: number): Promise<void> {
  const window = { shape: await page.context().newCDPSession(page), surface: await page.context().newCDPSession(page), pictureScale: scale / layoutDensity(scale), height: PHONE.innerHeight.open };
  windows.set(page, window);
  await page.addInitScript(addPageStyle, [ROOT_HEIGHTS, ''] as [string, string]);
  await page.addInitScript(keepOpenHeights, { id: ROOT_HEIGHTS, ...SAFARI_WINDOW });
  await page.addInitScript(keepInitialScale);
  await draw(window, 1);
}

export async function resizeSafariWindow(page: Page, height: number): Promise<void> {
  const window = windows.get(page)!;
  window.height = height;
  await shapeWindow(window, 1);
}

async function draw(window: SafariWindow, scale: number, size = phonePage()): Promise<void> {
  const [width, height] = size.map((side) => Math.ceil(side * scale));
  await window.shape.send('Emulation.setVisibleSize', { width, height });
  await shapeWindow(window, scale);
}

const shapeWindow = ({ shape, height }: SafariWindow, scale: number) =>
  shape.send('Emulation.setDeviceMetricsOverride', { width: PHONE.screen[0], height, screenWidth: PHONE.screen[0], screenHeight: PHONE.screen[1], screenOrientation: UPRIGHT, deviceScaleFactor: PHONE.density, mobile: true, dontSetVisibleSize: true, scale });

interface Photo {
  type: 'png' | 'jpeg';
  quality?: number;
  size?: [number, number];
}

export async function photograph(page: Page, { type, quality, size }: Photo): Promise<Buffer> {
  const window = windows.get(page);
  if (!window) return page.screenshot({ type, quality, clip: size && { x: 0, y: 0, width: size[0], height: size[1] } });
  await draw(window, window.pictureScale, size);
  const { data } = await window.surface.send('Page.captureScreenshot', { format: type, quality });
  await draw(window, 1);
  return Buffer.from(data, 'base64');
}
