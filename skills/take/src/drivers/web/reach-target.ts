import type { Locator } from 'playwright-core';
import { type Spot, type Target } from '../../take/format.ts';
import { PHONE } from '../../take/phone-geometry.ts';
import { botCheck, botCheckMessage } from './bot-check.ts';
import { aimOf, clicks, pointIn, scrollToSee, throughFrames } from './bring-into-view.ts';
import type { Box } from './events.ts';
import { center, fits, roundedBox, type Edges, type Point } from './geometry.ts';
import { nearMisses } from './near-misses.ts';
import { acrossReload } from './new-document.ts';
import { PACING, frames } from './pacing.ts';
import { elementAt, holds, parentOf, withHelpers } from './page-function.ts';
import { idle, shown, tick, wait, type PerformState } from './perform-state.ts';
import { liftKeyboardOver } from './phone-follow.ts';
import { clickHere, moveTo, press, release, type Clicking } from './pointer.ts';
import { scroll } from './scroll.ts';
import { atOnce, describe, describeMatches, matches } from './targets.ts';
import { NotOnPage, TakeError } from './take-error.ts';

export async function find(s: PerformState, t: Target): Promise<Locator> {
  const give = s.clock.frame + frames(PACING.find);
  for (;;) {
    const { loc, total: n } = await matches(s.page, t);
    if (n === 1) return loc;
    const exactly = n > 1 && !('css' in t) && t.exact === undefined ? await matches(s.page, { ...t, exact: true }) : undefined;
    if (exactly?.total === 1) return exactly.loc;
    if (s.clock.frame >= give) {
      if (n === 0) {
        const sign = await botCheck(s.page);
        if (sign) throw new TakeError(s.current, botCheckMessage(`can't find ${describe(t)}`, sign));
        throw new NotOnPage(s.current, `can't find ${describe(t)} (looked for ${PACING.find / 1000} s)${await nearMisses(s.page, t)}`);
      }
      const listed = await describeMatches(s.page, t, loc, shown(s));
      const narrower = 'css' in t ? 'use the "css" given for the one you mean; a click or a hover also takes a point on the page, like "target": [640, 400]' : 'make the target more specific: the full name with "exact": true, or the "css" given for the one on screen';
      throw new TakeError(s.current, `${n} elements match ${describe(t)} (${listed.join(', ')}${n > listed.length ? ', …' : ''}); ${narrower}`);
    }
    await idle(s);
  }
}

function labelInstead(el: Element): Element | null {
  const tiny = (e: Element) => {
    const { width, height } = e.getBoundingClientRect();
    return width < 8 || height < 8;
  };
  return tiny(el) ? [...((el as HTMLInputElement).labels ?? [])].find((label) => !tiny(label) && label.checkVisibility({ opacityProperty: true, visibilityProperty: true })) ?? null : null;
}

async function measure(loc: Locator): Promise<Box | 'redrawn' | 'no size'> {
  const found = await loc.elementHandles();
  try {
    if (found.length !== 1) return 'redrawn';
    const label = (await found[0].evaluateHandle(labelInstead)).asElement();
    const b = await (label ?? found[0]).boundingBox();
    if (b && b.width > 0 && b.height > 0) return b;
    return (await found[0].evaluate((el) => el.isConnected)) ? 'no size' : 'redrawn';
  } finally {
    await Promise.all(found.map((h) => h.dispose()));
  }
}

export async function boxOf(s: PerformState, loc: Locator, t: Target): Promise<Box> {
  const give = s.clock.frame + frames(PACING.find);
  for (let attempt = 0; ; attempt++) {
    const b = await acrossReload(s.page, () => measure(loc));
    if (typeof b === 'object') return roundedBox(b);
    if (attempt > 0) {
      if (b === 'no size') throw new TakeError(s.current, `${describe(t)} has no size on screen`);
      if (s.clock.frame >= give) throw new TakeError(s.current, `${describe(t)} is redrawn all the time, so it can't be reached`);
      await idle(s);
    }
    await find(s, t);
  }
}

export const inView = (s: PerformState, b: Box) => fits(b.x, b.width, [0, s.viewport[0]]) && fits(b.y, b.height, shown(s));

async function liftOver(s: PerformState, box: Box): Promise<boolean> {
  if (!s.phone || !liftKeyboardOver(s.phone, s.clock.frame, box)) return false;
  await wait(s, PHONE.keyboard.slide);
  return true;
}

