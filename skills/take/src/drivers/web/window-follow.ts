import type { CDPSession, Page } from 'playwright-core';
import { pageSession } from './capture.ts';
import { keptTop, pageEdges } from './edge-reader.ts';
import type { Event, PageHistory } from './events.ts';
import { acrossReload } from './new-document.ts';
import type { PageEdges } from './page-edges.ts';

export interface WindowTrack {
  cdp: CDPSession;
  height: number;
  first: number;
  furthest: number;
  document: string;
  opened: number;
  scrolledByHand: boolean;
  edges: [number, PageEdges][];
  history: [number, PageHistory][];
}

const visited = (cdp: CDPSession) => cdp.send('Page.getNavigationHistory');
const documentOf = async (cdp: CDPSession) => (await cdp.send('Page.getFrameTree')).frameTree.frame.loaderId;

export async function windowTrack(page: Page, height: number, frame: number): Promise<WindowTrack> {
  const cdp = await pageSession(page);
  const [{ currentIndex: first }, document, edges] = [await visited(cdp), await documentOf(cdp), await pageEdges(page, cdp, undefined, height)];
  return { cdp, height, first, furthest: first, document, opened: frame - 1, scrolledByHand: false, edges: edges ? [[frame, edges]] : [], history: [] };
}

function log<T>(changes: [number, T][], frame: number, now: T) {
  if (!changes.length || JSON.stringify(changes.at(-1)![1]) !== JSON.stringify(now)) changes.push([frame, now]);
}

async function touched(w: WindowTrack, page: Page, events: Event[]): Promise<boolean> {
  const since = (...types: Event['type'][]) => (events.findLast((e) => types.includes(e.type))?.frame ?? -Infinity) > w.opened;
  if (since('down', 'key')) return true;
  if (!w.scrolledByHand && since('scroll')) w.scrolledByHand = await page.evaluate(() => scrollY > 0);
  return w.scrolledByHand;
}

export async function followWindow(w: WindowTrack, page: Page, frame: number, events: Event[]) {
  const [{ currentIndex: at, entries }, document] = await acrossReload(page, () => Promise.all([visited(w.cdp), documentOf(w.cdp)]));
  if (document !== w.document) Object.assign(w, { document, opened: frame, scrolledByHand: false });
  const last = w.edges.at(-1)?.[1];
  const read = async () => ((await touched(w, page, events)) && last ? { ...last, top: await keptTop(page) } : pageEdges(page, w.cdp, last, w.height));
  const edges = await acrossReload(page, read).catch(() => last);
  if (edges) log(w.edges, frame, edges);
  w.furthest = Math.min(entries.length - 1, Math.max(w.furthest, at));
  log(w.history, frame, { back: at > w.first, forward: at < w.furthest });
}
