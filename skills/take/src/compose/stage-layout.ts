import type { FocusLook } from '../drivers/web/focus.ts';
import type { EventLog } from '../drivers/web/events.ts';
import { phoneLayout, type PhoneLayout, type PhoneTheme } from './phone.ts';
import { focusLayout, layout, type Layout, type Theme } from './stage.ts';
import { focusLook, phoneLook } from './themes.ts';

interface StageSize {
  size: [number, number];
  output: [number, number];
  scale: number;
}

type StageLayout = StageSize &
  (
    | { phone: PhoneTheme; box: PhoneLayout; focus?: undefined }
    | { phone?: undefined; box: Layout; focus?: { light: FocusLook; dark: FocusLook } }
  );

export function stageLayout(log: Pick<EventLog, 'device' | 'viewport' | 'focus'>, theme: Theme, themeName: string): StageLayout {
  if (log.focus) {
    const focus = focusLook(themeName);
    const size = focus.light.size;
    return { size, output: size, scale: 1, focus, box: focusLayout(log.viewport, log.focus, size) };
  }
  const { size, output } = theme.stage;
  const scale = output[0] / size[0];
  if (log.device === 'phone') {
    const phone = phoneLook(theme, themeName);
    return { size, output, scale, phone, box: phoneLayout(theme, phone, log.viewport) };
  }
  return { size, output, scale, box: layout(theme, log.viewport) };
}
