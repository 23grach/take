import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRunning } from './is-running.ts';
import { inFolder, INSTALL_PACKAGES } from './setup-error.ts';

const SKILL_NAME = 'take';
const MARKETPLACE = 'take';
const REPO = '23grach/take';
const LATEST_RELEASE = `https://api.github.com/repos/${REPO}/releases/latest`;

export const UPDATE_CHECK_TIMEOUT_MS = 2000;
export const UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const UPDATE_COMMAND_TIMEOUT_MS = 60_000;
const PACKAGES_TIMEOUT_MS = 5 * 60_000;

const CACHE_FILE = 'version.json';
const FAILED_FILE = 'failed-update.json';
const RUNNING_DIR = 'running';
const SKILLS_DIR = 'skills';
const PLUGINS_DIR = 'plugins';
const AGENTS_DIR = '.agents';
const CLAUDE_DIR = '.claude';
const CURSOR_DIR = '.cursor';
const CLAUDE_MANIFEST = '.claude-plugin';
const CURSOR_MANIFEST = '.cursor-plugin';
const MANIFEST_FILE = 'plugin.json';
const PROJECT_LOCK = 'skills-lock.json';
const GLOBAL_LOCK = '.skill-lock.json';

const SKILLS_UPDATE = `npx skills update ${SKILL_NAME}`;
const SKILLS_ADD = `npx skills add ${REPO}`;
const CLAUDE_UPDATE = `claude plugin update ${SKILL_NAME}@${MARKETPLACE}`;
const CLAUDE_SETUP = 'install Claude Code for the terminal (https://code.claude.com/docs/en/setup)';
const CLAUDE_REFRESH = `claude plugin marketplace update ${MARKETPLACE}`;

const defaultSkillRoot = fileURLToPath(new URL('..', import.meta.url));

type InstallKind = 'skills' | 'claude' | 'cursor' | 'unknown';

interface VersionResponse {
  ok: boolean;
  json(): Promise<unknown>;
}

interface UpdateHost {
  noUpdate?: boolean;
  log?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  now?: () => number;
  fetch?: (url: string, init?: { signal?: AbortSignal }) => Promise<VersionResponse>;
  cacheDir?: string;
  skillRoot?: string;
  home?: string;
  localVersion?: string;
  spawn?: Spawn;
}

interface Ran {
  status: number | null;
  missing?: boolean;
  why?: string;
}

type Spawn = (command: string, args: string[], cwd?: string) => Ran;

interface Updater {
  commands: string[];
  folder?: string;
  again: string;
  setUp?: string;
  updated(version: string): string | undefined;
}

type Plan =
  | { auto: true; updater: Updater; version: string }
  | { auto: false; line: string };

interface Semver {
  parts: [number, number, number];
  pre: boolean;
}

