import type { PageTop } from './events.ts';

export function pageTop(newPage: number): PageTop {
  const [zone, every, faint] = [120, 12, 0.1];
  interface TopMemory {
    page: number;
    grown: number;
    anchor: Element | null;
    at: number;
  }
  const w = window as unknown as { __takeTop?: TopMemory };
  if (!w.__takeTop) Object.defineProperty(window, '__takeTop', { value: { page: newPage, grown: 0, anchor: null, at: 0 } });
  const memory = w.__takeTop!;
  const [root, body] = [document.scrollingElement, document.body];
  const upFrom = (el: Element | null) => {
    const chain: Element[] = [];
    for (let e = el; e; e = e.parentElement) chain.push(e);
    return chain;
  };
  const taller = (el: Element) => el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY);
  const bodyScrolls = !!body && body !== root && (body.scrollTop > 0 || taller(body));
  const scrolled = bodyScrolls ? body.scrollTop : scrollY;
  const pinnedOver = (el: Element) => upFrom(el).find((e) => /fixed|sticky/.test(getComputedStyle(e).position));

  let depth = 0;
  for (let y = 0.5; y < zone; y += every)
    for (const x of [0.25, 0.5, 0.75]) {
      const hit = document.elementFromPoint(innerWidth * x, y);
      const pinned = hit && pinnedOver(hit);
      if (pinned && Number(getComputedStyle(pinned).opacity) >= faint) depth = Math.max(depth, pinned.getBoundingClientRect().bottom);
    }

  const placeOf = (el: Element) => el.getBoundingClientRect().top + scrolled;
  if (memory.anchor?.isConnected && memory.anchor.getClientRects().length) {
    const moved = placeOf(memory.anchor) - memory.at;
    if (Math.abs(moved) >= 1) memory.grown += moved;
  }
  const hit = document.elementsFromPoint(innerWidth / 2, depth + 2).find((el) => !pinnedOver(el)) ?? null;
  memory.anchor = upFrom(hit).findLast((el) => el !== root && el !== body && taller(el)) ?? hit;
  if (memory.anchor) memory.at = placeOf(memory.anchor);

  const transition = !!root?.getAnimations({ subtree: true }).some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'));
  const round = (v: number) => Math.round(v * 100) / 100;
  return {
    page: memory.page,
    scrollY: round(scrolled),
    scrollHeight: bodyScrolls ? body.scrollHeight - body.clientHeight + innerHeight : root?.scrollHeight ?? 0,
    content: round(scrolled - memory.grown),
    depth: Math.round(depth),
    ...(bodyScrolls ? { inBody: true as const } : {}),
    ...(transition ? { transition: true as const } : {}),
  };
}
