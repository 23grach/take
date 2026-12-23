import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChecks, doctorResults, formatDoctorReport, type Probe } from '../src/doctor.ts';
import { SetupError } from '../src/setup-error.ts';
import { packageVersion } from '../src/update.ts';

const healthy: Probe = {
  nodeVersion: '26.8.2',
  tool: () => '9.0.1',
  browser: async () => 'Chromium 156.0.8078.4 (Playwright)',
};

test('the report leads with the installed Take version', async () => {
  const results = await doctorResults({}, healthy);
  assert.equal(results[0]?.name, 'Take');
  assert.equal(results[0]?.ok, true);
  assert.equal(results[0]?.detail, packageVersion());
  assert.match(formatDoctorReport(results), /All good/);
});

test('all checks pass on a healthy machine', async () => {
  const results = await runChecks(healthy);
  assert.deepEqual(
    results.map((r) => [r.name, r.ok]),
    [['Node', true], ['Browser', true], ['ffmpeg', true], ['ffprobe', true]],
  );
  assert.match(formatDoctorReport(results), /All good/);
});

test('everything missing is listed at once, each with its fix', async () => {
  const results = await runChecks({
    nodeVersion: '20.11.0',
    tool(tool) {
      throw new SetupError(`${tool} isn't installed`, `get ${tool}`);
    },
    async browser() {
      throw new SetupError('there is no browser', 'get a browser');
    },
  });
  assert.equal(
    formatDoctorReport(results),
    `✗ Node     v20.11.0 is too old (need 24 or newer)
           to fix it, install the current LTS from https://nodejs.org
✗ Browser  there is no browser
           to fix it, get a browser
✗ ffmpeg   ffmpeg isn't installed
           to fix it, get ffmpeg
✗ ffprobe  ffprobe isn't installed
           to fix it, get ffprobe

4 problems to fix.
`,
  );
});

test('a fault in Take itself is not passed off as something to install', async () => {
  await assert.rejects(runChecks({ ...healthy, browser: async () => { throw new TypeError('a bug'); } }), /a bug/);
});
