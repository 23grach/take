import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  UPDATE_CACHE_TTL_MS,
  UPDATE_CHECK_TIMEOUT_MS,
  compareSemver,
  detectInstall,
  packageVersion,
  publishedVersion,
  updateCacheDir,
  versionDetail,
  withUpdate,
} from '../src/update.ts';

const skillDir = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.stringify({ name: 'take' });
const lock = JSON.stringify({ version: 1, skills: { take: { source: '23grach/take' } } });

function temp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function place(root: string, file: string, body = ''): string {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
  return full;
}

function newer(version = '9.0.0') {
  return async () => ({ ok: true, async json() { return { tag_name: `v${version}` }; } });
}

test('semver compares numerically, and a prerelease is behind its release', () => {
  assert.equal(compareSemver('0.3.0', '0.4.0'), -1);
  assert.equal(compareSemver('0.4.0', '0.4.0'), 0);
  assert.equal(compareSemver('v0.4.0', '0.4.0'), 0);
  assert.equal(compareSemver('0.10.0', '0.9.0'), 1);
  assert.equal(compareSemver('0.3.10', '0.3.9'), 1);
  assert.equal(compareSemver('1.0.0', '0.9.9'), 1);
  assert.equal(compareSemver('0.4.0-beta', '0.4.0'), -1);
  assert.equal(compareSemver('1.0', '1.0.0'), undefined);
  assert.equal(compareSemver('nope', '0.4.0'), undefined);
  assert.equal(versionDetail('0.4.0', '0.5.0'), '0.4.0 (0.5.0 available)');
  assert.equal(versionDetail('0.4.0', '0.4.0'), '0.4.0');
  assert.equal(versionDetail('0.5.0', '0.4.0'), '0.5.0');
  assert.equal(versionDetail('0.4.0', undefined), '0.4.0');
});

test('the version cache lives in the user cache directory', () => {
  assert.equal(updateCacheDir({ XDG_CACHE_HOME: '/xdg' }, 'linux', '/home/a'), path.join('/xdg', 'take'));
  assert.equal(updateCacheDir({}, 'darwin', '/Users/a'), path.join('/Users/a', 'Library', 'Caches', 'take'));
  assert.equal(updateCacheDir({}, 'linux', '/home/a'), path.join('/home/a', '.cache', 'take'));
  assert.equal(updateCacheDir({}, 'win32', '/Users/a'), path.join('/Users/a', '.cache', 'take'));
});

