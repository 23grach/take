import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Clock } from '../src/drivers/web/clock.ts';
import { PACING } from '../src/drivers/web/pacing.ts';
import { validateTake, type Take } from '../src/take/format.ts';

export function validTake(input: unknown): Take {
  const r = validateTake(input);
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  return r.take;
}

export function fastClock(): Clock {
  let frame = 0;
  return { fps: 60, get frame() { return frame; }, async tick() { frame++; await new Promise((r) => setImmediate(r)); } };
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

export interface TestSite {
  url: string;
  close: () => Promise<void>;
}

export async function servePage(page: string | http.RequestListener): Promise<TestSite> {
  const server = http.createServer(typeof page === 'string' ? (_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page) : page);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`,
    close: () => new Promise<void>((r) => {
      server.close(() => r());
      server.closeAllConnections();
    }),
  };
}

export async function withShortFind<T>(fn: () => Promise<T>): Promise<T> {
  const saved = PACING.find;
  PACING.find = 1500;
  try {
    return await fn();
  } finally {
    PACING.find = saved;
  }
}

export const loggingPage = (body: string, script = '') => `<!doctype html><meta charset="utf-8"><style>
  body { margin: 0; font: 16px system-ui; } button { font: inherit; padding: 10px 16px; cursor: pointer; }
  #toast { position: fixed; left: 0; right: 0; top: 0; height: 200px; background: #222; color: #fff; }
</style>${body}<p id="log"></p><script>
  const log = (t) => (document.getElementById('log').textContent += t + ';');
  ${script}
</script>`;
