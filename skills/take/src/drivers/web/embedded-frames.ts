import type { CDPSession, Frame, JSHandle, Page } from 'playwright-core';
import type { Point } from './geometry.ts';
import { onUnanswered } from './new-document.ts';
import { PACING } from './pacing.ts';
import { elementAt, focusedElement, withHelpers } from './page-function.ts';
import { watchOf, watchScripts, watchTabs } from './page-watch.ts';

interface Embedded {
  ownClocks: Map<Frame, CDPSession>;
  outOfReach: Set<Frame>;
  freezing: Set<Promise<void>>;
}

const embedded = new WeakMap<Page, Embedded>();

async function freezeFrame(page: Page, frame: Frame, { ownClocks, outOfReach }: Embedded): Promise<void> {
  const holder = await frame.frameElement();
  if (await holder.evaluate((el) => !!(el as HTMLIFrameElement).contentDocument)) outOfReach.delete(frame);
  else outOfReach.add(frame);
  await holder.dispose();
  const freeze = (session: CDPSession) => session.send('Animation.enable').then(() => session.send('Animation.setPlaybackRate', { playbackRate: 0 }));
  const known = ownClocks.get(frame);
  if (known && (await freeze(known).then(() => true, () => false))) return;
  const session = await page.context().newCDPSession(frame).catch(() => null);
  if (!session) return void ownClocks.delete(frame);
  ownClocks.set(frame, session);
  await watchTabs(page, session);
  watchScripts(page, session, () => `a page embedded in this one (${frame.url()})`);
  await freeze(session);
}

export function freezeEmbeddedFrames(page: Page, cdp: CDPSession): void {
  const seen: Embedded = { ownClocks: new Map(), outOfReach: new Set(), freezing: new Set() };
  embedded.set(page, seen);
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) return;
    const done = freezeFrame(page, frame, seen).catch(() => {});
    seen.freezing.add(done);
    void done.then(() => seen.freezing.delete(done));
  });
  page.on('framedetached', (frame) => {
    seen.outOfReach.delete(frame);
    seen.ownClocks.delete(frame);
  });
  onUnanswered(page, {
    by: (frame) => seen.ownClocks.has(frame),
    after: 'embedded',
    then: (url) => {
      watchOf(page).notes.push(`a page embedded in this one went to open ${url} and got no answer for ${PACING.unanswered.embedded / 1000} s, so it stays as it was: look at that part of the picture`);
      void cdp.send('Page.stopLoading').catch(() => {});
    },
  });
}

export const originsOf = (page: Page): Frame[] => [page.mainFrame(), ...(embedded.get(page)?.outOfReach ?? [])];

export async function inEveryOrigin(page: Page, run: (frame: Frame) => Promise<void>): Promise<void> {
  const seen = embedded.get(page);
  if (seen?.freezing.size) await Promise.all(seen.freezing);
  await Promise.all(originsOf(page).map((frame) => (frame === page.mainFrame() ? run(frame) : run(frame).catch(() => {}))));
}

export interface Within {
  frame: Frame;
  at: Point;
  scale: number;
}

const placeOf = (el: Element | null): [...Point, number] => {
  const r = el!.getBoundingClientRect();
  const scale = r.width / (el as HTMLElement).offsetWidth || 1;
  return [r.left + el!.clientLeft * scale, r.top + el!.clientTop * scale, scale];
};

export async function insideOf(holder: JSHandle<Element | null>, { at, scale }: Within): Promise<Within | null> {
  const frame = await holder.asElement()?.contentFrame();
  const place = frame && (await holder.evaluate(placeOf));
  await holder.dispose();
  return frame && place ? { frame, at: [at[0] + place[0] * scale, at[1] + place[1] * scale], scale: scale * place[2] } : null;
}

const focusedFrame = withHelpers(() => {
  const el = focusedElement();
  return el?.localName === 'iframe' ? el : null;
}, focusedElement);

const frameUnder = withHelpers(([x, y]: Point) => {
  const el = elementAt(x, y);
  return el?.localName === 'iframe' ? el : null;
}, elementAt);

export const wholePage = (page: Page): Within => ({ frame: page.mainFrame(), at: [0, 0], scale: 1 });

export const pointIn = ({ at, scale }: Within, [x, y]: Point): Point => [(x - at[0]) / scale, (y - at[1]) / scale];

async function innermost(page: Page, holderIn: (within: Within) => Promise<JSHandle<Element | null>>): Promise<Within> {
  let within = wholePage(page);
  while (page.frames().length > 1) {
    const inner = await insideOf(await holderIn(within), within);
    if (!inner) break;
    within = inner;
  }
  return within;
}

export const frameInFocus = (page: Page) => innermost(page, ({ frame }) => frame.evaluateHandle(focusedFrame));

export const frameAt = (page: Page, point: Point) => innermost(page, (within) => within.frame.evaluateHandle(frameUnder, pointIn(within, point)));
