export interface Clock {
  readonly fps: number;
  readonly frame: number;
  tick(waiting?: boolean): Promise<void>;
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
