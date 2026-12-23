import type { CDPSession, Page } from 'playwright-core';
import { PHONE } from '../../take/phone-geometry.ts';
import { edgesDue, readEdge, type EdgeColor, type EdgePoints, type EdgeSide, type PageEdges } from './page-edges.ts';

export async function pageEdges(page: Page, cdp: CDPSession, last?: PageEdges, tallest = PHONE.innerHeight.folded): Promise<PageEdges | undefined> {
  const points = await page.evaluate(edgesDue);
  if (!points) return last;
  const [top, bottom] = await Promise.all([edgeColor(page, cdp, 'top', points, tallest), edgeColor(page, cdp, 'bottom', points, tallest)]);
  const [r, g, b] = points.page;
  return { page: `rgb(${r} ${g} ${b})`, top, bottom };
}

async function edgeColor(page: Page, cdp: CDPSession, side: EdgeSide, points: EdgePoints, tallest: number): Promise<EdgeColor> {
  const at = points[side];
  const rest = [side, at, points.page, tallest] as const;
  const objectId = await nodeAt(cdp, [at[0] + points.scrolled[0], at[1] + points.scrolled[1]]);
  if (!objectId) return page.evaluate<EdgeColor>(`(${readEdge})(null, ...${JSON.stringify(rest)})`);
  const { result } = await cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: `function (...rest) { return (${readEdge})(this, ...rest); }`, arguments: rest.map((value) => ({ value })), returnByValue: true });
  return result.value as EdgeColor;
}

export const keptTop = (page: Page) => page.evaluate<EdgeColor>(`(${readEdge})({ element: document.documentElement }, 'top', [0, 0], [0, 0, 0, 0], 0)`);

async function nodeAt(cdp: CDPSession, [x, y]: [number, number]): Promise<string | undefined> {
  try {
    const { backendNodeId } = await cdp.send('DOM.getNodeForLocation', { x: Math.round(x), y: Math.round(y), ignorePointerEventsNone: true });
    return (await cdp.send('DOM.resolveNode', { backendNodeId })).object.objectId;
  } catch {
    return undefined;
  }
}
