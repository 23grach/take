import type { FocusLook } from '../drivers/web/focus.ts';
import type { EventLog } from '../drivers/web/events.ts';
import type { Frame } from '../take/format.ts';
import type { GlassLook } from './glass.ts';
import { phoneLayout, plainPhoneLayout, type PhoneLayout, type PhoneTheme } from './phone.ts';
import { PHONE, PLAIN_PHONE_SCALE } from '../take/phone-geometry.ts';
import { focusLayout, layout, windowProblem, type Layout, type Theme } from './stage.ts';
import { focusLook, phoneLook } from './themes.ts';

interface StageSize {
  size: [number, number];
  output: [number, number];
  scale: number;
}

type StageLayout = StageSize &
  (
    | { phone: PhoneTheme; phoneDir: string; glass: GlassLook; frame: Frame; box: PhoneLayout; focus?: undefined }
    | { phone?: undefined; box: Layout; focus?: { light: FocusLook; dark: FocusLook } }
  );

export function stageLayout(log: Pick<EventLog, 'device' | 'viewport' | 'focus' | 'frame'>, theme: Theme, themeName: string): StageLayout {
  if (log.focus) {
    const focus = focusLook(themeName);
    const size = focus.light.size;
    return { size, output: size, scale: 1, focus, box: focusLayout(log.viewport, log.focus, size) };
  }
  if (log.device === 'phone') {
    const { phone, glass, dir: phoneDir, frame } = phoneLook(themeName);
    if (frame !== log.frame) throw new Error(`this capture was recorded for the ${log.frame === 'plain' ? 'plain' : 'Safari'} phone look; record it again with the "${themeName}" theme`);
    if (frame === 'plain') {
      const size = PHONE.screen;
      return { size, output: [size[0] * PLAIN_PHONE_SCALE, size[1] * PLAIN_PHONE_SCALE], scale: PLAIN_PHONE_SCALE, phone, glass, phoneDir, frame, box: plainPhoneLayout() };
    }
    const { size, output } = theme.stage;
    return { size, output, scale: output[0] / size[0], phone, glass, phoneDir, frame, box: phoneLayout(theme, phone, log.viewport) };
  }
  const problem = windowProblem(theme, log.viewport);
  if (problem) throw new Error(problem);
  const { size, output } = theme.stage;
  return { size, output, scale: output[0] / size[0], box: layout(theme, log.viewport) };
}