async function bringIntoView(s: PerformState, loc: Locator, t: Target): Promise<Edges | undefined> {
  const showing = async () => {
    const box = await boxOf(s, loc, t);
    return inView(s, box) || (await liftOver(s, box));
  };
  await showing();
  const { seen } = await scrollToSee(s, loc);
  if (await showing()) return seen;
  await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await tick(s);
  const give = s.clock.frame + frames(PACING.find);
  while (!inView(s, await boxOf(s, loc, t))) {
    if (s.clock.frame >= give) throw new TakeError(s.current, `${describe(t)} stays off screen (waited ${PACING.find / 1000} s for it to come into view)`);
    await idle(s);
  }
}

function nameOf(el: Element | null): string {
  if (!el) return 'nothing (outside the page)';
  const name = (el.getAttribute('aria-label') || (el as HTMLElement).innerText || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const role = el.getAttribute('role') || el.tagName.toLowerCase();
  return name ? `${role} "${name}"` : `a ${role}${el.classList.length ? ` (.${[...el.classList].slice(0, 2).join('.')})` : ''}`;
}

const whatIsAt = (s: PerformState, point: Point) => s.page.evaluate(withHelpers(([x, y]: Point) => nameOf(elementAt(x, y)), nameOf, elementAt), point);

type Grip = [across: number, down: number];

const keepsMenuOpen = withHelpers((el: Element, routes: Point[][]) => {
  let opener = parentOf(el);
  while (opener && !opener.matches(':hover')) opener = parentOf(opener);
  const [target, own] = [el.getBoundingClientRect(), opener?.getBoundingClientRect()];
  const [x, y] = [target.x + target.width / 2, target.y + target.height / 2];
  if (window !== top || !own || (x > own.left && x < own.right && y > own.top && y < own.bottom)) return 0;
  return Math.max(0, routes.findIndex((points) => points.every(([x, y]) => {
    const hit = elementAt(x, y);
    return hit && holds(opener!, hit);
  })));
}, parentOf, elementAt, holds);

export async function travel(s: PerformState, loc: Locator, t: Target, grip?: Grip): Promise<Box> {
  const seen = await bringIntoView(s, loc, t);
  let box = await boxOf(s, loc, t);
  const cut = seen && [seen[0] - box.x, seen[1] - box.y, box.x + box.width - seen[2], box.y + box.height - seen[3]].map((n) => (n > 1 ? n : 0));
  const whole = !cut || cut[0] + cut[2] >= box.width || cut[1] + cut[3] >= box.height;
  await moveTo(s, async () => {
    box = await boxOf(s, loc, t);
    if (grip) return [box.x + box.width * grip[0], box.y + box.height * grip[1]];
    const [left, top, right, bottom] = whole ? [0, 0, 0, 0] : cut;
    return pointIn([box.x + left, box.y + top, box.x + box.width - right, box.y + box.height - bottom], aimOf(s));
  }, s.phone ? {} : { choose: async (routes) => (await atOnce(loc, (el) => el.evaluate(keepsMenuOpen, routes))) ?? 0 });
  return box;
}

const isHit = withHelpers((el: Element, [px, py, box]: [number, number, Box]) => {
  const own = el.getBoundingClientRect();
  const [x, y] = [own.x + ((px - box.x) / box.width) * own.width, own.y + ((py - box.y) / box.height) * own.height];
  const hit = elementAt(x, y);
  return !!hit && clicks(el, hit, [x, y]);
}, clicks, holds, parentOf, elementAt);

const onTop = (s: PerformState, loc: Locator) =>
  throughFrames(s, loc, async (chain) => {
    for (const el of chain) {
      const box = await el.boundingBox();
      if (!box?.width || !box.height || !(await el.evaluate(isHit, [...s.pointer, box] as [number, number, Box]))) return false;
    }
    return true;
  });

async function reach(s: PerformState, loc: Locator, t: Target, grip?: Grip): Promise<Box> {
  let last: Box;
  let lastAt = 0;
  const go = async () => {
    last = await travel(s, loc, t, grip);
    lastAt = s.clock.frame;
    await wait(s, PACING.settle);
  };
  await go();
  const give = s.clock.frame + frames(PACING.find);
  let movingSince: number | undefined;
  for (;;) {
    const box = await boxOf(s, loc, t);
    const [px, py] = s.pointer;
    const inside = px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height;
    if (!inside) {
      if (s.clock.frame >= give) throw new TakeError(s.current, `${describe(t)} keeps moving away from the pointer`);
      await go();
      continue;
    }
    const moving = Math.max(Math.abs(box.x - last!.x), Math.abs(box.y - last!.y)) > PACING.still.pxPerFrame * Math.max(1, s.clock.frame - lastAt);
    [last, lastAt] = [box, s.clock.frame];
    if (moving) movingSince ??= s.clock.frame;
    if (moving && s.clock.frame < movingSince! + frames(PACING.still.longest)) {
      await idle(s);
      continue;
    }
    const onTarget = await acrossReload(s.page, () => onTop(s, loc));
    const disabled = onTarget && (await loc.isDisabled());
    if (onTarget && !disabled) return box;
    if (s.clock.frame >= give) {
      const why = disabled ? `stayed disabled for ${PACING.find / 1000} s` : `is covered by ${await whatIsAt(s, s.pointer)}`;
      throw new TakeError(s.current, `${describe(t)} ${why}`);
    }
    if (!onTarget && (await scrollToSee(s, loc)).moved) await go();
    else await idle(s);
  }
}

export async function click(s: PerformState, loc: Locator, t: Target, how: Clicking = {}, left?: () => number): Promise<Box> {
  const box = await reach(s, loc, t);
  await clickHere(s, how, left);
  return box;
}

const thumbOf = (loc: Locator) =>
  atOnce(loc, (handle) => handle.evaluate((el): Grip | undefined => {
    if (!(el instanceof HTMLInputElement) || el.type !== 'range') return undefined;
    const [lo, hi] = [Number(el.min || 0), Number(el.max || 100)];
    const share = hi > lo ? (el.valueAsNumber - lo) / (hi - lo) : 0;
    const inset = Math.min(0.5, 8 / el.offsetWidth);
    const across = inset + share * (1 - 2 * inset);
    return [getComputedStyle(el).direction === 'rtl' ? 1 - across : across, 0.5];
  }));

async function showTogether(s: PerformState, from: Locator, to: Target) {
  const { loc, total } = await matches(s.page, to);
  if (total !== 1) return;
  await scrollToSee(s, from);
  const [a, b] = [await atOnce(from, (el) => el.boundingBox()), await atOnce(loc, (el) => el.boundingBox())];
  const [lo, hi] = shown(s);
  if (!a || !b || inView(s, roundedBox(b))) return;
  const [top, bottom] = [Math.min(a.y, b.y), Math.max(a.y + a.height, b.y + b.height)];
  if (bottom - top <= hi - lo) await scroll(s, [0, Math.round((top + bottom) / 2 - (lo + hi) / 2)]);
}

const NUDGE = 10;

async function goalOf(s: PerformState, to: Target): Promise<() => Promise<Point>> {
  const { loc: known, total } = await matches(s.page, to);
  const showing = total === 1 && inView(s, await boxOf(s, known, to));
  if (!showing) {
    const [x, y] = s.pointer;
    await moveTo(s, async () => [x, y + NUDGE], { drag: true });
  }
  const loc = await find(s, to);
  if (!s.phone) await scrollToSee(s, loc);
  if (!inView(s, await boxOf(s, loc, to))) throw new TakeError(s.current, `${describe(to)} is too far from what is dragged to be on screen with it: use a taller "viewport", or scroll so that both show`);
  const [x, y] = s.pointer;
  let end: Point;
  return async () => {
    if (!end || Math.hypot(s.pointer[0] - x, s.pointer[1] - y) < NUDGE) end = center(await boxOf(s, loc, to));
    return end;
  };
}

export async function drag(s: PerformState, from: Spot, to: Spot, left?: () => number): Promise<Box | undefined> {
  let box: Box | undefined;
  if (Array.isArray(from)) {
    await moveTo(s, async () => from);
    await wait(s, PACING.settle);
  } else {
    const loc = await find(s, from);
    if (!Array.isArray(to)) await showTogether(s, loc, to);
    box = await reach(s, loc, from, await thumbOf(loc));
  }
  await press(s);
  await wait(s, PACING.drag.grip);
  const goal = Array.isArray(to) ? async () => to : await goalOf(s, to);
  await moveTo(s, goal, { drag: true, atLeast: left && frames(left() - PACING.drag.grip) });
  await wait(s, PACING.drag.grip);
  await release(s);
  await tick(s);
  return box;
}
