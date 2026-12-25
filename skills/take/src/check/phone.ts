import { stageLayout } from '../compose/stage-layout.ts';
import { stripAt } from '../compose/phone-edges.ts';
import { bandAt, everyFrame } from '../compose/phone-status-band.ts';
import { loadTheme } from '../compose/themes.ts';
import type { Box, EventLog } from '../drivers/web/events.ts';
import type { EdgeColor, EdgeSide } from '../drivers/web/page-edges.ts';
import { frames, KEYBOARD_SLIDE } from '../drivers/web/pacing.ts';
import { rawPictures } from '../media-tools.ts';
import { PHONE, phonePage } from '../take/phone-geometry.ts';
import type { Report } from './check.ts';
import type { Filmed } from './inspect.ts';

type Rgb = [number, number, number];
type Picture = (x: number, y: number) => Rgb;

const FADE = frames(PHONE.edgeFade);
const NEAR = 14;
const APART = 40;
const LEAST_CONTRAST = 2;
const RECHECK = 12;
const MOST_MOMENTS = 80;
const CLOCK = { x: 55, y: 24, width: 52, height: 17 };
const INSIDE = 5;
const FROM_THE_END = 8;
const NEXT_ROWS = 12;
const REPLACED = 0.25;

interface PhoneVideo extends Pick<Filmed, 'log' | 'themeName' | 'captured'> {
  video: string;
}

export function checkPhone({ video, log, themeName, captured }: PhoneVideo): Report['findings'] {
  if (!log.edges?.length) return [];
  const moments = momentsOf(log);
  const near = (f: number) => [f - RECHECK, f, f + RECHECK].filter((g) => g >= 0 && g < log.frames);
  const drawn = screens(video, log, themeName, [...new Set(moments.flatMap(near))]);
  const sides = (['top', 'bottom'] as const).map((side) => ({ side, wrong: moments.filter((f) => !stripRows(log, side, f).every((y) => stripIsRight(log, side, f, y, drawn.get(f)!, captured))) }));
  const faint = moments.filter((f) => near(f).every((g) => clockContrast(drawn.get(g)!) < LEAST_CONTRAST));
  const at = (list: number[]) => list.slice(0, 4).map((f) => `${(f / log.fps).toFixed(2)} s`).join(', ') + (list.length > 4 ? '…' : '');
  const wrong = sides.filter((s) => s.wrong.length).map((s) => `the strip ${s.side === 'top' ? 'behind the clock' : "under Safari's bar"} has a colour the page never gave it at ${at(s.wrong)}`);
  const old = moments.filter((f) => rowsAreOld(log, f, captured));
  return [
    wrong.length
      ? { name: 'strips', status: 'fail', detail: `${wrong.join('; ')}: record it again, and look at the enlarged strips on the contact sheet` }
      : old.length
        ? { name: 'strips', status: 'warn', detail: `the page behind the clock is from before the page under it changed, at ${at(old)}: scroll so that nothing which moves sideways or changes sits across the top edge` }
        : { name: 'strips', status: 'pass', detail: `the strips above and below the page are the ones recorded, at ${moments.length} moments` },
    { name: 'clock', status: faint.length ? 'fail' : 'pass', detail: faint.length ? `the phone's clock can hardly be read against what is behind it at ${at(faint)}` : "the phone's clock can be read all the way" },
  ];
}

export function momentsOf(log: EventLog): number[] {
  const last = log.frames - 1;
  const changes = (log.edges ?? []).slice(1).flatMap(([f]) => [f + Math.floor(FADE / 2), f + FADE]);
  const all = [...new Set([0, ...log.steps.map((s) => s.end), ...changes, last])].filter((f) => f >= 0 && f <= last).sort((a, b) => a - b);
  if (all.length <= MOST_MOMENTS) return all;
  return Array.from({ length: MOST_MOMENTS }, (_, i) => all[Math.round((i * (all.length - 1)) / (MOST_MOMENTS - 1))]);
}

export interface PhoneSheet {
  device: Box;
  screen: Box;
  steps: number[];
}

export function phoneSheet({ log, themeName }: Pick<PhoneVideo, 'log' | 'themeName'>): PhoneSheet | undefined {
  const { phone, box, scale } = stageLayout(log, loadTheme(themeName, log.resolution).theme, themeName);
  if (!phone) return undefined;
  const whole = (x: number, y: number, width: number, height: number): Box => ({ x: Math.round(x * scale), y: Math.round(y * scale), width: Math.round(width * scale), height: Math.round(height * scale) });
  return {
    device: whole(box.left, box.top, box.width, box.height),
    screen: whole(box.screenLeft, box.screenTop, box.screenWidth, box.screenHeight),
    steps: log.steps.map((_, i) => Math.max(0, (log.steps[i + 1]?.start ?? log.frames) - 1)),
  };
}

function screens(video: string, log: EventLog, themeName: string, wanted: number[]): Map<number, Picture> {
  const list = wanted.sort((a, b) => a - b);
  const { x, y, width, height } = phoneSheet({ log, themeName })!.screen;
  const [w, h] = PHONE.screen;
  const pictures = pixels(video, `select='${list.map((f) => `eq(n\\,${f})`).join('+')}',crop=${width}:${height}:${x}:${y}:exact=1,scale=${w}:${h}:flags=area`, w, '-fps_mode', 'passthrough');
  return new Map(list.map((f, i) => [f, (px, py) => pictures(px, i * h + py)]));
}

function pixels(file: string, filter: string, width: number, ...more: string[]): Picture {
  const rgb = rawPictures(file, `${filter},format=rgb24`, ...more);
  return (x, y) => {
    const i = (y * width + x) * 3;
    return [rgb[i], rgb[i + 1], rgb[i + 2]];
  };
}

