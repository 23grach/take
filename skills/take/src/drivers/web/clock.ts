export interface Clock {
  readonly fps: number;
  readonly frame: number;
  tick(waiting?: boolean): Promise<void>;
}

interface RealtimeClock extends Clock {
  readonly startedAt: number | undefined;
}

export function realtimeClock(fps = 60): RealtimeClock {
  let start: number | undefined;
  let startedAt: number | undefined;
  let frame = 0;
  return {
    fps,
    get frame() {
      return frame;
    },
    get startedAt() {
      return startedAt;
    },
    async tick() {
      if (start === undefined) [start, startedAt] = [performance.now(), Date.now()];
      const due = Math.floor(((performance.now() - start) * fps) / 1000);
      frame = Math.max(frame + 1, due);
      const wait = start + (frame * 1000) / fps - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    },
  };
}

export function wallPacedClock(advance: (ms: number) => Promise<void>, fps = 60): Clock {
  let due = 0;
  let frame = 0;
  return {
    fps,
    get frame() {
      return frame;
    },
    async tick() {
      due = Math.max(due, performance.now()) + 1000 / fps;
      await advance(1000 / fps);
      frame++;
      const wait = due - performance.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    },
  };
}
