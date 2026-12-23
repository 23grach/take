import { PHONE } from '../take/phone-geometry.ts';
import type { InkRule } from './phone-status-band.ts';
import type { Theme } from './stage.ts';
import { scaleOf, type Stage } from './video-size.ts';

type Colors = Record<string, string>;

interface PhoneCaret {
  width: number;
  blink: [number, number][];
}

export interface PhoneTheme {
  art: string;
  artSize: [number, number];
  screen: [number, number, number, number];
  screenRadius: number;
  shadow: string;
  statusBar: { time: string; font: string; cellular: string; wifi: string; battery: string };
  ink: InkRule;
  edge: { blur: number; full: number; depth: number; steps: number };
  safari: { font: string; foldedSize: number };
  keyboard: { pressFrames: number; lead: number; blur: number; letterFont: string; capitalFont: string; labelFont: string; languageFont: string; calloutFont: string; wordFont: string; padFont: string; padLettersFont: string; accessoryFont: string };
  caret: PhoneCaret;
  icons: Record<string, string>;
  light: Colors;
  dark: Colors;
  finger: { size: number; lead: number; lift: number; from: number; liftTo: number; fill: string; border: string; shadow: string };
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

const WIDEST_STEP = 8;

function onGrid(stage: Stage, at: number): number {
  const scale = scaleOf(stage);
  const whole = (n: number) => Math.abs(n * scale - Math.round(n * scale)) < 1e-4;
  const step = Array.from({ length: WIDEST_STEP }, (_, i) => i + 1).find(whole) ?? 1 / scale;
  return Math.round(at / step) * step;
}

export function phoneLayout(theme: Theme, phone: PhoneTheme, page: [number, number]): PhoneLayout {
  const [W, H] = theme.stage.size;
  const P = theme.stage.padding;
  const [artWidth, artHeight] = phone.artSize;
  const s = Math.min((W - 2 * P) / artWidth, (H - 2 * P) / artHeight);
  const [width, height] = [artWidth * s, artHeight * s];
  const [x, y, w, h] = phone.screen;
  const k = (w * s) / page[0];
  const [screenWidth, screenHeight] = [w * s, h * s];
  const [screenLeft, screenTop] = [onGrid(theme.stage, (W - width) / 2 + x * s), onGrid(theme.stage, (H - height) / 2 + y * s)];
  const [left, top] = [screenLeft - x * s, screenTop - y * s];
  const contentTop = screenTop + PHONE.pageTop * k;
  return {
    left, top, width, height,
    screenLeft, screenTop, screenWidth, screenHeight, screenRadius: phone.screenRadius * s,
    contentLeft: screenLeft, contentTop, k,
    pageTop: PHONE.pageTop,
  };
}

export function plainPhoneLayout(stage: Stage): PhoneLayout {
  const [width, height] = PHONE.screen;
  const [left, top] = [onGrid(stage, (stage.size[0] - width) / 2), onGrid(stage, (stage.size[1] - height) / 2)];
  return {
    left, top, width, height,
    screenLeft: left, screenTop: top, screenWidth: width, screenHeight: height, screenRadius: 0,
    contentLeft: left, contentTop: top, k: 1,
    pageTop: 0,
  };
}
