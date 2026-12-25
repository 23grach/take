import type { BrowserContext, CDPSession, Page, Request } from 'playwright-core';
import type { Step } from '../../take/format.ts';
import { dialogShown, watchNativeControls, type Control, type Native } from './native-windows.ts';
import { openInThisTab } from './new-tabs.ts';
import { onUnanswered } from './new-document.ts';
import { PACING } from './pacing.ts';
import { brokenScreen, ownError, recovered } from './page-errors.ts';
import { botCheck, botCheckMessage } from './bot-check.ts';
import { answered } from './targets.ts';
import { TakeError } from './take-error.ts';

interface Thrown {
  message: string;
  own: boolean;
}

interface PageWatch {
  thrown: Thrown[];
  thrownBefore: number;
  native: Native[];
  confirming?: { step: string; answered: boolean };
  notes: string[];
  skipped: string[];
  pending: Set<Request>;
  gaveUp?: string;
  caughtUp(): Promise<unknown>;
}

const watches = new WeakMap<Page, PageWatch>();

export function watchOf(page: Page): PageWatch {
  const known = watches.get(page);
  if (known) return known;
  const watch: PageWatch = { thrown: [], thrownBefore: 0, native: [], notes: [], skipped: [], pending: new Set(), caughtUp: () => Promise.resolve() };
  watches.set(page, watch);
  page.on('pageerror', (e) => {
    if (!recovered(e)) watch.thrown.push({ message: e.message.split('\n')[0], own: ownError(e, page.url()) });
  });
  page.on('request', (r) => {
    watch.pending.add(r);
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) watch.thrownBefore = watch.thrown.length;
  });
  for (const over of ['requestfinished', 'requestfailed'] as const) page.on(over as 'requestfinished', (r) => watch.pending.delete(r));
  page.on('dialog', (dialog) => {
    if (watch.confirming) {
      watch.confirming.answered = true;
      return void dialog.accept(dialog.defaultValue()).catch(() => {});
    }
    watch.native.push(dialogShown(dialog));
    void dialog.dismiss().catch(() => {});
  });
  page.on('filechooser', () => watch.native.push({ kind: 'file' }));
  page.on('download', () => watch.native.push({ kind: 'download' }));
  page.on('popup', (tab) => void tab.close().catch(() => {}));
  return watch;
}

export function confirmDuring(watch: PageWatch, step?: Step, name = ''): void {
  const { confirming: last } = watch;
  const asks = !!step && 'confirm' in step && !!step.confirm;
  if (last && !last.answered && (asks || !step)) watch.notes.push(`${last.step}: no window opened, so its "confirm" did nothing`);
  if (asks) watch.confirming = { step: name, answered: false };
  else if (last?.answered || !step) watch.confirming = undefined;
}

const passMessage = () =>
  new Promise<void>((done) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => done();
    port2.postMessage(0);
  });

export async function watchNative(context: BrowserContext, page: Page): Promise<void> {
  const watch = watchOf(page);
  await context.exposeBinding('__takeNative', (_, kind: Control) => void watch.native.push({ kind } as Native));
  await context.addInitScript(watchNativeControls);
  await context.addInitScript(openInThisTab);
  const session = await context.newCDPSession(page);
  await watchTabs(page, session);
  onUnanswered(page, {
    by: (frame) => frame === page.mainFrame() && page.url() !== 'about:blank',
    after: 'page',
    then: (url) => {
      watch.gaveUp = `the page went to open ${url}, and the site sent nothing for ${PACING.unanswered.page / 1000} s; check that this address opens in a browser`;
      void session.send('Page.stopLoading').catch(() => {});
    },
  });
  watchScripts(page, session, () => 'the page');
  watch.caughtUp = () => Promise.all([page.evaluate(passMessage), session.send('Runtime.evaluate', { expression: '0' })]).catch(() => {});
}

const PULSE_MS = 2000;

