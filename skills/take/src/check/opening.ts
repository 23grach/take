import type { EventLog } from '../drivers/web/events.ts';
import { blocksOf, blocksUnder, filledIn, STILL_FILLING } from '../picture-blocks.ts';
import type { Report } from './check.ts';

const LOOKS = 8;

export function checkOpening(log: EventLog, captured: (frame: number) => string): Report['findings'][number] {
  const acted = [...log.events.filter((e) => e.type !== 'up').map((e) => e.frame), ...log.steps.filter((s) => s.do === 'hover').map((s) => s.start), ...(log.appearances ?? []).map(([f]) => f)];
  const last = Math.max(0, Math.min(log.frames, ...acted) - 1);
  const view = log.focus ?? { x: 0, y: 0, width: log.viewport[0], height: log.viewport[1] };
  const first = blocksOf(captured(0));
  const played = blocksUnder((log.videos ?? []).flatMap(([f, boxes]) => (f <= last ? boxes : [])), view);
  const filled = (f: number) => filledIn(first, blocksOf(captured(f)), played);
  const share = filled(last);
  if (share < STILL_FILLING) return { name: 'opening', status: 'pass', detail: 'the page is already there in the first picture' };
  const looks = Array.from({ length: LOOKS }, (_, i) => Math.round(((i + 1) * last) / LOOKS));
  const by = looks.find((f) => filled(f) > share / 2)!;
  return { name: 'opening', status: 'warn', detail: `the video opens before the page is finished: parts of it are empty in the first picture and fill in by themselves around ${(by / log.fps).toFixed(1)} s. Name something only the finished page shows in "ready", then record again` };
}
