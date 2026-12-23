import type { Point } from './geometry.ts';
import { PACING, frames } from './pacing.ts';
import { withHelpers } from './page-function.ts';
import { idle, shown, wait, type PerformState } from './perform-state.ts';
import { followPath, moveTo, press, release } from './pointer.ts';
import { rootsIn } from './roots.ts';
import { scroll } from './scroll.ts';
import { TakeError } from './take-error.ts';

type Found = { points: Point[] } | { count: number } | null;

function phrasePoints(text: string, anyCase: boolean): Found {
  const groups: Point[][] = [];
  const alike = (t: string) => (anyCase ? t.toLowerCase() : t);
  const chars: { node: Text; at: number }[] = [];
  let all = '';
  const add = (char: string, node: Text, at: number) => {
    all += char;
    chars.push({ node, at });
  };
  const blockOf = (el: Element | null) => {
    while (el && getComputedStyle(el).display.startsWith('inline')) el = el.parentElement;
    return el;
  };
  for (const root of rootsIn(document)) {
    if (root !== document && !(root instanceof ShadowRoot)) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let block: Element | null = null;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      const parent = node.parentElement;
      if (parent?.closest('script, style, noscript, textarea')) continue;
      const nowIn = blockOf(parent);
      if (nowIn !== block && all && !all.endsWith(' ')) add(' ', node, 0);
      block = nowIn;
      [...node.data].reduce((at, char) => {
        if (!/\s/.test(char)) add(alike(char).slice(0, char.length), node!, at);
        else if (!all.endsWith(' ')) add(' ', node!, at);
        return at + char.length;
      }, 0);
    }
  }
  text = alike(text).replace(/\s+/g, ' ').trim();
  const pointsOf = (rects: DOMRect[]): Point[] =>
    rects.flatMap((r, i): Point[] => {
      const y = r.top + r.height / 2;
      return [[i === 0 ? r.left - 1 : r.left, y], [r.right + (i === rects.length - 1 ? 1 : 0), y]];
    });
  for (let at = all.indexOf(text); at >= 0; at = all.indexOf(text, at + text.length)) {
    const [start, end] = [chars[at], chars[at + text.length - 1]];
    const range = document.createRange();
    range.setStart(start.node, start.at);
    range.setEnd(end.node, end.at + 1);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (rects.length && start.node.parentElement?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) !== false) groups.push(pointsOf(rects));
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

const phraseIn = withHelpers(({ text, anyCase }: { text: string; anyCase: boolean }) => phrasePoints(text, anyCase), phrasePoints, rootsIn);

const isEmbedded = async (s: PerformState, text: string) => {
  const found = s.page.frames().slice(1).map((frame) => frame.evaluate(phraseIn, { text, anyCase: true }).catch(() => null));
  return (await Promise.all(found)).some(Boolean);
};

async function findPhrase(s: PerformState, text: string): Promise<Point[]> {
  const give = s.clock.frame + frames(PACING.find);
  for (;;) {
    const found = (await s.page.evaluate(phraseIn, { text, anyCase: false })) ?? (await s.page.evaluate(phraseIn, { text, anyCase: true }));
    if (found && 'points' in found) return found.points;
    if (s.clock.frame >= give) throw new TakeError(s.current, found ? `${found.count} places show "${text}"; quote a longer piece that appears once` : (await isEmbedded(s, text)) ? `"${text}" is inside a page embedded in this one, where Take can't find where words stand: drag across it instead, a "drag" step between two points` : `can't find the text "${text}" (looked for ${PACING.find / 1000} s)`);
    await idle(s);
  }
}

const chosen = (s: PerformState) =>
  s.page.evaluate(() => {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
    return getSelection()?.toString() ?? '';
  });

const plain = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

export async function selectText(s: PerformState, text: string): Promise<void> {
  let points = await findPhrase(s, text);
  const [lo, hi] = shown(s);
  if (points[0][1] < lo + 8 || points[0][1] > hi - 8) {
    await scroll(s, [0, Math.round(points[0][1] - (lo + hi) / 2)]);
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
  const got = await chosen(s);
  if (plain(got) !== plain(text)) throw new TakeError(s.current, got ? `the drag selected "${got.slice(0, 60)}"` : `the drag didn't select "${text}"`);
}
