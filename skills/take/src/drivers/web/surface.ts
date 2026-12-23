import type { Cursor } from './cursor.ts';
import { addNote, type StepLog } from './events.ts';
import type { Point } from './geometry.ts';
import { travelMs } from './pacing.ts';
import { elementAt, withHelpers } from './page-function.ts';
import { moveTo } from './pointer.ts';
import type { PerformState } from './perform-state.ts';
import { showsNoCursor } from '../../take/format.ts';

function footprint(cursor: Cursor | undefined): [number, number, number, number] {
  const kind = typeof cursor === 'object' ? cursor.fallback : cursor ?? 'default';
  if (kind === 'none') return [0, 0, 0, 0];
  if (kind === 'text' || kind === 'vertical-text') return [-7, -11, 14, 22];
  return [-2, -2, 16, 22];
}

interface Look {
  x: number;
  y: number;
  w: number;
  h: number;
  box: [number, number, number, number];
  warn: boolean;
}

function lookAt(arg: Look): { covered: boolean; spot: [number, number] | null } {
  const { x, y, w, h, box, warn } = arg;
  const [dx, dy, fw, fh] = box;
  const rects: { l: number; t: number; r: number; b: number }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement;
    if (!parent || parent.closest('script, style, noscript')) continue;
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push({ l: r.left, t: r.top, r: r.right, b: r.bottom });
  }
  const active = document.activeElement;
  const editing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable);
  const field = editing && active instanceof Element ? active.getBoundingClientRect() : null;
  const overlaps = (px: number, py: number, skipField: boolean) => {
    if (fw === 0 || fh === 0) return false;
    if (skipField && field && px >= field.left && px <= field.right && py >= field.top && py <= field.bottom) return false;
    const hit = { l: px + dx, t: py + dy, r: px + dx + fw, b: py + dy + fh };
    return rects.some((r) => hit.l < r.r && hit.r > r.l && hit.t < r.b && hit.b > r.t);
  };
  const interactive = 'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [contenteditable="true"], [contenteditable=""]';
  const near = (px: number, py: number) => rects.some((r) => px > r.l - 48 && px < r.r + 48 && py > r.t - 48 && py < r.b + 48);
  const blocked = (px: number, py: number) => {
    if (overlaps(px, py, false) || near(px, py)) return true;
    return !!elementAt(px, py)?.closest(interactive);
  };
  const covered = overlaps(x, y, warn);
  if (warn || (!overlaps(x, y, false) && !near(x, y))) return { covered, spot: null };
  const margin = 36;
  const inside = (px: number, py: number) => px >= margin && py >= margin && px <= w - margin && py <= h - margin;
  for (let ring = 1; ring <= 16; ring++) {
    const rad = ring * 28;
    const n = Math.max(10, ring * 6);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad;
      if (!inside(px, py) || blocked(px, py)) continue;
      return { covered, spot: [Math.round(px), Math.round(py)] };
    }
  }
  return { covered, spot: null };
}

const look = withHelpers(lookAt, elementAt);

const aimed = (log: StepLog) => log.do === 'click' || log.do === 'hover' || log.do === 'drag' || log.do === 'type';

function resting(s: PerformState, log: StepLog) {
  return s.watch && !s.phone && !showsNoCursor(s.take) && (aimed(log) || (log.do === 'hold' && s.current === s.take.steps.length - 1));
}

export async function park(s: PerformState, ms: number): Promise<void> {
  if (!s.watch || s.phone || showsNoCursor(s.take) || s.current !== s.take.steps.length - 1) return;
  const read = await s.page.evaluate(look, { x: s.pointer[0], y: s.pointer[1], w: s.viewport[0], h: s.viewport[1], box: footprint(s.cursors.at(-1)?.[1]), warn: false }).catch(() => null);
  if (!read?.spot) return;
  const spot: Point = read.spot;
  if (travelMs(Math.hypot(spot[0] - s.pointer[0], spot[1] - s.pointer[1])) > ms) return;
  await moveTo(s, async () => spot);
}

export async function noteCover(s: PerformState, log: StepLog): Promise<void> {
  if (!resting(s, log)) return;
  const read = await s.page.evaluate(look, { x: s.pointer[0], y: s.pointer[1], w: s.viewport[0], h: s.viewport[1], box: footprint(s.cursors.at(-1)?.[1]), warn: true }).catch(() => null);
  if (!read?.covered) return;
  (s.eventLog.covered ??= []).push(Math.max(0, s.clock.frame - 1));
  addNote(log, 'the cursor covers the words');
}
