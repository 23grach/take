type Read = 'now' | 'performanceNow';

interface Controller extends Record<Read, () => number> {
  _now: { ticks: number };
  _embedder: { postTask(task: () => void): void };
  addTimer(timer: { type: string; delay?: number }): number;
  __takeLoops?: true;
}

type WithClock = { __pwClock?: { controller: Controller; builtins: { performance: Performance } } };

export const READS_IN_A_LOOP = 100_000;
export const SHORTEST_INTERVAL_MS = 4;

export function loopsEnd([patience, shortest]: [number, number]): void {
  const clock = (globalThis as WithClock).__pwClock?.controller;
  if (!clock || clock.__takeLoops) return;
  clock.__takeLoops = true;
  let reads = 0;
  let furthest = 0;
  const ahead = () => {
    if (!reads++) clock._embedder.postTask(() => void (reads = 0));
    if (reads > patience) furthest = Math.max(furthest, clock._now.ticks) + 1;
    return Math.max(0, furthest - clock._now.ticks);
  };
  for (const read of ['now', 'performanceNow'] as Read[]) {
    const still = clock[read].bind(clock);
    clock[read] = () => still() + ahead();
  }
  const add = clock.addTimer.bind(clock);
  clock.addTimer = (timer) => add(timer.type === 'Interval' ? { ...timer, delay: Math.max(shortest, Number(timer.delay) || 0) } : timer);
}

export function measuresWithTime(): void {
  const { controller, builtins } = (globalThis as WithClock).__pwClock ?? {};
  const page = performance as Performance & { __takeMeasures?: true };
  const real = builtins?.performance;
  if (!controller || !real || page === real || page.__takeMeasures) return;
  const opened = controller.now() - real.now();
  const timing = {};
  for (const name in real.timing) {
    const moment = () => real.timing[name as 'loadEventEnd'];
    Object.defineProperty(timing, name, { enumerable: true, get: () => (typeof moment() === 'number' ? moment() && Math.round(moment() - real.timeOrigin + opened) : () => timing) });
  }
  for (const name in real) {
    if (name === 'now' || name === 'timeOrigin') continue;
    const own = () => real[name as 'eventCounts'] as unknown;
    Object.defineProperty(page, name, { configurable: true, enumerable: true, get: () => (typeof own() === 'function' ? (own() as () => void).bind(real) : own()) });
  }
  const measured = {
    __takeMeasures: true,
    timing,
    mark: (name: string, options?: PerformanceMarkOptions) => real.mark(name, { ...options, startTime: options?.startTime ?? page.now() }),
    measure: (name: string, from?: string | PerformanceMeasureOptions, to?: string) => {
      const span = typeof from === 'object' ? from : { start: from, end: to };
      return real.measure(name, span.end === undefined && span.duration === undefined ? { ...span, end: page.now() } : span);
    },
  };
  for (const [name, value] of Object.entries(measured)) Object.defineProperty(page, name, { configurable: true, writable: true, value });
}
