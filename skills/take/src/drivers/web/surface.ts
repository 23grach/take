import type { Cursor } from './cursor.ts';
import { addNote, type StepLog } from './events.ts';
import type { Point } from './geometry.ts';
import { frames, travelMs } from './pacing.ts';
import { elementAt, withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';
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
  warn?: 'all' | 'others';
}

function lookAt(arg: Look): { covered: boolean; spot: [number, number] | null } {
  const { x, y, w, h, box, warn } = arg;
  const [dx, dy, fw, fh] = box;
  const rects: { l: number; t: number; r: number; b: number; words: Element | null }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const parent = (node as Text).parentElement;
    if (!parent || parent.closest('script, style, noscript')) continue;
    if (!node.textContent?.trim()) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (r.width > 0.5 && r.height > 0.5) rects.push({ l: r.left, t: r.top, r: r.right, b: r.bottom, words: node.textContent.trim().length > 2 ? parent : null });
  }
  const active = document.activeElement;
  const editing = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active instanceof HTMLElement && active.isContentEditable);
  const field = editing && active instanceof Element ? active.getBoundingClientRect() : null;
  const overlaps = (px: number, py: number) => {
    if (fw === 0 || fh === 0) return false;
    const hit = { l: px + dx, t: py + dy, r: px + dx + fw, b: py + dy + fh };
    return rects.some((r) => hit.l < r.r && hit.r > r.l && hit.t < r.b && hit.b > r.t);
  };
  const interactive = 'a, button, input, textarea, select, summary, label, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [contenteditable="true"], [contenteditable=""]';
  const near = (px: number, py: number) => rects.some((r) => px > r.l - 48 && px < r.r + 48 && py > r.t - 48 && py < r.b + 48);
  const blocked = (px: number, py: number) => {
    if (overlaps(px, py) || near(px, py)) return true;
    return !!elementAt(px, py)?.closest(interactive);
  };
  const pointedAt = warn === 'others' ? elementAt(x, y)?.closest(interactive) : null;
  const seenThere = (words: Element, px: number, py: number) => {
    const top = elementAt(px, py);
    return !!top && (top.contains(words) || words.contains(top));
  };
  const hides = (r: (typeof rects)[number]) => {
    if (!r.words || pointedAt?.contains(r.words)) return false;
    const [l, t, right, bottom] = [Math.max(r.l, x + dx), Math.max(r.t, y + dy), Math.min(r.r, x + dx + fw), Math.min(r.b, y + dy + fh)];
    return right - l >= 6 && bottom - t >= 6 && seenThere(r.words, (l + right) / 2, (t + bottom) / 2);
  };
  const covered = warn ? !(field && x >= field.left && x <= field.right && y >= field.top && y <= field.bottom) && rects.some(hides) : overlaps(x, y);
  if (warn || (!overlaps(x, y) && !near(x, y))) return { covered, spot: null };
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

function lookHere(s: PerformState, warn?: Look['warn']) {
  const at: Look = { x: s.pointer[0], y: s.pointer[1], w: s.viewport[0], h: s.viewport[1], box: footprint(s.cursors.at(-1)?.[1]), ...(warn ? { warn } : {}) };
  return s.page.evaluate(look, at).catch(() => null);
}

const lastPointed = (s: PerformState) => s.take.steps.slice(0, s.current).findLast((step) => ['click', 'hover', 'drag'].includes(step.do) || (step.do === 'type' && step.target));

const tooltipShows = withHelpers(
  () => rootsIn(document).some((root) => [...root.querySelectorAll<HTMLElement>('[role=tooltip]')].some((el) => el.offsetWidth > 1 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))),
  rootsIn,
);

const holdsSomethingOpen = async (s: PerformState) => lastPointed(s)?.do === 'hover' || (await s.page.evaluate(tooltipShows).catch(() => false));

const isLast = (s: PerformState) => s.current === s.take.steps.length - 1;

const READ_MS = 700;

function restsLong(s: PerformState, log: StepLog) {
  if (!s.watch || s.phone || showsNoCursor(s.take) || log.do !== 'hold') return false;
  const pointed = lastPointed(s);
  return isLast(s) ? pointed?.do !== 'hover' : !!pointed && pointed.do !== 'hover' && s.clock.frame - log.start >= frames(READ_MS);
}

export async function park(s: PerformState, ms: number): Promise<void> {
  if (!s.watch || s.phone || showsNoCursor(s.take) || !isLast(s) || (await holdsSomethingOpen(s))) return;
  const read = await lookHere(s);
  if (!read?.spot) return;
  const spot: Point = read.spot;
  if (travelMs(Math.hypot(spot[0] - s.pointer[0], spot[1] - s.pointer[1])) > ms) return;
  await moveTo(s, async () => spot);
}

export async function noteCover(s: PerformState, log: StepLog): Promise<void> {
  if (!restsLong(s, log)) return;
  const read = await lookHere(s, isLast(s) ? 'all' : 'others');
  if (!read?.covered) return;
  (s.eventLog.covered ??= []).push(Math.max(0, s.clock.frame - 1));
  addNote(log, 'the cursor covers the words');
}
