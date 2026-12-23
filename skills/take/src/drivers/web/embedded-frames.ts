import type { CDPSession, Frame, Page } from 'playwright';
import { onUnanswered } from './new-document.ts';
import { PACING } from './pacing.ts';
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

export async function inEveryOrigin(page: Page, run: (frame: Frame) => Promise<void>): Promise<void> {
  const seen = embedded.get(page);
  if (seen?.freezing.size) await Promise.all(seen.freezing);
  await Promise.all([run(page.mainFrame()), ...[...(seen?.outOfReach ?? [])].map((frame) => run(frame).catch(() => {}))]);
}
