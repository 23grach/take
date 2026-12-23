import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inFolder, INSTALL_PACKAGES } from './setup-error.ts';

const SKILL_NAME = 'take';
const MARKETPLACE = 'take';
const REPO = '23grach/take';
const VERSION_FILE = 'skills/take/package.json';
const VERSION_BRANCH = 'main';
const VERSION_URL = `https://raw.githubusercontent.com/${REPO}/${VERSION_BRANCH}/${VERSION_FILE}`;

export const UPDATE_CHECK_TIMEOUT_MS = 2000;
export const UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const UPDATE_COMMAND_TIMEOUT_MS = 60_000;
const PACKAGES_TIMEOUT_MS = 5 * 60_000;

const CACHE_FILE = 'version.json';
const FAILED_FILE = 'failed-update.json';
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
  const root = resolveDir(skillRoot);
  if (isCursorPlugin(root)) return 'cursor';
  if (isClaudePlugin(root, env, home)) return 'claude';
  if (isSkillsInstall(root, env, home)) return 'skills';
  return 'unknown';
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
  try {
    return await task();
  } finally {
    if (plan?.auto) {
      const { done, line } = install(plan, host);
      if (!done) writeCache(path.join(cacheDirOf(host), FAILED_FILE), { failedAt: host.now?.() ?? Date.now(), version: plan.version, line });
      host.log?.(line);
    }
  }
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
  const response = await fetchImpl(VERSION_URL, { signal: AbortSignal.timeout(UPDATE_CHECK_TIMEOUT_MS) });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { version?: unknown };
  if (typeof body.version !== 'string' || !parseSemver(body.version)) return undefined;
  return body.version;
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
  const plugin = ancestors(root).find((dir) => manifestAt(dir, CLAUDE_MANIFEST))!;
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

function isCursorPlugin(root: string): boolean {
  return hasSegments(root, [CURSOR_DIR, PLUGINS_DIR]) && hasManifest(root, CURSOR_MANIFEST);
}

function isClaudePlugin(root: string, env: NodeJS.ProcessEnv, home: string): boolean {
  if (!hasManifest(root, CLAUDE_MANIFEST)) return false;
  if (hasSegments(root, [CLAUDE_DIR, PLUGINS_DIR])) return true;
  const custom = env.CLAUDE_CODE_PLUGIN_CACHE_DIR;
  if (custom && isInside(root, custom)) return true;
  return isInside(root, path.join(home, CLAUDE_DIR, PLUGINS_DIR));
}

function isSkillsInstall(root: string, env: NodeJS.ProcessEnv, home: string): boolean {
  if (!isTakeDir(root)) return false;
  const skillsDir = path.dirname(root);
  if (path.basename(skillsDir) !== SKILLS_DIR) return false;
  const holder = path.dirname(skillsDir);
  if (manifestAt(holder, CLAUDE_MANIFEST) || manifestAt(holder, CURSOR_MANIFEST)) return false;
  if (path.basename(holder).startsWith('.')) return true;
  if (underHidden(holder)) return true;
  if (ancestorLockHasTake(root)) return true;
  return isInside(root, home) && globalLockHasTake(env, home);
}

function isTakeDir(dir: string): boolean {
  if (path.basename(dir) === SKILL_NAME) return true;
  try {
    const name = (JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: string }).name;
    return name === SKILL_NAME;
  } catch {
    return false;
  }
}

function underHidden(dir: string): boolean {
  const parent = path.dirname(dir);
  if (path.basename(parent).startsWith('.')) return true;
  const grand = path.dirname(parent);
  return grand !== parent && path.basename(grand).startsWith('.');
}

function hasSegments(dir: string, segments: string[]): boolean {
  const parts = dir.split(path.sep);
  for (let i = 0; i <= parts.length - segments.length; i++) if (segments.every((segment, offset) => parts[i + offset] === segment)) return true;
  return false;
}

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(resolveDir(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function ancestors(start: string): string[] {
  const parent = path.dirname(start);
  return parent === start ? [start] : [start, ...ancestors(parent)];
}

function hasManifest(start: string, folder: string): boolean {
  return ancestors(start).some((dir) => manifestAt(dir, folder));
}

function manifestAt(dir: string, folder: string): boolean {
  return fs.existsSync(path.join(dir, folder, MANIFEST_FILE));
}

function ancestorLockHasTake(start: string): boolean {
  return ancestors(start).some((dir) => lockHasTake(path.join(dir, PROJECT_LOCK)) || lockHasTake(path.join(dir, GLOBAL_LOCK)));
}

function globalLockHasTake(env: NodeJS.ProcessEnv, home: string): boolean {
  const files = [path.join(home, AGENTS_DIR, GLOBAL_LOCK)];
  if (env.XDG_STATE_HOME) files.unshift(path.join(env.XDG_STATE_HOME, SKILLS_DIR, GLOBAL_LOCK));
  return files.some(lockHasTake);
}

function lockHasTake(file: string): boolean {
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8')) as { skills?: Record<string, unknown> };
    return json.skills !== undefined && Object.hasOwn(json.skills, SKILL_NAME);
  } catch {
    return false;
  }
}