export function watchScripts(page: Page, session: CDPSession, who: () => string): void {
  const ms = PACING.unanswered.script;
  let asked = false;
  const pulse = setInterval(async () => {
    if (asked) return;
    asked = true;
    const late = setTimeout(() => {
      watchOf(page).gaveUp = `${who()} stopped answering for ${ms / 1000} s: a script in it never ends, so Take can't film it until the app stops doing that`;
      void session.send('Runtime.terminateExecution').catch(() => {});
    }, ms);
    await session.send('Runtime.evaluate', { expression: '0' }).catch(() => clearInterval(pulse));
    clearTimeout(late);
    asked = false;
  }, PULSE_MS);
  page.on('close', () => clearInterval(pulse));
}

export async function whyGaveUp(page: Page): Promise<string | undefined> {
  const { gaveUp } = watchOf(page);
  const sign = gaveUp && (await answered(botCheck(page), undefined));
  return sign ? botCheckMessage(gaveUp.split(/[,:;] /)[0], sign) : gaveUp;
}

export async function stopIfGaveUp(page: Page): Promise<void> {
  const why = await whyGaveUp(page);
  if (why) throw new TakeError(-1, why);
}

export function skippedSetup(page: Page): string {
  const { skipped } = watchOf(page);
  return skipped.length ? `. Before that ${skipped.join(', and ')}: is that its name on the page?` : '';
}

export async function watchTabs(page: Page, session: CDPSession): Promise<void> {
  session.on('Page.windowOpen', ({ url, userGesture }) => void (userGesture && watchOf(page).native.push({ kind: 'tab', url })));
  await session.send('Page.enable');
}

const HOLDS_LOADING = ['document', 'stylesheet', 'script', 'image', 'font', 'media'];

export async function noteUnfinishedLoad(page: Page): Promise<void> {
  const { pending, notes } = watchOf(page);
  if ((await page.evaluate(() => document.readyState).catch(() => 'complete')) === 'complete') return;
  const stuck = [...pending].filter((r) => HOLDS_LOADING.includes(r.resourceType()));
  if (stuck.length) notes.push(`the page never finished loading, so Take went on without ${stuck.slice(0, 3).map((r) => r.url()).join(', ')}${stuck.length > 3 ? ` and ${stuck.length - 3} more files` : ''}: fine unless something is missing from the picture`);
}

export const loadingParts = (page: Page) => [...watchOf(page).pending].some((r) => ['document', 'script'].includes(r.resourceType()));

export const isLoading = (page: Page) => [...watchOf(page).pending].some((r) => ['document', 'script', 'fetch', 'xhr'].includes(r.resourceType()));

const worst = (thrown: Thrown[]) => thrown.findLast((t) => t.own) ?? thrown.at(-1);

export function notesBesidesErrors(page: Page): string[] {
  const { notes, skipped } = watchOf(page);
  return [...skipped.map((step) => `${step}: check that nothing covers the first picture`), ...notes];
}

export function pageNotes(page: Page): string[] {
  const error = noteErrors(page, 0);
  return [...notesBesidesErrors(page), ...(error ? [error] : [])];
}

export function noteErrors(page: Page, from: number): string | undefined {
  const error = worst(watchOf(page).thrown.slice(from).filter((t) => t.own));
  return error && `the app threw an error ("${error.message}") and went on working: check that nothing is missing from the picture`;
}

export function afterError(page: Page, reason: string): string {
  const error = worst(watchOf(page).thrown);
  return error && !reason.includes(error.message) ? `${reason}. Before that the ${error.own ? 'app' : 'page'} threw an error ("${error.message}"), which may be why` : reason;
}

export async function brokenPage(page: Page): Promise<string | undefined> {
  const { thrown, thrownBefore } = watchOf(page);
  const error = worst(thrown.slice(thrownBefore));
  const screen = error && (await brokenScreen(page));
  if (!screen) return undefined;
  return `the app threw an error and shows ${screen}: "${error.message}". Take stops rather than film a broken app; fix the app, or the step that sets it off`;
}