const row = (picture: Picture, y: number): Rgb[] => Array.from({ length: PHONE.screen[0] - 40 }, (_, i) => picture(i + 20, y));

const middle = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const median = (seen: Rgb[]): Rgb => [0, 1, 2].map((c) => middle(seen.map((rgb) => rgb[c]))) as Rgb;
const apart = (a: Rgb, b: Rgb) => Math.max(...a.map((v, c) => Math.abs(v - b[c])));
const rgbOf = (color: string) => color.match(/\d+/g)!.map(Number) as Rgb;

function windowEnd(log: EventLog, f: number): number {
  const fold = log.folds?.findLast(([at]) => at <= f)?.[1] ?? 0;
  return Math.round(PHONE.pageTop + PHONE.innerHeight.open + (PHONE.innerHeight.folded - PHONE.innerHeight.open) * fold);
}

function stripRows(log: EventLog, side: EdgeSide, f: number): number[] {
  if (side === 'top') return [FROM_THE_END, PHONE.pageTop - INSIDE];
  return keyboardCovers(log, f) ? [] : [windowEnd(log, f) + INSIDE, PHONE.screen[1] - FROM_THE_END];
}

function stripIsRight(log: EventLog, side: EdgeSide, f: number, y: number, drawn: Picture, captured: (frame: number) => string): boolean {
  const seen = median(row(drawn, y));
  const page = (frame: number, at: number) => row(pixels(captured(frame), `scale=${phonePage()[0]}:${phonePage()[1]}:flags=area`, phonePage()[0]), Math.max(0, at - PHONE.pageTop));
  const edge = side === 'top' ? PHONE.pageTop + INSIDE : windowEnd(log, f) - INSIDE;
  const colors = sideColors(log.edges!, side);
  const now = colors.findLastIndex(([at]) => at <= f);
  const options = ([at, color]: [number, EdgeColor]): (string | null)[] =>
    color === null || typeof color === 'string' ? [color] : [color.sampled, ...page(at, edge).map(([r, g, b]) => `rgb(${r} ${g} ${b})`)];
  const befores = now > 0 ? options(colors[now - 1]) : [null];
  const [at, wanted] = colors[now];
  if (wanted === null && side === 'top' && f >= at + FADE && restsAbove(log, f, y)) return apart(rgbOf(colorOfPage(log, f)), seen) <= NEAR;
  if (wanted === null) {
    const old = befores.find((color) => color !== null && apart(rgbOf(color), seen) <= NEAR);
    return !old || f < at + FADE || apart(rgbOf(old), median(page(f, y))) < APART || apart(rgbOf(old), rgbOf(colorOfPage(log, f))) < APART;
  }
  return options(colors[now]).some((color) => befores.some((before) => {
    const strip = stripAt([[at - FADE - 1, before], [at, color]], f);
    return !!strip && apart(rgbOf(strip.color), seen) <= NEAR;
  }));
}

function rowsAreOld(log: EventLog, f: number, captured: (frame: number) => string): boolean {
  if (log.above?.findLast(([at]) => at <= f)?.[1] || keyboardCovers(log, f) || log.edges!.findLast(([at]) => at <= f)![1].top !== null) return false;
  const tops = everyFrame(log.tops!, log.frames);
  const from = bandAt(tops, everyFrame(log.edges!, log.frames).map((edges) => edges.page), f).pieces.at(-1)!;
  if (!('frame' in from)) return false;
  const [width, height] = phonePage();
  const next = Math.round(tops[f].content - tops[from.frame].content);
  if (next < 0 || next + NEXT_ROWS > height) return false;
  const [was, is] = [from.frame, f].map((frame) => pixels(captured(frame), `scale=${width}:${height}:flags=area`, width));
  const spots = Array.from({ length: width * NEXT_ROWS }, (_, i) => [i % width, Math.floor(i / width)]);
  return spots.filter(([x, y]) => apart(was(x, next + y), is(x, y)) > APART).length > REPLACED * spots.length;
}

const colorOfPage = (log: EventLog, f: number) => log.edges!.findLast(([at]) => at <= f)![1].page;

function restsAbove(log: EventLog, f: number, y: number): boolean {
  const top = log.tops?.findLast(([at]) => at <= f)?.[1];
  return !!top && y + 1 < PHONE.pageTop - top.scrollY && !keyboardCovers(log, f) && colorOfPage(log, f) === colorOfPage(log, Math.max(0, f - FADE));
}

function sideColors(edges: NonNullable<EventLog['edges']>, side: EdgeSide): [number, EdgeColor][] {
  const out: [number, EdgeColor][] = [];
  for (const [f, edge] of edges) if (!out.length || JSON.stringify(out.at(-1)![1]) !== JSON.stringify(edge[side])) out.push([f, edge[side]]);
  return out;
}

function keyboardCovers(log: EventLog, f: number): boolean {
  const around = (log.keyboard ?? []).filter(([at]) => at <= f);
  const last = around.at(-1);
  return !!last && (last[1] !== null || f <= last[0] + KEYBOARD_SLIDE);
}

const light = (v: number) => (v <= 10 ? v / 3294 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = ([r, g, b]: Rgb) => 0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(b);

function clockContrast(drawn: Picture): number {
  const seen = Array.from({ length: CLOCK.width * CLOCK.height }, (_, i) => drawn(CLOCK.x + (i % CLOCK.width), CLOCK.y + Math.floor(i / CLOCK.width)));
  const behind = luminance(median(seen));
  return Math.max(...seen.map((rgb) => {
    const [hi, lo] = [luminance(rgb), behind].sort((a, b) => b - a);
    return (hi + 0.05) / (lo + 0.05);
  }));
}
