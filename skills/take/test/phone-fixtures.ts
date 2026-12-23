import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { Page } from 'playwright';
import { openTake } from '../src/drivers/web/browser.ts';
import { frameFile } from '../src/drivers/web/capture.ts';
import { CAPTURE_FORMAT, type EventLog, type KeyboardField, type KeyboardUp, type PageTop } from '../src/drivers/web/events.ts';
import { mediaTool } from '../src/media-tools.ts';
import type { Take } from '../src/take/format.ts';
import { servePage, validTake } from './fixtures.ts';

export const WHITE = 'rgb(255 255 255)';

export const pageTopAt = (scrollY: number, more: Partial<PageTop> = {}): PageTop => ({ page: 1, scrollY, scrollHeight: 2000, content: scrollY, depth: 0, ...more });

export const fieldLook = (more: Partial<KeyboardField> = {}): KeyboardField => ({ keys: 'text', passwords: false, enter: 'return', shift: false, autofill: false, previous: true, next: true, ...more });

export const keyboardShown = (more: object = {}) => ({ ...fieldLook(), up: 1, opacity: 1, lift: 0, rise: 0, layout: 'letters', bottom: 'plain', language: 'en', pressed: null, ...more });

export const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => `<p id="r${from + i}" style="margin: 0; height: 44px; border-bottom: 1px solid #ccc">row ${from + i}</p>`).join('');

export const phoneTake = (url: string, steps: unknown[], target = {}): Take =>
  validTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url, scale: 1, ...target }, steps });

interface PhoneSite {
  steps?: unknown[];
  target?: Record<string, unknown>;
  csp?: string;
  start?: string;
  files?: Record<string, string>;
  prepare?: (page: Page) => Promise<unknown>;
}

export async function onPhone(html: string, check: (page: Page, take: Take) => Promise<void>, { steps = [{ do: 'hold', ms: 100 }], target, csp, start = '<!doctype html>', files = {}, prepare }: PhoneSite = {}): Promise<void> {
  const site = await servePage((req, res) => {
    const file = files[req.url!];
    res.writeHead(200, { 'content-type': req.url!.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8', ...(csp ? { 'content-security-policy': csp } : {}) });
    res.end(file ?? `${start}<meta name="viewport" content="width=device-width">${html}`);
  });
  try {
    const take = phoneTake(site.url, steps, target);
    const { browser, page } = await openTake(take, { prepare });
    try {
      await check(page, take);
    } finally {
      await browser.close();
    }
  } finally {
    await site.close();
  }
}

export const keyboardUp = (since: number, more: Partial<KeyboardUp> = {}): KeyboardUp => ({ ...fieldLook(), since, lift: 0, ...more });

export function phoneCapture(dir: string, frames: number, page: string, more: Partial<EventLog> = {}): EventLog {
  fs.mkdirSync(path.join(dir, 'frames'), { recursive: true });
  execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-f', 'lavfi', '-i', page.replace(/^color=/, 'color=size=402x812:rate=60:'), '-frames:v', String(frames), '-start_number', '0', '-q:v', '1', path.join(dir, 'frames/f%05d.jpg')]);
  const log: EventLog = {
    version: CAPTURE_FORMAT, title: 't', url: 'http://127.0.0.1:4300/', address: 'shop.example', fps: 60, device: 'phone', frame: 'safari', viewport: [402, 812], scale: 1, frames,
    pointer: Array(frames).fill([200, 400]), cursors: [[0, 'default']], carets: [[0, null]], events: [], steps: [{ index: 0, do: 'hold', start: 0, end: frames - 1 }], marks: {}, loop: 'none',
    keyboard: [], tops: [[0, pageTopAt(0)]], edges: [[0, { page: WHITE, top: null, bottom: null }]], folds: [], ...more,
  };
  fs.writeFileSync(path.join(dir, 'capture.json'), JSON.stringify({ version: CAPTURE_FORMAT, mode: 'studio', fps: 60, size: [402, 812], frames: Array.from({ length: frames }, (_, i) => frameFile(i)), renderSeconds: 0, images: frames }));
  fs.writeFileSync(path.join(dir, 'events.json'), JSON.stringify(log));
  return log;
}
