import type { Frame, Page, Request } from 'playwright-core';
import { PACING } from './pacing.ts';
import { TakeError } from './take-error.ts';

const PAGE_WENT_AWAY = /Execution context was destroyed|Cannot find context|Not attached to an active page|Unable to capture screenshot|Inspected target navigated|from a different document/i;
const COMMIT_MS = 5000;
const LOAD_MS = 30_000;
const ANSWER_MS = 500;

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function nextDocument(page: Page) {
  let arrived = false;
  let tell = () => {};
  const arrival = new Promise<void>((r) => (tell = r));
  const onNavigated = (frame: Frame) => {
    if (frame !== page.mainFrame()) return;
    arrived = true;
    tell();
  };
  page.on('framenavigated', onNavigated);
  const loaded = async () => {
    await page.waitForLoadState('domcontentloaded', { timeout: LOAD_MS }).catch(() => {
      throw new TakeError(-1, `the page started loading again (${page.url()}) and wasn't ready within ${LOAD_MS / 1000} s; check that it opens in a browser`);
    });
  };
  return {
    arrives: () => Promise.race([arrival, pause(COMMIT_MS)]).then(() => arrived),
    loaded,
    tookTheAnswer: arrival.then(loaded).then(() => pause(ANSWER_MS)),
    forget: () => void page.off('framenavigated', onNavigated),
  };
}

const LOST = Symbol('lost');

export async function acrossReload<T>(page: Page, act: () => Promise<T>): Promise<T> {
  for (;;) {
    const next = nextDocument(page);
    try {
      const answer = await Promise.race([act(), next.tookTheAnswer.then(() => LOST)]);
      if (answer !== LOST) return answer as T;
    } catch (e) {
      if (!PAGE_WENT_AWAY.test((e as Error).message) || !(await next.arrives())) throw e;
      await next.loaded();
    } finally {
      next.forget();
    }
  }
}

interface Unanswered {
  by: (frame: Frame) => boolean;
  after: 'page' | 'embedded';
  then: (url: string) => void;
}

export function onUnanswered(page: Page, { by, after, then }: Unanswered): void {
  const waiting = new Map<Frame, NodeJS.Timeout>();
  const settled = (frame: Frame) => {
    clearTimeout(waiting.get(frame));
    waiting.delete(frame);
  };
  const answered = (r: Request) => void (r.isNavigationRequest() && settled(r.frame()));
  page.on('request', (r) => {
    if (!r.isNavigationRequest() || !by(r.frame())) return;
    settled(r.frame());
    waiting.set(r.frame(), setTimeout(() => then(r.url()), PACING.unanswered[after]).unref());
  });
  page.on('response', (r) => answered(r.request()));
  page.on('requestfailed', answered);
  page.on('framedetached', settled);
}
