import type { Point } from './geometry.ts';
import { PACING } from './pacing.ts';
import { shown, wait, type PerformState } from './perform-state.ts';
import { followPath, moveTo, press, release } from './pointer.ts';
import { scroll } from './scroll.ts';
import { TakeError } from './take-error.ts';

type Found = { points: Point[] } | { count: number } | null;

function phrasePoints(text: string): Found {
  const groups: Point[][] = [];
  const parts: { n: Text; start: number }[] = [];
  let all = '';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement;
    if (!parent || parent.closest('script, style, noscript, textarea')) continue;
    parts.push({ n: node as Text, start: all.length });
    all += node.textContent ?? '';
  }
  const locate = (index: number) => {
    for (let i = parts.length - 1; i >= 0; i--) if (parts[i].start <= index) return parts[i];
    return null;
  };
  const pointsOf = (rects: { left: number; right: number; top: number; height: number }[]): Point[] => {
    const points: Point[] = [];
    rects.forEach((r, i) => {
      const y = r.top + r.height / 2;
      const x0 = i === 0 ? r.left - 1 : r.left;
      const x1 = r.right + (i === rects.length - 1 ? 1 : 0);
      points.push([x0, y]);
      points.push([x1, y]);
    });
    return points;
  };
  let from = 0;
  while (from <= all.length) {
    const at = all.indexOf(text, from);
    if (at < 0) break;
    const start = locate(at);
    const end = locate(at + text.length);
    if (start && end) {
      const range = document.createRange();
      range.setStart(start.n, at - start.start);
      range.setEnd(end.n, at + text.length - end.start);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
      if (rects.length) groups.push(pointsOf(rects));
    }
    from = at + Math.max(1, text.length);
  }
  const textual = new Set(['text', 'search', 'email', 'url', 'tel', 'number', '']);
  for (const el of document.querySelectorAll('input, textarea')) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) continue;
    if (el.disabled || (el instanceof HTMLInputElement && !textual.has(el.type))) continue;
    const value = el.value;
    const places: number[] = [];
    let at = 0;
    while ((at = value.indexOf(text, at)) >= 0) {
      places.push(at);
      at += text.length;
    }
    if (places.length !== 1) {
      if (places.length > 1) groups.push([], []);
      continue;
    }
    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1 || style.visibility === 'hidden' || style.display === 'none') continue;
    const px = (v: string) => parseFloat(v) || 0;
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) continue;
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const left = r.left + px(style.borderLeftWidth) + px(style.paddingLeft);
    const top = r.top + px(style.borderTopWidth) + px(style.paddingTop);
    const fontSize = px(style.fontSize);
    const line = style.lineHeight === 'normal' ? fontSize * 1.2 : px(style.lineHeight);
    const chosen = value.slice(places[0], places[0] + text.length);
    const lines = chosen.split('\n');
    const startLines = value.slice(0, places[0]).split('\n');
    const points: Point[] = [];
    let row = startLines.length - 1;
    lines.forEach((lineText, i) => {
      const prefix = i === 0 ? startLines[startLines.length - 1] : '';
      const x0 = left + ctx.measureText(prefix).width - el.scrollLeft;
      const x1 = x0 + Math.max(1, ctx.measureText(lineText).width);
      const y = top + row * line + line / 2 - el.scrollTop;
      points.push([i === 0 ? x0 - 1 : x0, y]);
      points.push([x1 + (i === lines.length - 1 ? 1 : 0), y]);
      row++;
    });
    groups.push(points);
  }
  if (!groups.length) return null;
  if (groups.length > 1) return { count: groups.length };
  return { points: groups[0] };
}

async function findPhrase(s: PerformState, text: string): Promise<Point[]> {
  const found = await s.page.evaluate(phrasePoints, text);
  if (!found) throw new TakeError(s.current, `can't find the text "${text}"`);
  if ('count' in found) throw new TakeError(s.current, `${found.count} places show "${text}"; quote a longer piece that appears once`);
  return found.points;
}

function chosen(page: PerformState['page']): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
    return getSelection()?.toString() ?? '';
  });
}

export async function selectText(s: PerformState, text: string): Promise<void> {
  let points = await findPhrase(s, text);
  const [lo, hi] = shown(s);
  if (points[0][1] < lo + 8 || points[0][1] > hi - 8) {
    await scroll(s, 0, Math.round(points[0][1] - (lo + hi) / 2));
    points = await findPhrase(s, text);
  }
  const start = points[0];
  await moveTo(s, async () => start);
  await wait(s, PACING.settle);
  await press(s);
  await followPath(s, points);
  await wait(s, PACING.drag.grip);
  await release(s);
  await wait(s, PACING.settle);
  const got = await chosen(s.page);
  if (got !== text) throw new TakeError(s.current, got ? `the drag selected "${got.slice(0, 60)}"` : `the drag didn't select "${text}"`);
}
