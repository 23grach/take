import type { Page } from 'playwright';
import type { Clock } from '../drivers/web/clock.ts';
import { freezePage } from '../drivers/web/capture.ts';

export interface Rehearsal {
  clock(): Clock;
  pause(ms: number): Promise<void>;
}

const stepAnimations = (page: Page, ms: number) =>
  page.evaluate((ms) => {
    const onTime = (a: Animation) => !!a.timeline && !('axis' in a.timeline);
    for (const a of document.getAnimations()) {
      const seen = a as Animation & { __take?: boolean };
      if (seen.__take && onTime(a)) a.currentTime = Number(a.currentTime ?? 0) + ms;
      if (!seen.__take && onTime(a) && a.currentTime !== null && Number(a.currentTime) < 0) a.currentTime = 0;
      seen.__take = true;
    }
  }, ms);

export async function rehearsePage(page: Page, speed: number, fps = 60): Promise<Rehearsal> {
  await freezePage(page);
  let requests = 0;
  page.on('request', () => requests++);
  page.on('requestfinished', () => requests--);
  page.on('requestfailed', () => requests--);
  const serverBusy = () => requests > 0;
  const dt = 1000 / fps;
  let due = 0;
  const advance = async (ms: number) => {
    await stepAnimations(page, ms);
    await page.clock.runFor(ms);
    const wait = due - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    due = Math.max(due, performance.now()) + ms / speed;
  };
  return {
    clock() {
      let frame = 0;
      return {
        fps,
        speed,
        serverBusy,
        get frame() {
          return frame;
        },
        async tick() {
          await advance(Math.round((frame + 1) * dt) - Math.round(frame * dt));
          frame++;
        },
      };
    },
    pause: (ms) => advance(Math.round(ms)),
  };
}
