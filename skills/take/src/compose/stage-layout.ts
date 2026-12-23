import type { FocusLook } from '../drivers/web/focus.ts';
import type { EventLog } from '../drivers/web/events.ts';
import type { Frame } from '../take/format.ts';
import type { GlassLook } from './glass.ts';
import { phoneLayout, plainPhoneLayout, type PhoneLayout, type PhoneTheme } from './phone.ts';
import { PLAIN_PHONE_SCALE } from '../take/phone-geometry.ts';
import { scaleOf, wholeInside, type Stage } from './video-size.ts';
import { focusLayout, layout, windowProblem, type Layout, type Theme } from './stage.ts';
import { focusLook, phoneLook } from './themes.ts';
import { PlainError } from '../setup-error.ts';

interface StageSize extends Stage {
  scale: number;
}

type StageLayout = StageSize &
  (
    | { phone: PhoneTheme; phoneDir: string; glass: GlassLook; frame: Frame; box: PhoneLayout; focus?: undefined }
    | { phone?: undefined; box: Layout; focus?: { light: FocusLook; dark: FocusLook } }
  );

type Filmed = Pick<EventLog, 'device' | 'viewport' | 'focus' | 'frame' | 'resolution'>;

export function stageLayout(log: Filmed, theme: Theme, themeName: string): StageLayout {
  const problem = log.focus || log.device === 'phone' ? undefined : windowProblem(theme, log.viewport);
  if (problem) throw new PlainError(problem);
  return stageOf(log, theme, themeName);
}

export function stageOf(log: Filmed, theme: Theme, themeName: string): StageLayout {
  if (log.focus) {
    const focus = focusLook(themeName, log.resolution);
    const { size, output } = focus.light;
    return { size, output, scale: scaleOf({ size, output }), focus, box: focusLayout(log.viewport, log.focus, size) };
  }
  if (log.device === 'phone') {
    const { phone, glass, dir: phoneDir, frame } = phoneLook(themeName);
    if (frame !== log.frame) throw new PlainError(`this capture was recorded for the ${log.frame === 'plain' ? 'plain' : 'Safari'} phone look; record it again with the "${themeName}" theme`);
    if (frame === 'plain') {
      const [width, height] = log.viewport;
      const stage = wholeInside({ size: log.viewport, output: [width * PLAIN_PHONE_SCALE, height * PLAIN_PHONE_SCALE] }, log.resolution);
      return { ...stage, scale: scaleOf(stage), phone, glass, phoneDir, frame, box: plainPhoneLayout(stage, log.viewport) };
    }
    const { size, output } = theme.stage;
    return { size, output, scale: scaleOf(theme.stage), phone, glass, phoneDir, frame, box: phoneLayout(theme, phone, log.viewport) };
  }
  const { size, output } = theme.stage;
  return { size, output, scale: scaleOf(theme.stage), box: layout(theme, log.viewport) };
}
