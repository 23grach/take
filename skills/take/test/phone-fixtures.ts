import type { PageTop } from '../src/drivers/web/events.ts';
import type { Take } from '../src/take/format.ts';
import { validTake } from './fixtures.ts';

export const WHITE = 'rgb(255 255 255 / 1)';

export const pageTopAt = (scrollY: number, more: Partial<PageTop> = {}): PageTop => ({ scrollY, scrollHeight: 2000, inner: 0, cover: null, depth: 0, color: WHITE, ...more });

export const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => `<p id="r${from + i}" style="margin: 0; height: 44px; border-bottom: 1px solid #ccc">row ${from + i}</p>`).join('');

export const phoneTake = (url: string, steps: unknown[]): Take =>
  validTake({ version: 0, title: 'Phone', loop: 'none', sound: false, target: { kind: 'web', device: 'phone', url, scale: 1 }, steps });
