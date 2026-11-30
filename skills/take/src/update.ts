import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_NAME = 'take';
const MARKETPLACE = 'take';
const REPO = '23grach/take';
const VERSION_FILE = 'skills/take/package.json';
const VERSION_BRANCH = 'main';
const VERSION_URL = `https://raw.githubusercontent.com/${REPO}/${VERSION_BRANCH}/${VERSION_FILE}`;

export const UPDATE_CHECK_TIMEOUT_MS = 2000;
export const UPDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const UPDATE_COMMAND_TIMEOUT_MS = 60_000;

const CACHE_FILE = 'version.json';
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

const SKILLS_UPDATE = `npx skills update ${SKILL_NAME} -g -y`;
const CLAUDE_UPDATE = `claude plugin update ${SKILL_NAME}@${MARKETPLACE}`;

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
  spawn?: (command: string, args: string[]) => { status: number | null };
}

type Plan =
  | { auto: true; kind: 'skills' | 'claude'; version: string }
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

export async function publishedVersion(host: UpdateHost = {}): Promise<string | undefined> {
  try {
    const env = host.env ?? process.env;
    if (skipped(host, env)) return undefined;
    const dir = host.cacheDir ?? updateCacheDir(env, process.platform, host.home ?? os.homedir());
    const file = path.join(dir, CACHE_FILE);
    const now = host.now?.() ?? Date.now();
    const cached = readCache(file, now);
    if (cached) return cached;
    const version = await fetchPublished(host.fetch ?? fetch);
    if (!version) return undefined;
    writeCache(file, now, version);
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
    if (plan?.auto) host.log?.(await install(plan, host));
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

function writeCache(file: string, checkedAt: number, version: string): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ checkedAt, version }));
  } catch {}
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
    const env = host.env ?? process.env;
    const kind = detectInstall(host.skillRoot ?? defaultSkillRoot, env, host.home ?? os.homedir());
    if (kind === 'skills' || kind === 'claude') return { auto: true, kind, version: latest };
    if (kind === 'cursor') return { auto: false, line: `Take ${latest} is available. Please update Take in Cursor.` };
    return { auto: false, line: `Take ${latest} is available. Update it with ${SKILLS_UPDATE}, or with ${CLAUDE_UPDATE}.` };
  } catch {
    return undefined;
  }
}

async function install(plan: Extract<Plan, { auto: true }>, host: UpdateHost): Promise<string> {
  const command = plan.kind === 'skills' ? SKILLS_UPDATE : CLAUDE_UPDATE;
  try {
    const [bin, ...args] = command.split(' ');
    const result = (host.spawn ?? defaultSpawn)(bin, args);
    if (result.status === 0) return `Take was updated to ${plan.version}. Start a new thread so the agent loads the new version.`;
  } catch {}
  return `Take ${plan.version} is available. Update it with: ${command}`;
}

function defaultSpawn(command: string, args: string[]): { status: number | null } {
  return { status: spawnSync(command, args, { stdio: 'ignore', timeout: UPDATE_COMMAND_TIMEOUT_MS }).status };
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
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith(`..${path.sep}`) && rel !== '..' && !path.isAbsolute(rel));
}

function hasManifest(start: string, folder: string): boolean {
  let dir = start;
  for (;;) {
    if (manifestAt(dir, folder)) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
}

function manifestAt(dir: string, folder: string): boolean {
  return fs.existsSync(path.join(dir, folder, MANIFEST_FILE));
}

function ancestorLockHasTake(start: string): boolean {
  let dir = start;
  for (;;) {
    if (lockHasTake(path.join(dir, PROJECT_LOCK)) || lockHasTake(path.join(dir, GLOBAL_LOCK))) return true;
    const parent = path.dirname(dir);
    if (parent === dir) return false;
    dir = parent;
  }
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
