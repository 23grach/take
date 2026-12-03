import path from 'node:path';
import type { Mode } from './drivers/web/capture.ts';

export const captureDir = (takeFile: string, mode: Mode = 'studio') => path.join(path.dirname(takeFile), mode === 'studio' ? 'capture' : `capture-${mode}`);

export const probeDir = (takeFile: string) => path.join(path.dirname(takeFile), 'probe');

export const videoFile = (takeDir: string, mode: Mode = 'studio') => path.join(takeDir, 'out', `${path.basename(takeDir)}${mode === 'studio' ? '' : '-draft'}.mp4`);
