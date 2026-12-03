export interface GlassTone {
  gain: number;
  bend: number;
  chroma: number;
  over: string;
  fill: string[];
  ring: { width: number; top: string; side: string };
  specular: { width: number; color: string; reach: number };
  shadow: string;
}

export interface GlassLook {
  blur: number;
  bevel: number;
  curve: number;
  light: GlassTone;
  dark: GlassTone;
}

const channels = (color: string): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const [r, g, b, a = '1'] = color.match(/[\d.]+/g) ?? [];
  return [Number(r), Number(g), Number(b), Number(a)];
};
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
const colorLuma = (color: string) => channels(color).slice(0, 3).reduce((sum, c, i) => sum + LUMA[i] * c, 0);
const alpha = (color: string) => channels(color)[3];
const stopsOf = (fill: string[]) => fill.map((stop): [number, string] => [parseFloat(stop.slice(stop.lastIndexOf(' ') + 1)) / 100, stop.slice(0, stop.lastIndexOf(' '))]);
const seenThrough = ({ gain, bend }: GlassTone, luma: number) => gain * luma + bend * luma ** 2;

export function glassTone(tone: GlassTone) {
  const { gain, bend, chroma, over, ring, specular } = tone;
  const seen = seenThrough(tone, colorLuma(over));
  return {
    gain, bend, chroma,
    glow: stopsOf(tone.fill).map(([at, color]) => [at, colorLuma(color) - seen]),
    ring: { width: ring.width, top: alpha(ring.top), side: alpha(ring.side) },
    specular: { width: specular.width, strength: alpha(specular.color), reach: specular.reach },
  };
}

function glassOver(tone: GlassTone, background: string): [string, string][] {
  const behind = channels(background).slice(0, 3);
  const luma = colorLuma(background);
  const lift = seenThrough(tone, luma) - seenThrough(tone, colorLuma(tone.over));
  const hex = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return stopsOf(tone.fill).map(([at, color]) => {
    const bright = colorLuma(color) + lift;
    return [`#${behind.map((c) => hex(bright + tone.chroma * (c - luma))).join('')}`, `${+(at * 100).toFixed(2)}%`];
  });
}

type Stop = [color: string, offset: string, opacity?: number];

export function glassArt(tone: GlassTone, background: string, width: number, height: number): string {
  const gradient = (id: string, stops: Stop[]) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${height}">${stops
    .map(([color, offset, opacity = 1]) => `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity}"/>`).join('')}</linearGradient>`;
  const shape = (inset: number, paint: string) =>
    `<rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${height / 2 - inset}" fill="url(#${paint})"/>`;
  const { ring, specular } = tone;
  const reach = specular.reach * 100;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs>${gradient('fill', glassOver(tone, background))}`
    + gradient('ring', [[ring.top, '0%'], [ring.side, '50%'], [ring.top, '100%']])
    + gradient('light', [[specular.color, '0%'], [specular.color, `${reach}%`, 0], [specular.color, `${100 - reach}%`, 0], [specular.color, '100%']])
    + `</defs>${shape(0, 'ring')}${shape(ring.width, 'fill')}${shape(ring.width, 'light')}${shape(ring.width + specular.width, 'fill')}</svg>`;
  return `background: url("data:image/svg+xml,${encodeURIComponent(svg)}") center / 100% 100% no-repeat; box-shadow: 0 6px 10px -3px ${tone.shadow};`;
}
