import type { ElementHandle, Frame, Locator, Page } from 'playwright-core';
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

export async function atOnce<T>(loc: Locator, read: (el: ElementHandle<Element>) => Promise<T>): Promise<T | undefined> {
  const found = (await loc.elementHandles()) as ElementHandle<Element>[];
  try {
    return found.length ? await read(found[0]).catch(() => undefined) : undefined;
  } finally {
    await Promise.all(found.map((el) => el.dispose().catch(() => {})));
  }
}

export function describeCondition(c: Condition): string {
  if ('text' in c) return `text "${c.text}" to show`;
  if ('visible' in c) return `${describe(c.visible)} to show`;
  return `${describe(c.hidden)} to go away`;
}

const ANSWER_MS = 300;

export const answered = <T>(ask: Promise<T>, otherwise: T, patience = ANSWER_MS) =>
  Promise.race([ask.catch(() => otherwise), new Promise<T>((r) => setTimeout(() => r(otherwise), patience).unref())]);

export const openedFrames = (page: Page) => page.frames().filter((frame) => frame.url());

export async function shownFrames(page: Page, patience?: number): Promise<Frame[]> {
  const shown = async (frame: Frame) => {
    const holder = await frame.frameElement();
    const box = (await holder.isVisible()) ? await holder.boundingBox() : null;
    return !!box && box.width > 1 && box.height > 1;
  };
  const inside = openedFrames(page).filter((f) => f !== page.mainFrame());
  const seen = await Promise.all(inside.map((frame) => answered(shown(frame), false, patience)));
  return inside.filter((_, i) => seen[i]);
}

interface Matches {
  loc: Locator;
  here: number;
  total: number;
}

interface Counting {
  whenSilent?: number;
  patience?: number;
  count?: (loc: Locator) => Promise<number>;
}

const seen = (loc: Locator) => loc.evaluateAll((found) => found.filter((el) => (el instanceof HTMLInputElement ? el.parentElement ?? el : el).checkVisibility({ opacityProperty: true })).length);

const WRITTEN = ['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'radio', 'checkbox', 'switch', 'treeitem'];

function byWrittenWords(t: Target): ((where: Page | Frame) => Locator) | undefined {
  if (!('role' in t) || !t.name?.trim() || !WRITTEN.includes(t.role)) return undefined;
  const words = t.name.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*');
  const written = t.exact ? new RegExp(`^\\s*${words}\\s*$`) : new RegExp(words, 'i');
  return (where) => locate(where, { role: t.role }).filter({ hasText: written });
}

export async function matches(page: Page, t: Target, options: Counting = {}): Promise<Matches> {
  const named = await matching(page, (where) => locate(where, t), options);
  const written = named.total ? undefined : byWrittenWords(t);
  return written ? matching(page, written, options) : named;
}

async function matching(page: Page, found: (where: Page | Frame) => Locator, { whenSilent = 0, patience, count = (loc: Locator) => loc.count() }: Counting): Promise<Matches> {
  const visible = (where: Page | Frame) => found(where).filter({ visible: true });
  const loc = visible(page);
  const here = await count(loc);
  if (here || page.frames().length === 1) return { loc, here, total: here };
  const inside = await Promise.all((await shownFrames(page, patience)).map(async (frame) => ({ loc: visible(frame), here: await answered(count(visible(frame)).catch(() => 0), whenSilent, patience) })));
  const holding = inside.filter((m) => m.here > 0);
  return { ...(holding[0] ?? { loc, here }), total: holding.reduce((sum, m) => sum + m.here, 0) };
}

export async function holds(page: Page, c: Condition): Promise<boolean> {
  const showing = async (t: Target, whenSilent: number) => (await acrossReload(page, () => matches(page, t, { whenSilent, count: seen }))).total > 0;
  if ('hidden' in c) return !(await showing(c.hidden, 1));
  return showing('text' in c ? c : c.visible, 0);
}

const LISTED = 4;

const onScreenIn = (found: Element[], [top, bottom]: [number, number]) =>
  found.map((el) => {
    const r = el.getBoundingClientRect();
    const y = r.y + r.height / 2;
    return r.width > 0 && r.right > 0 && r.left < innerWidth && y >= top && y <= bottom;
  });

export async function describeMatches(page: Page, t: Target, loc: Locator, shown: [number, number]): Promise<string[]> {
  await installCssHandles(page);
  const on = await loc.evaluateAll(onScreenIn, shown).catch((): boolean[] => []);
  const first = [...on.keys()].sort((a, b) => Number(on[b]) - Number(on[a])).slice(0, LISTED);
  return Promise.all(first.map(async (i) => {
    const match = loc.nth(i);
    const written = (await match.ariaSnapshot({ timeout: 1000 }).catch(() => '')).split('\n')[0];
    const line = written.startsWith("- '") ? written.slice(3).replace(/''/g, "'") : written.slice(2);
    const name = /^[\w-]+ "((?:[^"\\]|\\.)*)"/.exec(line)?.[1].replace(/\\(.)/g, '$1');
    const called = name === undefined ? 'one with no name' : JSON.stringify(name);
    if (!on[i]) return called;
    const own = await match.evaluate((el) => (globalThis as unknown as { __takeUniqueSelector: (el: Element) => string | null }).__takeUniqueSelector(el)).catch(() => null);
    const css = own ?? ('css' in t ? `${t.css} >> visible=true >> nth=${i}` : undefined);
    const box = await match.boundingBox().catch(() => null);
    return `${called} on screen${box ? ` at ${Math.round(box.x + box.width / 2)}, ${Math.round(box.y + box.height / 2)}` : ''}${css ? `: { "css": ${JSON.stringify(css)} }` : ''}`;
  }));
}