export function packageVersion(): string {
  return (JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
}

export function compareSemver(left: string, right: string): number | undefined {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return undefined;
  for (let i = 0; i < a.parts.length; i++) if (a.parts[i] !== b.parts[i]) return a.parts[i] < b.parts[i] ? -1 : 1;
  if (a.pre !== b.pre) return a.pre ? -1 : 1;
  return 0;
}

export function versionDetail(local: string, latest: string | undefined): string {
  if (latest !== undefined && compareSemver(local, latest) === -1) return `${local} (${latest} available)`;
  return local;
}

export function updateCacheDir(env: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): string {
  if (env.XDG_CACHE_HOME) return path.join(env.XDG_CACHE_HOME, SKILL_NAME);
  if (platform === 'darwin') return path.join(home, 'Library', 'Caches', SKILL_NAME);
  return path.join(home, '.cache', SKILL_NAME);
}

export function detectInstall(skillRoot: string, env: NodeJS.ProcessEnv = process.env, home = os.homedir()): InstallKind {
  const above = ancestors(resolveDir(skillRoot));
  const inPluginsOf = (agent: string) => above.some((dir) => path.basename(dir) === PLUGINS_DIR && path.basename(path.dirname(dir)) === agent);
  const isIn = (dir: string | undefined) => dir !== undefined && above.includes(resolveDir(dir));
  const isPlugin = (manifest: string) => above.some((dir) => hasManifest(dir, manifest));
  if (inPluginsOf(CURSOR_DIR) && isPlugin(CURSOR_MANIFEST)) return 'cursor';
  const ofClaude = inPluginsOf(CLAUDE_DIR) || isIn(env.CLAUDE_CODE_PLUGIN_CACHE_DIR) || isIn(path.join(home, CLAUDE_DIR, PLUGINS_DIR));
  if (ofClaude && isPlugin(CLAUDE_MANIFEST)) return 'claude';
  const [, skills, holder] = above;
  if (path.basename(skills) !== SKILLS_DIR || [CLAUDE_MANIFEST, CURSOR_MANIFEST].some((manifest) => hasManifest(holder, manifest))) return 'unknown';
  const locks = above.flatMap((dir) => [path.join(dir, PROJECT_LOCK), path.join(dir, GLOBAL_LOCK)]);
  if (isIn(home)) locks.push(path.join(home, AGENTS_DIR, GLOBAL_LOCK), ...(env.XDG_STATE_HOME ? [path.join(env.XDG_STATE_HOME, SKILLS_DIR, GLOBAL_LOCK)] : []));
  return above.slice(2, 5).some((dir) => path.basename(dir).startsWith('.')) || locks.some(lockHasTake) ? 'skills' : 'unknown';
}

const cacheDirOf = (host: UpdateHost) => host.cacheDir ?? updateCacheDir(host.env ?? process.env, process.platform, host.home ?? os.homedir());

export async function publishedVersion(host: UpdateHost = {}): Promise<string | undefined> {
  try {
    const env = host.env ?? process.env;
    if (skipped(host, env)) return undefined;
    const file = path.join(cacheDirOf(host), CACHE_FILE);
    const now = host.now?.() ?? Date.now();
    const cached = readCache(file, now);
    if (cached) return cached;
    const version = await fetchPublished(host.fetch ?? fetch);
    if (!version) return undefined;
    writeCache(file, { checkedAt: now, version });
    return version;
  } catch {
    return undefined;
  }
}

export async function withUpdate<T>(host: UpdateHost, task: () => Promise<T>): Promise<T> {
  const plan = await planUpdate(host);
  if (plan && !plan.auto) host.log?.(plan.line);
  const running = path.join(cacheDirOf(host), RUNNING_DIR);
  writeCache(path.join(running, String(process.pid)), {});
  try {
    return await task();
  } finally {
    fs.rmSync(path.join(running, String(process.pid)), { force: true });
    if (plan?.auto && !anotherRuns(running)) {
      const { done, line } = install(plan, host);
      if (!done) writeCache(path.join(cacheDirOf(host), FAILED_FILE), { failedAt: host.now?.() ?? Date.now(), version: plan.version, line });
      host.log?.(line);
    }
  }
}

function anotherRuns(running: string): boolean {
  if (!fs.existsSync(running)) return false;
  const gone = fs.readdirSync(running).filter((pid) => !isRunning(Number(pid)));
  for (const pid of gone) fs.rmSync(path.join(running, pid), { force: true });
  return fs.readdirSync(running).length > 0;
}

function parseSemver(version: string): Semver | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version.trim());
  if (!match) return undefined;
  return { parts: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] !== undefined };
}

function skipped(host: UpdateHost, env: NodeJS.ProcessEnv): boolean {
  return host.noUpdate === true || env.TAKE_NO_UPDATE === '1' || !!env.CI || !!env.NODE_TEST_CONTEXT || env.npm_lifecycle_event === 'test';
}

function readCache(file: string, now: number): string | undefined {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { checkedAt?: unknown; version?: unknown };
    if (typeof data.checkedAt !== 'number' || typeof data.version !== 'string') return undefined;
    if (now - data.checkedAt >= UPDATE_CACHE_TTL_MS) return undefined;
    if (!parseSemver(data.version)) return undefined;
    return data.version;
  } catch {
    return undefined;
  }
}

function writeCache(file: string, data: object): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  } catch {}
}

function failedToday(host: UpdateHost, version: string): string | undefined {
  try {
    const failed = JSON.parse(fs.readFileSync(path.join(cacheDirOf(host), FAILED_FILE), 'utf8')) as { failedAt: number; version: string; line: string };
    return failed.version === version && (host.now?.() ?? Date.now()) - failed.failedAt < UPDATE_CACHE_TTL_MS ? failed.line : undefined;
  } catch {
    return undefined;
  }
}

async function fetchPublished(fetchImpl: NonNullable<UpdateHost['fetch']>): Promise<string | undefined> {
  const response = await fetchImpl(LATEST_RELEASE, { signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS) });
  if (!response.ok) return undefined;
  const { tag_name: tag } = (await response.json()) as { tag_name?: unknown };
  return typeof tag === 'string' && parseSemver(tag) ? tag.replace(/^v/, '') : undefined;
}

async function planUpdate(host: UpdateHost): Promise<Plan | undefined> {
  try {
    const latest = await publishedVersion(host);
    if (!latest) return undefined;
    const local = host.localVersion ?? packageVersion();
    if (compareSemver(local, latest) !== -1) return undefined;
    const line = failedToday(host, latest);
    if (line) return { auto: false, line };
    const home = host.home ?? os.homedir();
    const root = resolveDir(host.skillRoot ?? defaultSkillRoot);
    const kind = detectInstall(root, host.env ?? process.env, home);
    if (kind === 'skills') return { auto: true, updater: skillsUpdater(root, home), version: latest };
    if (kind === 'claude') return { auto: true, updater: claudeUpdater(root), version: latest };
    if (kind === 'cursor') return { auto: false, line: `Take ${latest} is available. Please update Take in Cursor.` };
    return { auto: false, line: `Take ${latest} is available. This copy was put here by hand: get skills/take from https://github.com/${REPO} again (git pull in a clone), then run: ${inFolder(root, INSTALL_PACKAGES)}` };
  } catch {
    return undefined;
  }
}

