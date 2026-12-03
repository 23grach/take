import type { Page } from 'playwright';
import type { Clock } from '../drivers/web/clock.ts';
import { freezePage } from '../drivers/web/capture.ts';

export interface Rehearsal {
  clock(): Clock & { resume(): void };
  pause(ms: number): Promise<void>;
}

export async function rehearsePage(page: Page, speed: number, fps = 60): Promise<Rehearsal> {
  const cdp = await freezePage(page);
  await cdp.send('Animation.setPlaybackRate', { playbackRate: speed });
  let requests = 0;
  page.on('request', () => requests++);
  page.on('requestfinished', () => requests--);
  page.on('requestfailed', () => requests--);
  const serverBusy = () => requests > 0;
  const dt = 1000 / fps;
  const rate = fps * speed;
  return {
    clock() {
      let start: number | undefined;
      let frame = 0;
      return {
        fps,
        speed,
        serverBusy,
        get frame() {
          return frame;
        },
        async tick() {
          start ??= performance.now();
          const next = Math.max(frame + 1, Math.floor(((performance.now() - start) * rate) / 1000));
          await page.clock.runFor(Math.round(next * dt) - Math.round(frame * dt));
          frame = next;
          const wait = start + (frame * 1000) / rate - performance.now();
          if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        },
        resume() {
          if (start !== undefined) start = performance.now() - (frame * 1000) / rate;
        },
      };
    },
    async pause(ms) {
      await page.clock.runFor(Math.round(ms));
      await page.waitForTimeout(ms / speed);
    },
  };
}
