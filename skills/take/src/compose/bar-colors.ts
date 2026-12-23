import type { Page } from 'playwright';
import type { CaptureInfo } from '../drivers/web/capture.ts';
import type { EventLog } from '../drivers/web/events.ts';
import { blendStrips, stripAt, type Strip } from './phone-edges.ts';

const SAMPLED_FROM_TOP = 5;

export function barColors(log: EventLog, info: CaptureInfo, measure: Page) {
  const changes: [number, string | null][] = [];
  let read = 0;
  const readUpTo = async (g: number) => {
    for (const edges = log.edges ?? []; read < edges.length && edges[read][0] <= g; read++) {
      const [frame, { top }] = edges[read];
      const same = read > 0 && JSON.stringify(edges[read - 1][1].top) === JSON.stringify(top);
      if (same) continue;
      const color = top && typeof top === 'object' ? (await measure.evaluate(sampledColor, [info.frames[frame], SAMPLED_FROM_TOP, log.viewport[0]] as const)) ?? top.sampled : top;
      changes.push([frame, color]);
    }
  };
  let reading = Promise.resolve();
  return async (f: number, loop: number): Promise<Strip | null> => {
    const g = Math.min(f, log.frames - 1);
    await (reading = reading.then(() => readUpTo(g)));
    return blendStrips(stripAt(changes, g), stripAt(changes, 0), loop);
  };
}

async function sampledColor([src, y, width]: readonly [string, number, number]): Promise<string | null> {
  const [samples, majority, alike] = [29, 0.67, 6];
  const image = Object.assign(new Image(), { src });
  await image.decode();
  const scale = image.naturalWidth / width;
  const canvas = Object.assign(document.createElement('canvas'), { width: samples, height: 1 });
  const context = canvas.getContext('2d')!;
  const colors = Array.from({ length: samples }, (_, i) => {
    context.drawImage(image, Math.min(image.naturalWidth - 1, Math.round(((i + 1) / (samples - 0.5)) * image.naturalWidth)), Math.round(y * scale), 1, 1, i, 0, 1, 1);
    return [...context.getImageData(i, 0, 1, 1).data.slice(0, 3)];
  });
  const like = (a: number[]) => colors.filter((b) => Math.hypot(...a.map((v, i) => v - b[i])) <= alike).length;
  const most = colors.reduce((best, color) => (like(color) > like(best) ? color : best));
  return like(most) > samples * majority ? `rgb(${most.join(' ')})` : null;
}