function skillsUpdater(root: string, home: string): Updater {
  const project = projectOf(root, home);
  const again = project ? inFolder(project, SKILLS_ADD) : `${SKILLS_ADD} -g`;
  return { commands: [`${SKILLS_UPDATE} ${project ? '-p' : '-g'} -y`], folder: project, again, updated: (version) => (isAtLeast(root, version) ? root : undefined) };
}

function claudeUpdater(root: string): Updater {
  const plugin = ancestors(root).find((dir) => hasManifest(dir, CLAUDE_MANIFEST))!;
  const versions = path.dirname(plugin);
  const updated = (version: string) =>
    fs
      .readdirSync(versions)
      .map((name) => path.join(versions, name, path.relative(plugin, root)))
      .find((dir) => isAtLeast(dir, version));
  return { commands: [CLAUDE_REFRESH, CLAUDE_UPDATE], again: `${CLAUDE_REFRESH} && ${CLAUDE_UPDATE}`, setUp: CLAUDE_SETUP, updated };
}

function projectOf(root: string, home: string): string | undefined {
  const above = ancestors(root);
  const locked = above.find((dir) => lockHasTake(path.join(dir, PROJECT_LOCK)));
  if (locked) return locked;
  const hidden = above.find((dir) => path.basename(dir).startsWith('.'));
  const holder = hidden && path.dirname(hidden);
  return holder === resolveDir(home) ? undefined : holder;
}

function isAtLeast(dir: string, version: string): boolean {
  try {
    const installed = (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string }).version;
    return (compareSemver(installed, version) ?? -1) >= 0;
  } catch {
    return false;
  }
}

function install({ updater, version }: Extract<Plan, { auto: true }>, host: UpdateHost): { done: boolean; line: string } {
  const run = host.spawn ?? defaultSpawn;
  const { commands, folder, again, setUp } = updater;
  const runLine = (line: string, cwd?: string) => {
    const [bin, ...args] = line.split(' ');
    return run(bin, args, cwd);
  };
  const failed = (line: string) => ({ done: false, line });
  const because = ({ why }: Ran) => (why ? ` (${why})` : '');
  const ready = updater.updated(version);
  if (ready && fs.existsSync(path.join(ready, 'node_modules'))) return { done: true, line: `Take ${version} is installed. Start a new thread so the agent loads it.` };
  host.log?.(`Updating Take to ${version}…`);
  for (const command of commands) {
    const ran = runLine(command, folder);
    if (ran.missing && setUp) return failed(`Take ${version} is available, but this computer doesn't have the command that updates it. To update, ${setUp}, then run: ${again}`);
    const all = commands.join(' && ');
    if (ran.status !== 0) return failed(`Take ${version} is available, but updating failed${because(ran)}. Update it with: ${folder ? inFolder(folder, all) : all}`);
  }
  const updated = updater.updated(version);
  if (!updated) return failed(`Take ${version} is available, but "${commands.at(-1)}" left this copy as it was. Run this instead: ${again}`);
  const packages = runLine(INSTALL_PACKAGES, updated);
  if (packages.status !== 0) return failed(`Take was updated to ${version}, but its packages didn't install${because(packages)}. Run this once: ${inFolder(updated, INSTALL_PACKAGES)}`);
  return { done: true, line: `Take was updated to ${version}. Start a new thread so the agent loads the new version.` };
}

function defaultSpawn(command: string, args: string[], cwd?: string): Ran {
  const timeout = command === 'npm' ? PACKAGES_TIMEOUT_MS : UPDATE_COMMAND_TIMEOUT_MS;
  const { status, error, stdout, stderr } = spawnSync(command, args, { cwd, stdio: 'pipe', encoding: 'utf8', timeout });
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const why = code === 'ETIMEDOUT' ? `it took longer than ${timeout / 1000} s` : error?.message ?? `${stdout}\n${stderr}`.trim().split('\n').at(-1)?.slice(0, 200);
  return { status, missing: code === 'ENOENT', why };
}

function resolveDir(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

function ancestors(start: string): string[] {
  const parent = path.dirname(start);
  return parent === start ? [start] : [start, ...ancestors(parent)];
}

function hasManifest(dir: string, folder: string): boolean {
  return fs.existsSync(path.join(dir, folder, MANIFEST_FILE));
}

function lockHasTake(file: string): boolean {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { skills?: Record<string, unknown> };
    return json.skills !== undefined && Object.hasOwn(json.skills, SKILL_NAME);
  } catch {
    return false;
  }
}
