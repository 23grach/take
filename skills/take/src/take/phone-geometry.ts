export const PHONE = {
  screen: [402, 874] as [number, number],
  density: 3,
  statusBar: 54,
  pageTop: 62,
  innerHeight: { open: 714, folded: 754 },
  bar: {
    open: { top: 792, width: 222, height: 48, before: 50, after: 44, text: 128, drop: 0.33 },
    folded: { top: 828, height: 32, padding: 18, widest: 334 },
    typing: 473,
    button: 32,
    icons: { back: -1.33, tabs: -0.17, menu: 24.83, reload: 22 },
    squeeze: { smallest: 0.75, fade: 10, host: 12.75, slack: 0.028 },
    folding: { label: [0.35, 1, 1], icons: [0, 0.3, 0.85], buttons: [0, 1, 1], glass: [0.29, 0.9, 2.45] },
    unfolding: { label: [0, 0.65, 1], icons: [0, 0.7, 0.86], buttons: [0, 0.72, 0.88], glass: [0, 0.62, 2.65] },
  },
  fold: { follow: 93, unfold: 200, commit: 0.35, settle: 280, spring: 300 },
  edgeFade: 100,
  keyboard: { top: 472.33, accessory: 515, panel: 573, clearance: 16, slide: 250, passwordRow: 27, pad: 1 },
};
const PADS = ['phone', 'digits', 'decimal'];
export const keyboardRise = ({ keys, passwords }: { keys: string; passwords: boolean }): number => (passwords ? PHONE.keyboard.passwordRow : PADS.includes(keys) ? PHONE.keyboard.pad : 0);
export const phonePage = (): [number, number] => [PHONE.screen[0], PHONE.screen[1] - PHONE.pageTop];
const PLAIN_HEIGHTS = [667, 956];
export function plainPhonePage([width, height]: [number, number] = PHONE.screen): [number, number] {
  const [shortest, tallest] = PLAIN_HEIGHTS;
  return [PHONE.screen[0], Math.min(tallest, Math.max(shortest, Math.round((PHONE.screen[0] * height) / width)))];
}
export const keyboardAt = (screenHeight: number): { accessory: number; panel: number } => {
  const lower = screenHeight - PHONE.screen[1];
  return { accessory: PHONE.keyboard.accessory + lower, panel: PHONE.keyboard.panel + lower };
};
export const PLAIN_PHONE_SCALE = 3;
export const SAFARI_WINDOW = { width: PHONE.screen[0], ...PHONE.innerHeight };
export type WindowShape = typeof SAFARI_WINDOW;
