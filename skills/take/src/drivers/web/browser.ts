import type { Browser, BrowserContext, Page, Response } from 'playwright-core';
import { launchBrowser } from '../../browser-binary.ts';
import { SetupError } from '../../setup-error.ts';
import { isLocalUrl, shownUrl, sitePassword, type SitePassword } from '../../take/address.ts';
import { PHONE, SAFARI_WINDOW } from '../../take/phone-geometry.ts';
import type { Appearance, Device, Frame, Take } from '../../take/format.ts';
import { botCheck, botCheckMessage, botWall } from './bot-check.ts';
import { nearMisses } from './near-misses.ts';
import { askedForPassword, openProblem, refusedToOpen } from './open-problem.ts';
import { afterError, brokenPage, isLoading, noteUnfinishedLoad, skippedSetup, watchNative } from './page-watch.ts';
import { withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';
import { TakeError } from './take-error.ts';
import { describeCondition, holds } from './targets.ts';
import type { Condition } from '../../take/format.ts';
import { applyHarden, actLikeIPhone, chromeUserAgent, hardenClientHints, hardenLaunchOptions, IPHONE_USER_AGENT } from './harden.ts';
import { siteHost, readLogin, type SavedLogin } from './login.ts';
import { showDraggedCards } from './drag-image.ts';
import { originsOf } from './embedded-frames.ts';
import { focusLikeSafari } from './phone-field.ts';
import { translateSheets } from './safari-css.ts';
import { openSafariWindow, safariWindowArgs, screenDensity } from './safari-window.ts';

const LOAD_MS = 30_000;
const QUIET_MS = 3000;
const LOADED_MS = 7000;
const REFUSAL_MS = 3000;

export interface LaunchOptions {
  viewport?: { width: number; height: number };
  scale?: number;
  device?: Device;
  frame?: Frame;
  headed?: boolean;
  login?: SavedLogin;
  args?: string[];
  appearance?: Appearance;
  locale?: string;
  selfSigned?: boolean;
  password?: SitePassword;
}

export async function launch({
  viewport = { width: 1440, height: 900 },
  scale = 1,
  device = 'desktop',
  frame = 'safari',
  headed = false,
  login,
  args = [],
  appearance,
  locale = 'en-US',
  selfSigned = false,
  password,
}: LaunchOptions = {}): Promise<{
  browser: Browser;
  context: BrowserContext;
  userAgent: string;
}> {
  const phone = device === 'phone';
  const safari = phone && frame === 'safari';
  const browser = await launchHardened({ headed, extra: [...args, ...(safari ? safariWindowArgs(scale) : [screenDensity(scale)])] });
  const userAgent = phone ? IPHONE_USER_AGENT : login?.userAgent ?? chromeUserAgent(browser.version());
  const context = await browser.newContext({
    ...(safari ? { viewport: { width: PHONE.screen[0], height: PHONE.innerHeight.open }, screen: { width: PHONE.screen[0], height: PHONE.screen[1] }, deviceScaleFactor: PHONE.density } : { viewport, deviceScaleFactor: scale }),
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
    locale,
    ignoreHTTPSErrors: selfSigned,
    ...(password ? { httpCredentials: password } : {}),
    userAgent,
    ...(appearance ? { colorScheme: appearance } : {}),
    ...(login ? { storageState: login.state } : {}),
  });
  await applyHarden(context);
  if (phone) await actLikeIPhone(context, safari);
  if (phone) await focusLikeSafari(context);
  else await showDraggedCards(context);
  return { browser, context, userAgent };
}

function launchHardened({ headed, extra }: { headed: boolean; extra: string[] }): Promise<Browser> {
  return launchBrowser(hardenLaunchOptions({ headed, args: extra }));
}

export async function openTake(
  take: Take,
  { headed = false, prepare, args = [] }: { headed?: boolean; prepare?: (page: Page) => Promise<unknown>; args?: string[] } = {},
): Promise<{ browser: Browser; page: Page; visible: boolean }> {
  try {
    return { ...(await open(take, headed, prepare, args)), visible: headed };
  } catch (e) {
    if (headed || !(e instanceof RefusedHidden)) throw e;
    return { ...(await open(take, true, prepare, args).catch((failure) => noWindow(take, failure))), visible: true };
  }
}

function noWindow(take: Take, e: unknown): never {
  if (!(e instanceof SetupError)) throw e;
  throw new TakeError(-1, `${shownUrl(take.target.url)} refuses hidden browsers (error 403), so it needs a visible window, but ${e.message}`);
}

class RefusedHidden extends TakeError {}

export const VISIBLE_NOTE = "the site refused Take's hidden browser (error 403), so it ran in a visible window. Don't click in it or close it while Take works; the video isn't affected.";

const ANSWERED = /net::ERR_(HTTP_RESPONSE_CODE_FAILURE|INVALID_AUTH_CREDENTIALS)/;

async function open(take: Take, headed: boolean, prepare: ((page: Page) => Promise<unknown>) | undefined, args: string[]): Promise<{ browser: Browser; page: Page }> {
  const [width, height] = take.target.viewport;
  const login = savedLogin(take);
  const password = sitePassword(take.target.url);
  const { browser, context, userAgent } = await launch({ viewport: { width, height }, scale: take.target.scale, device: take.target.device, frame: take.target.frame, headed, login, args, appearance: take.target.appearance, locale: take.target.locale, selfSigned: isLocalUrl(take.target.url), password });
  const page = await context.newPage();
  await hardenClientHints(context, page, userAgent);
  if (take.target.locale) await speak(context, page, take.target.locale);
  const safari = take.target.device === 'phone' && take.target.frame === 'safari';
  if (safari) await openSafariWindow(page, take.target.scale);
  if (take.target.device === 'phone') await translateSheets(page, safari ? SAFARI_WINDOW : null);
  let answer: Response | undefined;
  const onResponse = (r: Response) => void (r.request().isNavigationRequest() && (answer = r));
  page.on('response', onResponse);
  try {
    await watchNative(context, page);
    await prepare?.(page);
    const url = shownUrl(take.target.url);
    const response = await page.goto(url, { timeout: LOAD_MS, waitUntil: 'domcontentloaded' }).catch((e: Error) => {
      if (answer && ANSWERED.test(e.message)) return answer;
      throw new TakeError(-1, openProblem(take.target.url, e.message, LOAD_MS / 1000));
    });
    if (response?.status() === 401 && response.headers()['www-authenticate']) throw new TakeError(-1, askedForPassword(response.url(), password));
    if (response?.status() === 403 && !headed) throw new RefusedHidden(-1, `${url} answered with error 403`);
    if (response && response.status() >= 400) {
      await page.waitForLoadState('load', { timeout: REFUSAL_MS }).catch(() => {});
      await stopAtBotCheck(page, url);
      throw new TakeError(-1, refusedToOpen(url, response.status()));
    }
    await finishLoading(page);
    await stopAtBotCheck(page, url);
  } catch (e) {
    await browser.close();
    throw e;
  } finally {
    page.off('response', onResponse);
  }
  return { browser, page };
}

async function stopAtBotCheck(page: Page, url: string) {
  const sign = await botWall(page);
  if (sign) throw new TakeError(-1, botCheckMessage(`${url} opened`, sign));
}

export async function finishLoading(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle', { timeout: QUIET_MS }).catch(() => {});
  await page.waitForLoadState('load', { timeout: LOADED_MS }).catch(() => {});
  await noteUnfinishedLoad(page);
  await page.evaluate(() => document.fonts.ready).catch(() => {});
}

async function speak(context: BrowserContext, page: Page, locale: string) {
  const platform = await page.evaluate(() => navigator.platform);
  const session = await context.newCDPSession(page);
  await session.send('Emulation.setUserAgentOverride', { userAgent: '', platform, acceptLanguage: [...new Set([locale, locale.split('-')[0]])].join(',') });
}

const READY_MS = 30_000;
const SETTLE_MS = 500;
const EMPTY_MS = 10_000;
const PICTURES_MS = 5000;

export type Pass = (ms: number) => Promise<unknown>;

export async function untilReady(page: Page, ready: Condition[] | undefined, pass: Pass) {
  if (!ready) {
    await stopIfBroken(page, pass);
    return openingPictures(page, pass);
  }
  const waited = waiting(pass);
  for (const c of ready)
    while (!(await holds(page, c))) {
      if (waited.longer(READY_MS)) throw new TakeError(-1, afterError(page, await neverReady(page, c)));
      await waited.more();
    }
  while (!(await downloadsDone(page)) && !waited.longer(READY_MS)) await waited.more();
  if (!(await downloadsDone(page))) await giveUpDownloads(page);
  await settle(pass);
}

async function neverReady(page: Page, c: Condition): Promise<string> {
  const what = `waited ${READY_MS / 1000} s for ${describeCondition(c)} before filming (the take's "ready")`;
  const sign = await botCheck(page);
  if (sign) return botCheckMessage(what, sign);
  const other = 'hidden' in c ? '' : await nearMisses(page, 'visible' in c ? c.visible : c);
  return `${what}${other || '; check it matches the loaded page'}${skippedSetup(page)}`;
}

export function waiting(pass: Pass) {
  const from = Date.now();
  let onPage = 0;
  return {
    longer: (ms: number) => onPage >= ms && Date.now() - from >= ms,
    more: async () => {
      await pass(100);
      onPage += 100;
    },
  };
}

async function settle(pass: Pass) {
  for (let s = 0; s < SETTLE_MS; s += 100) await pass(100);
}

async function stopIfBroken(page: Page, pass: Pass) {
  const waited = waiting(pass);
  for (let broken = await brokenPage(page); broken; broken = await brokenPage(page)) {
    if (waited.longer(isLoading(page) ? READY_MS : EMPTY_MS)) throw new TakeError(-1, broken);
    await waited.more();
  }
}

async function openingPictures(page: Page, pass: Pass) {
  if (await downloadsDone(page, true)) return;
  const until = Date.now() + PICTURES_MS;
  while (!(await downloadsDone(page, true)) && Date.now() < until) await pass(100);
  await giveUpDownloads(page);
  await settle(pass);
}

type GivenUp = { __takeGaveUp?: true };

function allDownloaded(opening: boolean): boolean {
  const near = (el: Element, seen: boolean): boolean => {
    const view = el.ownerDocument.defaultView!;
    const { width, right, bottom, top, left } = el.getBoundingClientRect();
    if (!(width || seen) || bottom <= -view.innerHeight || right <= -view.innerWidth || top >= 2 * view.innerHeight || left >= 2 * view.innerWidth) return false;
    return !view.frameElement || near(view.frameElement, false);
  };
  return rootsIn(document).every((root) => {
    if ('fonts' in root && root.fonts.status === 'loading' && !(root as GivenUp).__takeGaveUp) return false;
    return [...root.querySelectorAll('img')].every((img) => {
      if (img.complete || (img as GivenUp).__takeGaveUp || !near(img, opening && img.checkVisibility())) return true;
      if (!img.currentSrc && img.loading === 'lazy') img.loading = 'eager';
      return false;
    });
  });
}

function stopWaiting(): void {
  for (const root of rootsIn(document)) {
    if ('fonts' in root && root.fonts.status === 'loading') (root as GivenUp).__takeGaveUp = true;
    for (const img of root.querySelectorAll('img')) if (!img.complete) (img as GivenUp).__takeGaveUp = true;
  }
}

const [downloaded, giveUp] = [withHelpers(allDownloaded, rootsIn), withHelpers(stopWaiting, rootsIn)];

export async function downloadsDone(page: Page, opening = false): Promise<boolean> {
  const done = await Promise.all(originsOf(page).map((frame) => frame.evaluate(downloaded, opening).catch(() => true)));
  return done.every(Boolean);
}

export async function giveUpDownloads(page: Page): Promise<void> {
  await Promise.all(originsOf(page).map((frame) => frame.evaluate(giveUp).catch(() => {})));
}

function savedLogin(take: Take): SavedLogin | undefined {
  const name = take.target.login;
  if (!name) return undefined;
  let login: SavedLogin | undefined;
  try {
    login = readLogin(name);
  } catch (e) {
    throw new TakeError(-1, `the saved login "${name}" can't be read (${(e as Error).message}); sign in again: ${loginCommand(take.target.url, name)}`);
  }
  if (!login) throw new TakeError(-1, `there's no saved login "${name}" yet. Sign in once: ${loginCommand(take.target.url, name)}`);
  return login;
}

export function loginCommand(url: string, name: string): string {
  return `take login ${shownUrl(url)}${name === siteHost(url) ? '' : ` --name ${name}`}`;
}