test('a fresh cache is reused and an old one is fetched again', async () => {
  const dir = temp('take-update-cache-');
  const home = temp('take-update-home-');
  try {
    let now = 1_000_000;
    let calls = 0;
    const fetch = async () => {
      calls++;
      return { ok: true, async json() { return { tag_name: 'v1.2.3' }; } };
    };
    const host = { env: {}, cacheDir: dir, home, fetch, now: () => now, localVersion: '1.2.3' };
    assert.equal(await publishedVersion(host), '1.2.3');
    assert.equal(await publishedVersion(host), '1.2.3');
    assert.equal(calls, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')) as { checkedAt: number; version: string };
    assert.deepEqual(saved, { checkedAt: now, version: '1.2.3' });
    now += UPDATE_CACHE_TTL_MS;
    assert.equal(await publishedVersion(host), '1.2.3');
    assert.equal(calls, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a failed check is not cached', async () => {
  const dir = temp('take-update-fail-');
  try {
    let calls = 0;
    const fetch = async () => {
      calls++;
      return { ok: false, async json() { return {}; } };
    };
    const host = { env: {}, cacheDir: dir, fetch, localVersion: '0.4.0' };
    assert.equal(await publishedVersion(host), undefined);
    assert.equal(await publishedVersion({ ...host, fetch: async () => { calls++; return { ok: true, async json() { return { tag_name: 'nope' }; } }; } }), undefined);
    assert.equal(calls, 2);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('install method follows the install, not the agent', () => {
  const root = temp('take-update-install-');
  const home = temp('take-update-install-home-');
  try {
    const claude = place(root, path.join('.claude', 'plugins', 'cache', 'take', '0.4.0', 'skills', 'take', 'package.json'), '{"name":"take"}');
    place(root, path.join('.claude', 'plugins', 'cache', 'take', '0.4.0', '.claude-plugin', 'plugin.json'), manifest);
    place(root, path.join('.claude', 'plugins', 'cache', 'take', '0.4.0', '.cursor-plugin', 'plugin.json'), manifest);
    const cursorPlugin = place(root, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', 'skills', 'take', 'package.json'), '{"name":"take"}');
    place(root, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', '.cursor-plugin', 'plugin.json'), manifest);
    place(root, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', '.claude-plugin', 'plugin.json'), manifest);
    const cursorSkills = place(root, path.join('.cursor', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const claudeSkills = place(root, path.join('.claude', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const agents = place(root, path.join('.agents', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const canonical = path.dirname(agents);
    const linked = path.join(root, '.cursor', 'skills-link', 'take');
    fs.mkdirSync(path.dirname(linked), { recursive: true });
    fs.symlinkSync(canonical, linked, 'dir');
    const gemini = place(root, path.join('.gemini', 'config', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const locked = place(root, path.join('proj', 'custom', 'skills', 'take', 'package.json'), '{"name":"take"}');
    place(root, path.join('proj', 'skills-lock.json'), lock);
    const plain = place(root, path.join('plain', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const atHome = place(home, path.join('opt', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const homeCursor = place(home, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', 'skills', 'take', 'package.json'), '{"name":"take"}');
    place(home, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', '.cursor-plugin', 'plugin.json'), manifest);
    place(home, path.join('.agents', '.skill-lock.json'), lock);
    const renamed = place(root, path.join('.agents', 'skills', 'renamed', 'package.json'), '{"name":"take"}');
    const state = temp('take-update-state-');
    const stateHome = temp('take-update-state-home-');
    place(state, path.join('skills', '.skill-lock.json'), lock);
    const stateSkill = place(stateHome, path.join('opt', 'skills', 'take', 'package.json'), '{"name":"take"}');
    const custom = temp('take-update-claude-cache-');
    const customSkill = place(custom, path.join('plugin', 'skills', 'take', 'package.json'), '{"name":"take"}');
    place(custom, path.join('plugin', '.claude-plugin', 'plugin.json'), manifest);

    const at = (dir: string, env: NodeJS.ProcessEnv = {}) => detectInstall(path.dirname(dir), env, home);
    assert.equal(at(claude), 'claude');
    assert.equal(at(cursorPlugin), 'cursor');
    assert.equal(at(cursorSkills), 'skills');
    assert.equal(at(claudeSkills), 'skills');
    assert.equal(at(agents), 'skills');
    assert.equal(detectInstall(linked, {}, home), 'skills');
    assert.equal(at(gemini), 'skills');
    assert.equal(at(locked), 'skills');
    assert.equal(at(plain), 'unknown');
    assert.equal(detectInstall(path.dirname(atHome), {}, home), 'skills');
    assert.equal(detectInstall(path.dirname(homeCursor), {}, home), 'cursor');
    assert.equal(at(renamed), 'skills');
    assert.equal(detectInstall(path.dirname(stateSkill), { XDG_STATE_HOME: state }, stateHome), 'skills');
    assert.equal(detectInstall(skillDir, {}, home), 'unknown');
    assert.equal(detectInstall(path.dirname(customSkill), { CLAUDE_CODE_PLUGIN_CACHE_DIR: custom }, home), 'claude');
    fs.rmSync(custom, { recursive: true, force: true });
    fs.rmSync(state, { recursive: true, force: true });
    fs.rmSync(stateHome, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an offline or failed check never blocks the recording', async () => {
  const dir = temp('take-update-offline-');
  const home = temp('take-update-offline-home-');
  try {
    let recorded = false;
    const hung = (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise<{ ok: boolean; json(): Promise<unknown> }>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('stall')), UPDATE_CHECK_TIMEOUT_MS + 5000);
        const fail = () => {
          clearTimeout(timer);
          reject(init?.signal?.reason ?? new Error('aborted'));
        };
        const signal = init?.signal;
        if (!signal) return;
        if (signal.aborted) fail();
        else signal.addEventListener('abort', fail, { once: true });
      });
    const started = Date.now();
    const value = await withUpdate({ env: {}, cacheDir: dir, home, fetch: hung, localVersion: '0.4.0' }, async () => {
      recorded = true;
      return 7;
    });
    assert.equal(recorded, true);
    assert.equal(value, 7);
    assert.ok(Date.now() - started < UPDATE_CHECK_TIMEOUT_MS + 1500);

    const lines: string[] = [];
    await assert.rejects(
      () => withUpdate(
        {
          env: {},
          cacheDir: dir,
          home,
          skillRoot: path.join(home, '.agents', 'skills', 'take'),
          localVersion: '0.4.0',
          fetch: async () => { throw new Error('offline'); },
          log: (line) => lines.push(line),
          spawn: () => { throw new Error('should not run'); },
        },
        async () => { throw new Error('record failed'); },
      ),
      /record failed/,
    );
    assert.deepEqual(lines, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

interface Call {
  line: string;
  cwd?: string;
}

function setVersion(folder: string, version: string) {
  place(folder, 'package.json', JSON.stringify({ name: 'take', version }));
}

async function updateTo(version: string, skillRoot: string, home: string, answer: (line: string) => number | null) {
  const cacheDir = temp('take-update-cache-');
  const calls: Call[] = [];
  const said: string[] = [];
  const spawn = (command: string, args: string[], cwd?: string) => {
    const line = `${command} ${args.join(' ')}`;
    calls.push(cwd ? { line, cwd } : { line });
    return { status: answer(line) };
  };
  try {
    await withUpdate({ env: {}, cacheDir, home, skillRoot, localVersion: '0.4.0', fetch: newer(version), log: (line) => said.push(line), spawn }, async () => {
      assert.deepEqual(calls, [], 'nothing is updated before the recording');
    });
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
  return { calls, said };
}

const UPDATED = ['Updating Take to 0.5.0…', 'Take was updated to 0.5.0. Start a new thread so the agent loads the new version.'];

test('a copy added to a project is updated in that project, one added for the user is updated globally, and both get their packages', async () => {
  const project = fs.realpathSync(temp('take-update-project-'));
  const home = fs.realpathSync(temp('take-update-home-'));
  try {
    place(project, 'skills-lock.json', lock);
    place(home, path.join('.agents', '.skill-lock.json'), lock);
    for (const [root, update] of [[project, { line: 'npx skills update take -p -y', cwd: project }], [home, { line: 'npx skills update take -g -y' }]] as const) {
      const skill = path.join(root, '.agents', 'skills', 'take');
      setVersion(skill, '0.4.0');
      const { calls, said } = await updateTo('0.5.0', skill, home, (line) => {
        if (line.startsWith('npx')) setVersion(skill, '0.5.0');
        return 0;
      });
      assert.deepEqual(calls, [update, { line: 'npm ci --omit=dev', cwd: skill }]);
      assert.deepEqual(said, UPDATED);
    }
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an update that changed nothing, failed, or left the packages out is told as it is, with the command to run', async () => {
  const project = fs.realpathSync(temp('take-update-project-'));
  const home = fs.realpathSync(temp('take-update-home-'));
  try {
    const inProject = path.join(project, '.claude', 'skills', 'take');
    const byHand = path.join(home, '.agents', 'skills', 'take');
    setVersion(inProject, '0.4.0');
    setVersion(byHand, '0.4.0');
    const result = async (skill: string, answer: (line: string) => number | null) => (await updateTo('0.5.0', skill, home, answer)).said.at(-1);
    assert.equal(await result(byHand, () => 0), 'Take 0.5.0 is available, but "npx skills update take -g -y" left this copy as it was. Run this instead: npx skills add 23grach/take -g');
    assert.equal(await result(inProject, () => 0), `Take 0.5.0 is available, but "npx skills update take -p -y" left this copy as it was. Run this instead: cd "${project}" && npx skills add 23grach/take`);
    assert.equal(await result(byHand, () => 1), 'Take 0.5.0 is available, but updating failed. Update it with: npx skills update take -g -y');
    assert.equal(await result(inProject, () => null), `Take 0.5.0 is available, but updating failed. Update it with: cd "${project}" && npx skills update take -p -y`);
    const offline = (line: string) => {
      if (line.startsWith('npm')) return 1;
      setVersion(inProject, '0.5.0');
      return 0;
    };
    assert.equal(await result(inProject, offline), `Take was updated to 0.5.0, but its packages didn't install. Run this once: cd "${inProject}" && npm ci --omit=dev`);
  } finally {
    fs.rmSync(project, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a failed update says why, and is not tried again until the next day or the next version', async () => {
  const home = fs.realpathSync(temp('take-update-home-'));
  try {
    const skillRoot = path.join(home, '.agents', 'skills', 'take');
    setVersion(skillRoot, '0.4.0');
    let tried = 0;
    const record = async (now: number, version = '0.5.0') => {
      const said: string[] = [];
      await withUpdate({ env: {}, cacheDir: path.join(home, `cache-${version}`), home, skillRoot, localVersion: '0.4.0', now: () => now, fetch: newer(version), log: (line) => said.push(line), spawn: () => ({ status: (tried++, 1), why: 'no space left on device' }) }, async () => {});
      return said.at(-1);
    };
    const line = 'Take 0.5.0 is available, but updating failed (no space left on device). Update it with: npx skills update take -g -y';
    assert.deepEqual([await record(1000), await record(2000), tried], [line, line, 1]);
    assert.deepEqual([await record(1000 + UPDATE_CACHE_TTL_MS), tried], [line, 2]);
    assert.match((await record(3000, '0.6.0'))!, /^Take 0\.6\.0 is available/);
    assert.equal(tried, 3);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('an update waits for the next run while another take is being recorded', async () => {
  const cacheDir = temp('take-update-busy-');
  const home = fs.realpathSync(temp('take-update-home-'));
  try {
    const skillRoot = path.join(home, '.agents', 'skills', 'take');
    setVersion(skillRoot, '0.4.0');
    const ran: string[] = [];
    const spawn = (command: string) => {
      ran.push(command);
      setVersion(skillRoot, '0.5.0');
      return { status: 0 };
    };
    const recordBeside = (pid: number) => {
      place(cacheDir, `running/${pid}`);
      return withUpdate({ env: {}, cacheDir, home, skillRoot, localVersion: '0.4.0', fetch: newer('0.5.0'), spawn }, async () => {});
    };
    await recordBeside(process.ppid);
    assert.deepEqual(ran, []);
    fs.rmSync(path.join(cacheDir, 'running', String(process.ppid)));
    await recordBeside(2 ** 30);
    assert.deepEqual(ran, ['npx', 'npm']);
    assert.deepEqual(fs.readdirSync(path.join(cacheDir, 'running')), []);
  } finally {
    for (const dir of [cacheDir, home]) fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a recording that fails still ends with the update', async () => {
  const home = fs.realpathSync(temp('take-update-home-'));
  try {
    const skill = path.join(home, '.agents', 'skills', 'take');
    setVersion(skill, '0.5.0');
    const said: string[] = [];
    await assert.rejects(
      () => withUpdate({ env: {}, cacheDir: path.join(home, 'cache'), home, skillRoot: skill, localVersion: '0.4.0', fetch: newer('0.5.0'), log: (line) => said.push(line), spawn: () => ({ status: 0 }) }, async () => { throw new Error('still recording'); }),
      /still recording/,
    );
    assert.deepEqual(said, UPDATED);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('a Claude plugin updates with claude, and Cursor only asks', async () => {
  const root = temp('take-update-host-');
  const home = temp('take-update-host-home-');
  const cacheDir = temp('take-update-host-cache-');
  try {
    const claude = path.dirname(place(root, path.join('.claude', 'plugins', 'cache', 'take', '0.4.0', 'skills', 'take', 'package.json'), '{"name":"take"}'));
    place(root, path.join('.claude', 'plugins', 'cache', 'take', '0.4.0', '.claude-plugin', 'plugin.json'), manifest);
    const cursor = path.dirname(place(root, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', 'skills', 'take', 'package.json'), '{"name":"take"}'));
    place(root, path.join('.cursor', 'plugins', 'cache', 'pub', 'hash', '.cursor-plugin', 'plugin.json'), manifest);
    const unknown = path.dirname(place(root, path.join('checkout', 'skills', 'take', 'package.json'), '{"name":"take"}'));
    place(root, path.join('checkout', '.claude-plugin', 'plugin.json'), manifest);
    const calls: string[] = [];
    const lines: string[] = [];
    const base = {
      env: {},
      home,
      localVersion: '0.4.0',
      fetch: newer('0.9.1'),
      log: (line: string) => lines.push(line),
      spawn: (command: string, args: string[]) => {
        calls.push(`${command} ${args.join(' ')}`);
        return { status: 0 };
      },
    };
    const versions = path.join(fs.realpathSync(root), '.claude', 'plugins', 'cache', 'take');
    const newest = path.join(versions, '0.5.0', 'skills', 'take');
    const stale = await updateTo('0.5.0', claude, home, () => 0);
    assert.equal(stale.said.at(-1), 'Take 0.5.0 is available, but "claude plugin update take@take" left this copy as it was. Run this instead: claude plugin marketplace update take && claude plugin update take@take');
    const updated = await updateTo('0.5.0', claude, home, (line) => {
      if (line.startsWith('claude')) setVersion(newest, '0.5.0');
      return 0;
    });
    assert.deepEqual(updated.calls, [{ line: 'claude plugin marketplace update take' }, { line: 'claude plugin update take@take' }, { line: 'npm ci --omit=dev', cwd: newest }]);
    assert.deepEqual(updated.said, UPDATED);
    fs.mkdirSync(path.join(newest, 'node_modules'));
    const sameThread = await updateTo('0.5.0', claude, home, () => 0);
    assert.deepEqual(sameThread, { calls: [], said: ['Take 0.5.0 is installed. Start a new thread so the agent loads it.'] }, 'the next recording in the same thread installs nothing again');

    await withUpdate({ ...base, cacheDir: path.join(cacheDir, 'cursor'), skillRoot: cursor }, async () => {
      assert.deepEqual(lines, ['Take 0.9.1 is available. Please update Take in Cursor.']);
    });
    assert.deepEqual(calls, []);
    await withUpdate({ ...base, cacheDir: path.join(cacheDir, 'unknown'), skillRoot: unknown }, async () => {});
    assert.deepEqual(lines, [
      'Take 0.9.1 is available. Please update Take in Cursor.',
      `Take 0.9.1 is available. This copy was put here by hand: get skills/take from https://github.com/23grach/take again (git pull in a clone), then run: cd "${fs.realpathSync(unknown)}" && npm ci --omit=dev`,
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
});

test('a Claude plugin on a computer without the claude command, as with only the desktop app, says how to get it', async () => {
  const root = temp('take-update-desktop-');
  const PATH = process.env.PATH;
  try {
    const plugin = path.join(root, '.claude', 'plugins', 'cache', 'take', 'take', '0.4.0');
    place(plugin, path.join('.claude-plugin', 'plugin.json'), manifest);
    const skillRoot = path.join(plugin, 'skills', 'take');
    setVersion(skillRoot, '0.4.0');
    process.env.PATH = path.join(root, 'empty');
    const said: string[] = [];
    await withUpdate({ env: {}, cacheDir: path.join(root, 'cache'), home: root, skillRoot, localVersion: '0.4.0', fetch: newer('0.5.0'), log: (line) => said.push(line) }, async () => {});
    assert.equal(said.at(-1), "Take 0.5.0 is available, but this computer doesn't have the command that updates it. To update, install Claude Code for the terminal (https://code.claude.com/docs/en/setup), then run: claude plugin marketplace update take && claude plugin update take@take");
  } finally {
    process.env.PATH = PATH;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('the check stays off for CI, tests, and the opt-out', async () => {
  const dir = temp('take-update-skip-');
  try {
    let calls = 0;
    const fetch = async () => {
      calls++;
      return { ok: true, async json() { return { tag_name: 'v9.0.0' }; } };
    };
    for (const env of [{ CI: 'true' }, { NODE_TEST_CONTEXT: 'child-v8' }, { npm_lifecycle_event: 'test' }, { TAKE_NO_UPDATE: '1' }, {}]) {
      await withUpdate({ env, cacheDir: dir, fetch, noUpdate: Object.keys(env).length === 0, localVersion: '0.1.0', skillRoot: skillDir }, async () => {});
    }
    assert.equal(calls, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the checked-in package version is what the CLI prints', () => {
  const bin = fileURLToPath(new URL('../bin/take', import.meta.url));
  const out = execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' });
  assert.equal(out.trim(), packageVersion());
});
