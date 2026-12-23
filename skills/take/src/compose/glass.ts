interface GlassTone {
  gain: number;
  bend: number;
  chroma: number;
  over: string;
  fill: string[];
  ring: { width: number; top: string; side: string };
  specular: { width: number; color: string; reach: number };
  shadow: string;
}

interface LensTone {
  power: number;
  body: [number, number, number];
  chroma: number;
  clear: { from: number; offset: number; power: number };
  top: [number, number, number][];
  bottom: [number, number, number][];
  side: [number, number, number][];
  shine: { width: number; strength: number; fade: number; tint: number };
  ring: { width: number; strength: number; fade: number; top: number };
  shadow: string;
}

export interface GlassLook {
  light: GlassTone;
  dark: GlassTone;
  lens: { haze: { blur: number; color: number }; rim: { width: number; depth: number }; corner: [number, number][]; light: LensTone; dark: LensTone };
}

const channels = (color: string): number[] => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const [r, g, b, a = '1'] = color.match(/[\d.]+/g) ?? [];
  return [Number(r), Number(g), Number(b), Number(a)];
};
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
export const colorLuma = (color: string) => channels(color).slice(0, 3).reduce((sum, c, i) => sum + LUMA[i] * c, 0);
const stopsOf = (fill: string[]) => fill.map((stop): [number, string] => [parseFloat(stop.slice(stop.lastIndexOf(' ') + 1)) / 100, stop.slice(0, stop.lastIndexOf(' '))]);
const seenThrough = ({ gain, bend }: GlassTone, luma: number) => gain * luma + bend * luma ** 2;

export function blend(from: string, to: string, t: number): string {
  const [a, b] = [channels(from), channels(to)];
  return `rgb(${[0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t * b[3])).join(' ')})`;
}

export function glassOver(tone: GlassTone, background: string): string[] {
  const behind = channels(background).slice(0, 3);
  const luma = colorLuma(background);
  const lift = seenThrough(tone, luma) - seenThrough(tone, colorLuma(tone.over));
  const hex = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return stopsOf(tone.fill).map(([, color]) => {
    const bright = colorLuma(color) + lift;
    return `#${behind.map((c) => hex(bright + tone.chroma * (c - luma))).join('')}`;
  });
}

type Stop = [color: string, offset: number, opacity?: number];

export function glassArt(tone: GlassTone, id: string, width: number, height: number): string {
  const gradient = (name: string, stops: Stop[]) => `<linearGradient id="${id}-${name}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${height}">${stops
    .map(([color, offset, opacity = 1]) => `<stop offset="${+(offset * 100).toFixed(2)}%" style="stop-color: ${color}; stop-opacity: ${opacity}"/>`).join('')}</linearGradient>`;
  const shape = (inset: number, paint: string) =>
    `<rect x="${inset}" y="${inset}" width="${width - 2 * inset}" height="${height - 2 * inset}" rx="${height / 2 - inset}" fill="url(#${id}-${paint})"/>`;
  const { ring, specular } = tone;
  return `<defs>${gradient('fill', stopsOf(tone.fill).map(([at], i) => [`var(--glass-${i})`, at]))}`
    + gradient('ring', [[ring.top, 0], [ring.side, 0.5], [ring.top, 1]])
    + gradient('light', [[specular.color, 0], [specular.color, specular.reach, 0], [specular.color, 1 - specular.reach, 0], [specular.color, 1]])
    + `</defs>${shape(0, 'ring')}${shape(ring.width, 'fill')}${shape(ring.width, 'light')}${shape(ring.width + specular.width, 'fill')}`;
}
