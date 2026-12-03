import type { FocusLook } from '../drivers/web/focus.ts';
import type { EventLog } from '../drivers/web/events.ts';
import { onPhone } from '../take/format.ts';
import { phoneLayout, plainPhoneLayout, type PhoneLayout, type PhoneTheme } from './phone.ts';
import { PHONE, PLAIN_PHONE_SCALE } from '../take/phone-geometry.ts';
import { focusLayout, layout, type Layout, type Theme } from './stage.ts';
import { focusLook, phoneLook } from './themes.ts';

interface StageSize {
  size: [number, number];
  output: [number, number];
  scale: number;
}

type StageLayout = StageSize &
  (
    | { phone: PhoneTheme; phoneDir: string; safari: boolean; box: PhoneLayout; focus?: undefined }
    | { phone?: undefined; box: Layout; focus?: { light: FocusLook; dark: FocusLook } }
  );

export function stageLayout(log: Pick<EventLog, 'device' | 'viewport' | 'focus'>, theme: Theme, themeName: string): StageLayout {
  if (log.focus) {
    const focus = focusLook(themeName);
    const size = focus.light.size;
    return { size, output: size, scale: 1, focus, box: focusLayout(log.viewport, log.focus, size) };
  }
  if (onPhone(log.device)) {
    const { phone, dir: phoneDir, safari } = phoneLook(themeName);
    if (safari !== (log.device === 'phone')) throw new Error(`this capture was recorded for ${safari ? 'the plain phone look' : "the phone look with Safari's bars"}; record it again with the "${themeName}" theme`);
    if (!safari) {
      const size = PHONE.screen;
      return { size, output: [size[0] * PLAIN_PHONE_SCALE, size[1] * PLAIN_PHONE_SCALE], scale: PLAIN_PHONE_SCALE, phone, phoneDir, safari, box: plainPhoneLayout() };
    }
    const { size, output } = theme.stage;
    return { size, output, scale: output[0] / size[0], phone, phoneDir, safari, box: phoneLayout(theme, phone, log.viewport) };
  }
  const { size, output } = theme.stage;
  return { size, output, scale: output[0] / size[0], box: layout(theme, log.viewport) };
}
