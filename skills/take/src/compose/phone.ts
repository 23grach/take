import { PHONE } from '../take/phone-geometry.ts';
import type { InkRule } from './phone-status-band.ts';
import type { Theme } from './stage.ts';

type Colors = Record<string, string>;

export interface PhoneTheme {
  art: string;
  artSize: [number, number];
  screen: [number, number, number, number];
  screenRadius: number;
  shadow: string;
  statusBar: { time: string; font: string; wifi: string; battery: string };
  ink: InkRule;
  edge: { blur: number; full: number; depth: number; steps: number };
  safari: { font: string; pillFont: string; pillPadding: number };
  glass: GlassLook;
  keyboard: { pressFrames: number; lead: number; blur: number; letterFont: string; labelFont: string; languageFont: string; calloutFont: string };
  icons: Record<string, string>;
  light: Colors;
  dark: Colors;
  finger: { size: number; lead: number; lift: number; from: number; liftTo: number; fill: string; border: string; shadow: string };
}

interface GlassTone {
  gain: number;
  bend: number;
  chroma: number;
  over: string;
  fill: string[];
  ring: { width: number; top: string; side: string };
  specular: { width: number; color: string; reach: number };
}

interface GlassLook {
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

export function glassTone({ gain, bend, chroma, over, fill, ring, specular }: GlassTone) {
  const stops = fill.map((stop) => [parseFloat(stop.slice(stop.lastIndexOf(' ') + 1)) / 100, colorLuma(stop.slice(0, stop.lastIndexOf(' ')))]);
  const seen = gain * colorLuma(over) + bend * colorLuma(over) ** 2;
  return {
    gain, bend, chroma,
    glow: stops.map(([at, g]) => [at, g - seen]),
    ring: { width: ring.width, top: alpha(ring.top), side: alpha(ring.side) },
    specular: { width: specular.width, strength: alpha(specular.color), reach: specular.reach },
  };
}

export interface PhoneLayout {
  left: number;
  top: number;
  width: number;
  height: number;
  screenLeft: number;
  screenTop: number;
  screenWidth: number;
  screenHeight: number;
  screenRadius: number;
  contentLeft: number;
  contentTop: number;
  k: number;
  pageTop: number;
}

export function phoneLayout(theme: Theme, phone: PhoneTheme, page: [number, number]): PhoneLayout {
  const [W, H] = theme.stage.size;
  const P = theme.stage.padding;
  const [artWidth, artHeight] = phone.artSize;
  const s = Math.min((W - 2 * P) / artWidth, (H - 2 * P) / artHeight);
  const [width, height] = [artWidth * s, artHeight * s];
  const [left, top] = [Math.round((W - width) / 2), Math.round((H - height) / 2)];
  const [x, y, w, h] = phone.screen;
  const k = (w * s) / page[0];
  const [screenLeft, screenTop, screenWidth, screenHeight] = [left + x * s, top + y * s, w * s, h * s];
  const contentTop = screenTop + PHONE.pageTop * k;
  return {
    left, top, width, height,
    screenLeft, screenTop, screenWidth, screenHeight, screenRadius: phone.screenRadius * s,
    contentLeft: screenLeft, contentTop, k,
    pageTop: PHONE.pageTop,
  };
}

export function plainPhoneLayout(): PhoneLayout {
  const [width, height] = PHONE.screen;
  return {
    left: 0, top: 0, width, height,
    screenLeft: 0, screenTop: 0, screenWidth: width, screenHeight: height, screenRadius: 0,
    contentLeft: 0, contentTop: 0, k: 1,
    pageTop: 0,
  };
}
