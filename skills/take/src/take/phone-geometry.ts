export const PHONE = {
  screen: [402, 874] as [number, number],
  statusBar: 54,
  pageTop: 62,
  innerHeight: { open: 714, folded: 754 },
  safariBar: 82,
  fold: { follow: 93, unfold: 200, commit: 0.35, settle: 280, spring: 300 },
  chinFade: 70,
  keyboard: { top: 472.33, accessory: 515, panel: 573, clearance: 16, slide: 250 },
};
export const phonePage = (safari = true): [number, number] => [PHONE.screen[0], safari ? PHONE.screen[1] - PHONE.pageTop : PHONE.screen[1]];
export const PLAIN_PHONE_SCALE = 3;
