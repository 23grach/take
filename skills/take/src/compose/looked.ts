import type { Frame, Take } from '../take/format.ts';
import { DEFAULTS, PAGE_LIMITS, pointsOutside } from '../take/format.ts';
import { phonePage, plainPhonePage } from '../take/phone-geometry.ts';
import { stageOf } from './stage-layout.ts';
import { windowProblem } from './stage.ts';
import { focusLook, loadTheme, themeProblem } from './themes.ts';

const CAPTURE_SCALES = [1.5, 2, 3, 4];
const DRAFT_SCALE = 1;
const CLOSE_ENOUGH = 0.98;

export function lookedAs(take: Take, name = take.theme): Take {
  const looked = { ...take, theme: name };
  if (themeProblem(name)) return looked;
  const { theme } = loadTheme(name, take.resolution);
  const { frame } = theme;
  const { device, focus } = take.target;
  const viewport = device === 'phone' ? (frame === 'safari' ? phonePage() : plainPhonePage(take.resolution)) : take.given.viewport || focus ? take.target.viewport : pageFor(theme.stage.size, frame);
  const { scale: least } = take.target;
  if ((take.given.scale && least === DRAFT_SCALE) || focus) return { ...looked, target: { ...take.target, frame, viewport } };
  const { scale, box } = stageOf({ device, viewport, frame, resolution: take.resolution }, theme, name);
  const shown = scale * box.k * CLOSE_ENOUGH;
  return { ...looked, target: { ...take.target, frame, viewport, scale: CAPTURE_SCALES.find((s) => s >= Math.max(shown, least)) ?? CAPTURE_SCALES.at(-1)! } };
}

export function videoSize({ theme, target, resolution }: Take): [number, number] {
  if (target.focus) return focusLook(theme, resolution).light.output;
  return stageOf({ device: target.device, viewport: target.viewport, frame: target.frame, resolution }, loadTheme(theme, resolution).theme, theme).output;
}

const TALL = { page: [768, 1024], upTo: 0.95 };
const SQUARE = { page: [1024, 900], upTo: 1.3 };

function pageFor([width, height]: [number, number], frame: Frame): [number, number] {
  const shape = [TALL, SQUARE].find(({ upTo }) => width / height < upTo);
  if (frame !== 'plain') return (shape?.page ?? DEFAULTS.viewport) as [number, number];
  const fit = shape ? shape.page[0] / width : Math.min(1, PAGE_LIMITS[1] / width);
  return [Math.round(width * fit), Math.round(height * fit)];
}

export function pageProblem(take: Take): string | undefined {
  const { theme, target, given, resolution } = take;
  const outside = given.viewport ? [] : pointsOutside(take);
  if (outside.length) return outside.join('\n');
  if (target.device === 'phone' || target.focus) return undefined;
  const narrow = windowProblem(loadTheme(theme, resolution).theme, target.viewport);
  return narrow && `target.viewport: ${narrow}`;
}
