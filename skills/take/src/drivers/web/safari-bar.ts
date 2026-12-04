import { PHONE } from '../../take/phone-geometry.ts';
import { easeOut, frames } from './pacing.ts';

export interface SafariBar {
  fold: number;
  folded: boolean;
  scrollY: number;
  driven: boolean;
  ended: boolean;
  slide: { from: number; to: number; at: number; n: number } | null;
}

interface SafariFrame {
  frame: number;
  scrollY: number;
  scrollHeight: number;
  touching: boolean;
  swiping: boolean;
}

export const SAFARI_BAR_OPEN: SafariBar = { fold: 0, folded: false, scrollY: 0, driven: false, ended: false, slide: null };

export function nextSafariBar(bar: SafariBar, now: SafariFrame): SafariBar {
  const { follow, unfold, commit, settle, spring } = PHONE.fold;
  const dy = now.scrollY - bar.scrollY;
  const driven = now.touching || now.swiping || (bar.driven && dy !== 0);
  const atEnd = now.scrollY > 0 && now.scrollY + safariInnerHeight(bar.fold) >= now.scrollHeight - 2;
  const ended = atEnd || (bar.ended && dy >= 0);
  let { fold, folded, slide } = bar;
  const settleTo = (to: boolean, ms = settle) => {
    folded = to;
    slide = { from: fold, to: +to, at: now.frame, n: frames(ms) };
  };
  const against = (s: NonNullable<SafariBar['slide']>) => Math.sign(dy) !== Math.sign(s.to - s.from);
  if (ended) {
    if (folded || (fold > 0 && !slide)) settleTo(false);
  } else if (driven && dy && (!slide || against(slide))) {
    slide = null;
    fold = Math.min(1, Math.max(0, fold + dy / (folded ? unfold : follow)));
    if (!folded && fold >= commit) settleTo(true);
    else if (folded && fold <= 1 - commit) settleTo(false);
  } else if (!driven && !slide && fold !== +folded) settleTo(folded, spring);
  if (slide) {
    const t = (now.frame - slide.at + 1) / slide.n;
    fold = t >= 1 ? slide.to : slide.from + (slide.to - slide.from) * easeOut(t);
    if (t >= 1) slide = null;
  }
  return { fold, folded, scrollY: now.scrollY, driven, ended, slide };
}

export const safariInnerHeight = (fold: number) => Math.round(PHONE.innerHeight.open + (PHONE.innerHeight.folded - PHONE.innerHeight.open) * fold);
