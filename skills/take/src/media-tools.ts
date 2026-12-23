import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { INSTALL_PACKAGES, inTakeFolder, SetupError } from './setup-error.ts';

export type MediaTool = 'ffmpeg' | 'ffprobe';

interface Copy {
  version: string;
  fault?: string;
}

const PROBES: Record<MediaTool, string[]> = { ffmpeg: ['-fps_mode', 'auto', '-encoders'], ffprobe: ['-version'] };
export const OLDEST_FFMPEG = '5.1';

const require = createRequire(import.meta.url);
const found = new Map<MediaTool, string>();

export function bundledPath(tool: MediaTool): string | undefined {
  try {
    return tool === 'ffmpeg' ? path.join(path.dirname(require.resolve('ffmpeg-static/package.json')), 'ffmpeg') : (require('@ffprobe-installer/ffprobe') as { path: string }).path;
  } catch {
    return undefined;
  }
}

function inspect(tool: MediaTool, file: string): Copy | undefined {
  const r = spawnSync(file, PROBES[tool], { encoding: 'utf8' });
  if ((r.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return undefined;
  const version = new RegExp(`${tool} version (\\S+)`).exec(`${r.stdout}${r.stderr}`)?.[1] ?? '';
  if (/Unrecognized option 'fps_mode'/.test(r.stderr ?? '')) return { version, fault: `is older than the ${OLDEST_FFMPEG} Take needs` };
  if (r.status !== 0) return { version, fault: "doesn't start" };
  if (tool === 'ffmpeg' && !/\blibx264\b/.test(r.stdout)) return { version, fault: "can't make H.264 video" };
  return { version };
}

function find(tool: MediaTool): { file: string; label: string } {
  const theirs = inspect(tool, tool);
  if (theirs && !theirs.fault) return { file: tool, label: theirs.version };
  const own = bundledPath(tool);
  const ours = own ? inspect(tool, own) : undefined;
  const theirFault = theirs && ['the', tool, theirs.version, 'on this computer', theirs.fault].filter(Boolean).join(' ');
  if (own && ours && !ours.fault) return { file: own, label: `${ours.version} (Take's own copy${theirFault ? `; ${theirFault}` : ''})` };
  const faults = [theirFault, ours && `Take's own ${tool} ${ours.fault}`].filter(Boolean).join(', and ');
  throw new SetupError(faults || `${tool} isn't installed`, `run: ${inTakeFolder(own ? 'node src/install-ffmpeg.ts' : INSTALL_PACKAGES)}`);
}

export function mediaTool(tool: MediaTool): string {
  const file = found.get(tool) ?? find(tool).file;
  found.set(tool, file);
  return file;
}

export const toolLabel = (tool: MediaTool) => find(tool).label;

export function toolProblem(tool: MediaTool): string | undefined {
  try {
    find(tool);
    return undefined;
  } catch (e) {
    return (e as Error).message;
  }
}
