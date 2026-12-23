import { browserLabel } from './browser-binary.ts';
import { toolLabel, type MediaTool } from './media-tools.ts';
import { SetupError } from './setup-error.ts';
import { packageVersion, publishedVersion, versionDetail } from './update.ts';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export interface Probe {
  nodeVersion: string;
  tool(tool: MediaTool): string;
  browser(): Promise<string>;
}

const MIN_NODE_MAJOR = 24;

const realProbe: Probe = { nodeVersion: process.versions.node, tool: toolLabel, browser: browserLabel };

function nodeCheck(version: string): CheckResult {
  if (Number(version.split('.')[0]) >= MIN_NODE_MAJOR) return { name: 'Node', ok: true, detail: `v${version}` };
  return { name: 'Node', ok: false, detail: `v${version} is too old (need ${MIN_NODE_MAJOR} or newer)`, fix: 'install the current LTS from https://nodejs.org' };
}

async function setupCheck(name: string, label: () => string | Promise<string>): Promise<CheckResult> {
  try {
    return { name, ok: true, detail: await label() };
  } catch (e) {
    if (!(e instanceof SetupError)) throw e;
    return { name, ok: false, detail: e.problem, fix: e.fix };
  }
}

export async function runChecks(probe: Probe = realProbe): Promise<CheckResult[]> {
  return [
    nodeCheck(probe.nodeVersion),
    await setupCheck('Browser', probe.browser),
    await setupCheck('ffmpeg', () => probe.tool('ffmpeg')),
    await setupCheck('ffprobe', () => probe.tool('ffprobe')),
  ];
}

export function formatDoctorReport(results: CheckResult[]): string {
  const width = Math.max(...results.map((r) => r.name.length));
  const lines = results.map((r) => {
    const line = `${r.ok ? '✓' : '✗'} ${r.name.padEnd(width)}  ${r.detail}`;
    return r.fix ? `${line}\n  ${' '.repeat(width)}  to fix it, ${r.fix}` : line;
  });
  const failed = results.filter((r) => !r.ok).length;
  lines.push('', failed === 0 ? 'All good. Take is ready to record.' : `${failed} problem${failed > 1 ? 's' : ''} to fix.`);
  return lines.join('\n') + '\n';
}

async function versionCheck(options: { noUpdate?: boolean }): Promise<CheckResult> {
  const local = packageVersion();
  const latest = await publishedVersion({ noUpdate: options.noUpdate });
  return { name: 'Take', ok: true, detail: versionDetail(local, latest) };
}

export async function doctorResults(options: { noUpdate?: boolean } = {}, probe?: Probe): Promise<CheckResult[]> {
  return [await versionCheck(options), ...(await runChecks(probe))];
}

export async function doctor(options: { noUpdate?: boolean } = {}): Promise<number> {
  const results = await doctorResults(options);
  process.stdout.write(formatDoctorReport(results));
  return results.every((r) => r.ok) ? 0 : 1;
}
