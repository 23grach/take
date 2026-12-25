import type { Page } from 'playwright-core';
import type { Point } from './geometry.ts';
import { answered, openedFrames } from './targets.ts';

interface Wheel {
  last?: WheelEvent;
  changed: boolean;
  stop: () => void;
}

function listen(): Wheel {
  const seen: Wheel = { changed: false, stop: () => {} };
  const onWheel = (e: WheelEvent) => void (seen.last = e);
  const changes = new MutationObserver(() => void (seen.changed = true));
  addEventListener('wheel', onWheel, { capture: true, passive: true });
  changes.observe(document, { subtree: true, childList: true, attributes: true });
  seen.stop = () => {
    removeEventListener('wheel', onWheel, { capture: true });
    changes.disconnect();
  };
  return seen;
}

function usedIt(seen: Wheel, [x, y]: Point): boolean {
  seen.stop();
  return !!seen.last?.defaultPrevented && (seen.changed || !!document.elementFromPoint(x, y)?.closest('canvas') || seen.last.target instanceof HTMLCanvasElement);
}

export async function watchWheel(page: Page): Promise<(at: Point) => Promise<boolean>> {
  const heard = await Promise.all(openedFrames(page).map((frame) => answered(frame.evaluateHandle(listen), undefined)));
  return async (at) => (await Promise.all(heard.map((seen) => (seen ? answered(seen.evaluate(usedIt, at), false) : false)))).some(Boolean);
}
