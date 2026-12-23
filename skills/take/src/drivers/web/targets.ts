import type { Frame, Locator, Page } from 'playwright-core';
import type { Condition, Target } from '../../take/format.ts';
import { installCssHandles } from './css-handle.ts';
import { acrossReload } from './new-document.ts';

export function locate(page: Page | Frame, t: Target): Locator {
  if ('role' in t) return page.getByRole(t.role as Parameters<Page['getByRole']>[0], { name: t.name, exact: t.exact });
  if ('label' in t) return page.getByLabel(t.label, { exact: t.exact });
  if ('text' in t) return page.getByText(t.text, { exact: t.exact });
  if ('placeholder' in t) return page.getByPlaceholder(t.placeholder, { exact: t.exact });
  return page.locator(t.css);
}

export function describe(t: Target): string {
  if ('role' in t) return t.name ? `${t.role} "${t.name}"` : `a ${t.role}`;
  if ('label' in t) return `field labelled "${t.label}"`;
  if ('text' in t) return `text "${t.text}"`;
  if ('placeholder' in t) return `field with placeholder "${t.placeholder}"`;
  return `element "${t.css}"`;
}

export function describeCondition(c: Condition): string {
  if ('text' in c) return `text "${c.text}" to show`;
  if ('visible' in c) return `${describe(c.visible)} to show`;
  return `${describe(c.hidden)} to go away`;
}

const ANSWER_MS = 300;

const answered = <T>(ask: Promise<T>, otherwise: T) =>
  Promise.race([ask.catch(() => otherwise), new Promise<T>((r) => setTimeout(() => r(otherwise), ANSWER_MS))]);

export const openedFrames = (page: Page) => page.frames().filter((frame) => frame.url());

export async function shownFrames(page: Page): Promise<Frame[]> {
  const shown = async (frame: Frame) => {
    const holder = await frame.frameElement();
    const box = (await holder.isVisible()) ? await holder.boundingBox() : null;
    return !!box && box.width > 1 && box.height > 1;
  };
  const inside = openedFrames(page).filter((f) => f !== page.mainFrame());
  const seen = await Promise.all(inside.map((frame) => answered(shown(frame), false)));
  return inside.filter((_, i) => seen[i]);
}

interface Matches {
  loc: Locator;
  here: number;
  total: number;
}

const seen = (loc: Locator) => loc.evaluateAll((found) => found.filter((el) => (el instanceof HTMLInputElement ? el.parentElement ?? el : el).checkVisibility({ opacityProperty: true })).length);

export async function matches(page: Page, t: Target, { whenSilent = 0, count = (loc: Locator) => loc.count() } = {}): Promise<Matches> {
  const visible = (where: Page | Frame) => locate(where, t).filter({ visible: true });
  const loc = visible(page);
  const here = await count(loc);
  if (here || page.frames().length === 1) return { loc, here, total: here };
  const inside = await Promise.all((await shownFrames(page)).map(async (frame) => ({ loc: visible(frame), here: await answered(count(visible(frame)).catch(() => 0), whenSilent) })));
  const found = inside.filter((m) => m.here > 0);
  return { ...(found[0] ?? { loc, here }), total: found.reduce((sum, m) => sum + m.here, 0) };
}

export async function holds(page: Page, c: Condition): Promise<boolean> {
  const showing = async (t: Target, whenSilent: number) => (await acrossReload(page, () => matches(page, t, { whenSilent, count: seen }))).total > 0;
  if ('hidden' in c) return !(await showing(c.hidden, 1));
  return showing('text' in c ? c : c.visible, 0);
}

export async function describeMatches(page: Page, loc: Locator, n: number, [top, bottom]: [number, number]): Promise<string[]> {
  await installCssHandles(page);
  const out: string[] = [];
  for (let i = 0; i < Math.min(n, 4); i++) {
    const match = loc.nth(i);
    const first = (await match.ariaSnapshot({ timeout: 1000 }).catch(() => '')).split('\n')[0];
    const line = first.startsWith("- '") ? first.slice(3).replace(/''/g, "'") : first.slice(2);
    const name = /^[\w-]+ "((?:[^"\\]|\\.)*)"/.exec(line)?.[1].replace(/\\(.)/g, '$1');
    const css = await match
      .evaluate((el, [top, bottom]) => {
        const r = el.getBoundingClientRect();
        const y = r.y + r.height / 2;
        const on = r.width > 0 && r.right > 0 && r.left < innerWidth && y >= top && y <= bottom;
        return on ? (globalThis as unknown as { __takeUniqueSelector: (el: Element) => string | null }).__takeUniqueSelector(el) : null;
      }, [top, bottom] as [number, number])
      .catch(() => null);
    out.push(`${name === undefined ? 'one with no name' : JSON.stringify(name)}${css ? ` on screen: { "css": ${JSON.stringify(css)} }` : ''}`);
  }
  return out;
}
