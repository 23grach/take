import type { BrowserContext, LaunchOptions as PwLaunchOptions } from 'playwright-core';
import { SAFARI_WINDOW } from '../../take/phone-geometry.ts';
import { nameSystemFont, SYSTEM_FONT_NAMES } from './apple-fonts.ts';
import { addPageStyle } from './page-style.ts';
import { translateCssScript } from './safari-css.ts';

export function hardenLaunchArgs(extra: string[] = []): string[] {
  return [
    '--disable-blink-features=AutomationControlled',
    '--hide-scrollbars',
    '--force-color-profile=srgb',
    ...extra,
  ];
}

export const HARDEN_IGNORE_DEFAULT_ARGS = ['--enable-automation'] as const;

const HARDEN_INIT_SCRIPT = `(() => {
  try {
    Object.defineProperty(Navigator.prototype, 'webdriver', {
      get: () => undefined,
      configurable: true,
    });
  } catch {}
  try {
    if (!window.chrome) {
      Object.defineProperty(window, 'chrome', {
        value: { runtime: {} },
        configurable: true,
        enumerable: true,
        writable: true,
      });
    }
  } catch {}
  try {
    const desc = Object.getOwnPropertyDescriptor(Navigator.prototype, 'plugins');
    if (desc?.get && navigator.plugins?.length === 0) {
      Object.defineProperty(Navigator.prototype, 'plugins', {
        get() {
          return [
            { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
            { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
            { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' },
          ];
        },
        configurable: true,
      });
    }
  } catch {}
  try {
    if (!navigator.languages || navigator.languages.length === 0) {
      Object.defineProperty(Navigator.prototype, 'languages', {
        get: () => Object.freeze(['en-US', 'en']),
        configurable: true,
      });
    }
  } catch {}
})();`;

export function hardenLaunchOptions(opts: {
  headed?: boolean;
  args?: string[];
}): PwLaunchOptions {
  const headed = opts.headed ?? false;
  const options: PwLaunchOptions = {
    headless: !headed,
    args: hardenLaunchArgs(opts.args ?? []),
    ignoreDefaultArgs: [...HARDEN_IGNORE_DEFAULT_ARGS],
  };
  return options;
}

export async function applyHarden(context: BrowserContext): Promise<void> {
  await context.addInitScript(HARDEN_INIT_SCRIPT);
}

export function chromeUserAgent(browserVersion: string, platform: NodeJS.Platform = process.platform): string {
  const ver = browserVersion.replace(/^HeadlessChrome\//i, '').replace(/^Chrome\//i, '') || browserVersion;
  const os =
    platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : platform === 'win32'
        ? 'Windows NT 10.0; Win64; x64'
        : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${ver} Safari/537.36`;
}

export const IPHONE_USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.3 Mobile/15E148 Safari/604.1';

function answerLikeIPhone(): void {
  const claims = { platform: 'iPhone', vendor: 'Apple Computer, Inc.', maxTouchPoints: 5, standalone: false };
  for (const [name, value] of Object.entries(claims)) Object.defineProperty(Navigator.prototype, name, { configurable: true, enumerable: true, get: () => value });
  Object.defineProperty(window, 'outerHeight', { configurable: true, enumerable: true, get: () => screen.height });
  addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  delete (Navigator.prototype as { userAgentData?: unknown }).userAgentData;
  delete (window as { chrome?: unknown }).chrome;
}

const IPHONE_TEXT = `:where(html) { -webkit-font-smoothing: antialiased; }
* { -webkit-tap-highlight-color: transparent !important; }`;

export async function actLikeIPhone(context: BrowserContext, safari: boolean): Promise<void> {
  await context.addInitScript(answerLikeIPhone);
  await context.addInitScript({ content: translateCssScript(safari ? SAFARI_WINDOW : null) });
  await context.addInitScript(nameSystemFont, SYSTEM_FONT_NAMES);
  await context.addInitScript(addPageStyle, ['take-iphone-text', IPHONE_TEXT] as [string, string]);
}

export async function hardenClientHints(
  context: BrowserContext,
  page: { url: () => string },
  userAgent: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  if (userAgent === IPHONE_USER_AGENT) {
    const session = await context.newCDPSession(page as never).catch(() => null);
    await session?.send('Network.setUserAgentOverride', { userAgent, acceptLanguage: 'en-US,en' }).catch(() => {});
    return;
  }
  const ver = /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? '156.0.0.0';
  const major = ver.split('.')[0] ?? '156';
  const metaPlatform = platform === 'darwin' ? 'macOS' : platform === 'win32' ? 'Windows' : 'Linux';
  const platformVersion = platform === 'darwin' ? '14.0.0' : platform === 'win32' ? '15.0.0' : '6.12.0';
  try {
    const session = await context.newCDPSession(page as never);
    await session.send('Network.setUserAgentOverride', {
      userAgent,
      acceptLanguage: 'en-US,en',
      platform: metaPlatform === 'macOS' ? 'MacIntel' : metaPlatform === 'Windows' ? 'Win32' : 'Linux x86_64',
      userAgentMetadata: {
        brands: [
          { brand: 'Not:A-Brand', version: '8' },
          { brand: 'Chromium', version: major },
          { brand: 'Google Chrome', version: major },
        ],
        fullVersionList: [
          { brand: 'Not:A-Brand', version: '10.0.0.0' },
          { brand: 'Chromium', version: ver },
          { brand: 'Google Chrome', version: ver },
        ],
        platform: metaPlatform,
        platformVersion,
        architecture: 'x86',
        model: '',
        mobile: false,
        bitness: '64',
        wow64: false,
      },
    });
  } catch {
  }
}

export async function automationSignals(page: {
  evaluate: (fn: () => unknown) => Promise<unknown>;
}): Promise<{
  webdriver: unknown;
  hasChrome: boolean;
  languages: string[];
  plugins: number;
  userAgent: string;
}> {
  return page.evaluate(() => ({
    webdriver: (navigator as Navigator & { webdriver?: unknown }).webdriver,
    hasChrome: typeof (window as Window & { chrome?: unknown }).chrome === 'object',
    languages: [...navigator.languages],
    plugins: navigator.plugins?.length ?? 0,
    userAgent: navigator.userAgent,
  })) as Promise<{
    webdriver: unknown;
    hasChrome: boolean;
    languages: string[];
    plugins: number;
    userAgent: string;
  }>;
}
