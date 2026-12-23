import type { Page } from 'playwright-core';
import type { Clock } from '../drivers/web/clock.ts';
import { freezePage, runClock, stepAnimations } from '../drivers/web/capture.ts';

export interface Rehearsal {
  clock(): Clock;
  pause(ms: number): Promise<void>;
}

export async function rehearsePage(page: Page, speed: number, fps = 60): Promise<Rehearsal> {
  await freezePage(page);
  const dt = 1000 / fps;
  let due = 0;
  const advance = async (ms: number, pace: number) => {
    await stepAnimations(page, ms, true);
    await runClock(page, ms);
    const wait = due - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    due = Math.max(due, performance.now()) + ms / pace;
  };
  return {
    clock() {
      let frame = 0;
      return {
        fps,
        get frame() {
          return frame;
        },
        async tick(waiting = false) {
          await advance(Math.round((frame + 1) * dt) - Math.round(frame * dt), waiting ? 1 : speed);
          frame++;
        },
      };
    },
    pause: (ms) => advance(Math.round(ms), speed),
  };
}
