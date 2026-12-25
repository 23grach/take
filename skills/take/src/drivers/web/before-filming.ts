import type { Page, Request } from 'playwright-core';
import type { Take } from '../../take/format.ts';
import { blockChanged, blocksOf, blocksUnder } from '../../picture-blocks.ts';
import { finishLoading, untilReady, waiting, type Pass } from './browser.ts';
import type { Clock } from './clock.ts';
import { performSetup } from './driver.ts';
import { loadingParts, watchOf } from './page-watch.ts';
import { photograph } from './safari-window.ts';
import { unfinishedNote, unfinishedWords } from './unfinished.ts';

const AFTER_SETUP_MS = 600;
const NEW_PAGE_MS = 1000;
const ANSWER_MS = 5000;
const QUIET_LOOKS = 2;
const LOADING_MS = 10_000;

export async function prepareScreen(page: Page, take: Take, clock: Clock, pass: Pass): Promise<void> {
  const setup = watchSetup(page);
  try {
    if (await performSetup(page, take, clock)) {
      await pass(AFTER_SETUP_MS);
      await setup.answered(pass);
    }
  } finally {
    setup.forget();
  }
  await untilReady(page, take.ready, pass);
  await untilStill(page, pass);
  if (!take.ready) await untilLoaded(page, pass);
  const unfinished = await unfinishedWords(page);
  if (unfinished) watchOf(page).notes.push(unfinishedNote(unfinished, 'first'));
}

async function untilLoaded(page: Page, pass: Pass): Promise<void> {
  const loading = async () => (await unfinishedWords(page))?.kind === 'loading';
  if (!(await loading())) return;
  const waited = waiting(pass);
  while (!waited.longer(LOADING_MS) && (await loading())) await waited.more();
  await untilStill(page, pass);
}

function watchSetup(page: Page) {
  const { pending } = watchOf(page);
  const before = new Set(pending);
  let opened = false;
  const onOpened = () => void (opened = true);
  page.on('domcontentloaded', onOpened);
  const asked = (r: Request) => !before.has(r) && (['fetch', 'xhr'].includes(r.resourceType()) || (r.isNavigationRequest() && r.frame() === page.mainFrame()));
  return {
    async answered(pass: Pass) {
      const waited = waiting(pass);
      for (let quiet = 0; quiet < QUIET_LOOKS && !waited.longer(ANSWER_MS); quiet = [...pending].some(asked) ? 0 : quiet + 1) await waited.more();
      if (!opened) return;
      await finishLoading(page);
      await pass(NEW_PAGE_MS);
    },
    forget: () => void page.off('domcontentloaded', onOpened),
  };
}

const LOOK_EVERY_MS = 150;
const STILL_LOOKS = 2;
const LONGEST_MS = 3000;
const MOVES = 0.05;
const LOOK_QUALITY = 60;

const videosHere = () => [...document.querySelectorAll('video')].map((video) => {
  const { x, y, width, height } = video.getBoundingClientRect();
  return { x, y, width, height };
});

export const videoBoxes = (page: Page) => page.evaluate(videosHere).catch(() => []);

async function untilStill(page: Page, pass: Pass): Promise<void> {
  const look = async () => blocksOf(await photograph(page, { type: 'jpeg', quality: LOOK_QUALITY }));
  const { width, height } = page.viewportSize()!;
  const playing = blocksUnder(await videoBoxes(page), { x: 0, y: 0, width, height });
  let since = await look();
  for (let passed = 0, still = 0; passed < LONGEST_MS && still < STILL_LOOKS; passed += LOOK_EVERY_MS) {
    await pass(LOOK_EVERY_MS);
    const now = await look();
    const moved = since.filter((was, i) => !playing.has(i) && blockChanged(was, now[i])).length;
    if (loadingParts(page)) still = 0;
    else if (moved < MOVES * now.length) still++;
    else [since, still] = [now, 0];
  }
}
