import type { Page } from 'playwright-core';

const SIGNS = [
  'click the button below to continue shopping',
  'enter the characters you see below',
  "make sure you're not a robot",
  "confirm you're not a robot",
  'verify you are human',
  'verifying you are human',
  'confirm you are human',
  'human verification',
  'checking your browser',
  'checking if the site connection is secure',
  'needs to review the security of your connection',
  'unusual traffic from your computer network',
  'are you a robot',
  'press & hold to confirm you are a human',
  'please enable js and disable any ad blocker',
  'access to this page has been denied',
];
const WALL_WORDS = 1500;

interface Sign {
  words: string;
  wall: boolean;
}

async function signOn(page: Page): Promise<Sign | undefined> {
  const seen = await page
    .evaluate(() => ({
      title: document.title,
      text: (document.body?.innerText ?? '').slice(0, 3000),
      challenge: !!document.querySelector('#challenge-form, #challenge-stage, iframe[src*="challenges.cloudflare.com"], #px-captcha, iframe[src*="geo.captcha-delivery.com"]'),
    }))
    .catch(() => undefined);
  if (!seen) return undefined;
  const text = `${seen.title}\n${seen.text}`.replace(/[’‘]/g, "'");
  const wall = seen.text.length < WALL_WORDS;
  const line = text.split('\n').find((l) => SIGNS.some((s) => l.toLowerCase().includes(s)));
  if (line) return { words: line.trim().slice(0, 80), wall };
  const title = seen.title.trim();
  if (/^just a moment\.\.\.$/i.test(title) || (/^access denied$/i.test(title) && /reference #/i.test(seen.text))) return { words: title, wall };
  return seen.challenge ? { words: title || 'a challenge page', wall: false } : undefined;
}

export const botCheck = async (page: Page) => (await signOn(page))?.words;

export async function botWall(page: Page): Promise<string | undefined> {
  const sign = await signOn(page);
  return sign?.wall ? sign.words : undefined;
}

export const botCheckMessage = (what: string, sign: string) =>
  `${what}: the site is showing a bot check instead of the page ("${sign}"). Take doesn't get past bot checks, and trying again soon brings more of them. Tell the user the site blocks automated browsers, and film another page or a copy of the app`;
