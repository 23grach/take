import type { Page } from 'playwright-core';
import { withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';

interface Layer {
  el: Element;
  words: string;
}

const PART_OF_SCREEN = 0.015;

function layersShown(part: number): Layer[] {
  const least = innerWidth * innerHeight * part;
  return rootsIn(document).flatMap((root) => [...root.querySelectorAll('*')]).flatMap((el) => {
    const { top, right, bottom, left } = el.getBoundingClientRect();
    const [width, height] = [Math.min(right, innerWidth) - Math.max(left, 0), Math.min(bottom, innerHeight) - Math.max(top, 0)];
    if (width <= 0 || height <= 0 || width * height < least) return [];
    if (!/absolute|fixed/.test(getComputedStyle(el).position) || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return [];
    const words = (el.textContent ?? '').trim();
    return words ? [{ el, words: `${words.length} ${words.slice(0, 200)}` }] : [];
  });
}

const look = withHelpers(layersShown, rootsIn);
const hasOpened = withHelpers((before: Layer[], part: number) => layersShown(part).some(({ el, words }) => !before.some((was) => was.el === el && was.words === words)), layersShown, rootsIn);

export async function watchOpening(page: Page): Promise<() => Promise<boolean>> {
  const before = await page.evaluateHandle(look, PART_OF_SCREEN).catch(() => undefined);
  return async () => {
    const opened = (await before?.evaluate(hasOpened, PART_OF_SCREEN).catch(() => false)) ?? false;
    await before?.dispose().catch(() => {});
    return opened;
  };
}
