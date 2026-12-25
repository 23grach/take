import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { NoScreen } from './browser-binary.ts';
import { doctor } from './doctor.ts';
import { checkedTake, loadTake, readyTake } from './take/load.ts';
import { readCaptureFiles } from './drivers/web/record.ts';
import type { Mode } from './drivers/web/capture.ts';
import { compose } from './compose/compose.ts';
import { loadTheme } from './compose/themes.ts';
import { videoSize } from './compose/looked.ts';
import { formatCheckReport } from './check/check.ts';
import { inspect } from './check/inspect.ts';
import { filesOf, findTake, openWork, takeAt, takeOf, videoAt } from './take-files.ts';
import { run } from './run.ts';
import { isLoginName } from './take/format.ts';
import { closest } from './take/closest.ts';
import { addressWarning, shownUrl } from './take/address.ts';
import { probe, type ProbeShot } from './probe/probe.ts';
import { stepsWork, storyboard } from './probe/storyboard.ts';
import { siteHost, forgetLogin, loginPath, readLogin, savedLogins, signIn, writeLogin } from './drivers/web/login.ts';
import { loginCommand, VISIBLE_NOTE } from './drivers/web/browser.ts';
import { loginFromChrome } from './drivers/web/chrome-login.ts';
import { PlainError } from './setup-error.ts';
import { packageVersion, withUpdate } from './update.ts';

const pkg = { version: packageVersion() };

const usage = `take ${pkg.version}

Usage: take <command> [file] [options]

Commands:
  doctor    check Node, the browser, ffmpeg and whether a newer Take is published
  login     open <url> in a browser window to sign in by hand; saves the login when you close the window,
            so takes with "login": "<name>" start signed in. --name <name> (default: the site's domain)
            --from-chrome: copy the site's login from your own Chrome instead, no window (needs remote
            debugging on at chrome://inspect/#remote-debugging; Chrome asks you to Allow)
  logout    forget a saved login: take logout <name>
  validate  check a take and explain any problems
  probe     rehearse a take without recording: a picture, an outline and the length of every step,
            and a storyboard
            --theme <name>  --headed (show the browser)
            plays twice as fast as the video; --slow plays at the video's pace
  run       record a take, check it, and save the video next to it
            --mode studio (default, exact) | live (a quick draft with half the pictures: <take>-draft.mp4)
            --theme <name>  --out <file or folder>  --headed
            --keep (leave the frames and the rehearsal, which are deleted once the video passes)
  compose   make the video again from the frames of a failed check or of take run --keep
            --theme <name>  --address <text> (address bar text)  --out <file or folder>
  check     report frame rate, length, hitches and loop seam of a video, and make a contact sheet
            --no-loop (the video isn't meant to loop; known already for a video next to its take)

A take can be named by its file, its video or its name: takes/new-project is enough.
--no-update skips looking for a newer Take (run and doctor look).
Take works in a hidden folder next to the take (.take) and empties it once the video passes.

Examples:
  take validate takes/new-project.json
  take probe takes/new-project.json
  take run takes/new-project.json
  take run takes/new-project.json --theme plain --out plain.mp4
`;

const options = {
  mode: { type: 'string' },
  out: { type: 'string' },
  theme: { type: 'string' },
  address: { type: 'string' },
  name: { type: 'string' },
  'from-chrome': { type: 'boolean', default: false },
  headed: { type: 'boolean', default: false },
  slow: { type: 'boolean', default: false },
  'no-loop': { type: 'boolean', default: false },
  'no-update': { type: 'boolean', default: false },
  keep: { type: 'boolean', default: false },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
} as const;

let parsed;
try {
  parsed = parseArgs({ allowPositionals: true, options });
} catch (e) {
  const said = (e as Error).message.split('. ')[0];
  const near = closest(/^Unknown option '--([^']*)'/.exec(said)?.[1] ?? '', Object.keys(options));
  process.stderr.write(`✗ take: ${said}${near ? ` (did you mean --${near}?)` : ''}; take --help lists what there is\n`);
  process.exit(1);
}
const { values: opts, positionals } = parsed;
const [command, file] = positionals;
const { headed, slow, out: outFlag, theme: themeFlag } = opts;

const accepts: Record<string, string[]> = {
  doctor: [],
  login: ['name', 'from-chrome'],
  logout: [],
  validate: [],
  probe: ['theme', 'headed', 'slow'],
  compose: ['theme', 'out', 'address'],
  check: ['no-loop'],
  run: ['mode', 'theme', 'out', 'headed', 'keep'],
};

function misuse(): string | undefined {
  const allowed = accepts[command];
  if (!allowed) return undefined;
  const given = Object.entries(opts).filter(([k, v]) => !['help', 'version', 'no-update'].includes(k) && v !== undefined && v !== false).map(([k]) => k);
  const extra = given.filter((k) => !allowed.includes(k));
  if (extra.length) return `it doesn't take ${extra.map((k) => `--${k}`).join(', ')}${allowed.length ? ` (only ${allowed.map((k) => `--${k}`).join(', ')})` : ''}`;
  const most = command === 'doctor' ? 0 : 1;
  if (positionals.length - 1 > most) return `too many names (${positionals.slice(1).map((p) => `"${p}"`).join(', ')}); it takes ${most ? 'one' : 'none'}`;
  return undefined;
}

const commands: Record<string, () => number | Promise<number>> = {
  doctor: () => doctor({ noUpdate: opts['no-update'] }),
  login: loginCommandLine,
  logout: logoutCommandLine,
  validate: validateCommand,
  probe: probeCommand,
  compose: composeCommand,
  check: checkCommand,
  run: runCommand,
};

if (opts.version) process.stdout.write(`${pkg.version}\n`);
else if (!command || opts.help) process.stdout.write(usage);
else if (!commands[command]) {
  const near = closest(command, Object.keys(commands));
  process.stderr.write(`✗ take: there is no "${command}" command${near ? `. Did you mean take ${near}?` : ''}\n${near ? '' : `\n${usage}`}`);
  process.exitCode = 1;
} else process.exitCode = misuse() ? fail(misuse()!) : await Promise.resolve().then(commands[command]).catch(explain);

function explain(e: unknown): number {
  if (e instanceof PlainError) return fail(e.message);
  const { message, stack } = e instanceof Error ? e : new Error(String(e));
  const where = stack?.split('\n').find((l) => l.trim().startsWith('at '))?.trim();
  return fail(`${message.split('\n')[0]}${where ? `\n  (${where})` : ''}`);
}

function fail(message: string): number {
  process.stderr.write(`✗ take ${command}: ${message}\n`);
  return 1;
}

function modeOption(): Mode | undefined {
  const { mode } = opts;
  if (mode === undefined || mode === 'studio' || mode === 'live') return mode;
  throw new PlainError(`--mode must be studio or live, got "${mode}"`);
}

function givenTake(): string {
  if (!file) throw new PlainError(`give a take, e.g. take ${command} takes/create-project.json`);
  const found = findTake(file);
  return path.isAbsolute(file) ? found : path.relative(process.cwd(), found);
}

function validateCommand(): number {
  const takeFile = givenTake();
  const take = checkedTake(takeFile);
  process.stdout.write(`✓ ${takeFile}: "${take.title}", ${take.steps.length} steps, ${take.target.device === 'phone' ? 'phone, ' : ''}page ${take.target.viewport.join('×')}, video ${videoSize(take).join('×')}\n`);
  const warning = addressWarning(take.target);
  if (warning) process.stdout.write(`⚠ ${warning}\n`);
  const name = take.target.login;
  if (name) {
    let saved;
    try {
      saved = readLogin(name);
    } catch {}
    if (saved) process.stdout.write(`  starts signed in with the saved login "${name}" (saved ${new Date(saved.savedAt).toLocaleString()})\n`);
    else process.stdout.write(`⚠ no saved login "${name}" yet. Sign in once: ${loginCommand(take.target.url, name)}\n`);
  }
  return 0;
}

async function loginCommandLine(): Promise<number> {
  const url = file;
  if (!url || !/^https?:\/\//.test(url)) return fail('give the page to sign in on, e.g. take login https://boards.app');
  const name = opts.name ?? siteHost(url);
  if (!isLoginName(name)) return fail(`--name must be letters, digits, dots, dashes and underscores, e.g. boards.app, got "${name}"`);
  if (opts['from-chrome']) {
    process.stdout.write(`Copying your ${new URL(url).hostname} login from Chrome.\n`);
    process.stdout.write(`Chrome will ask to "allow remote debugging": that's Chrome's name for this connection. Click Allow. Take only reads this site's login and disconnects.\n`);
    const login = await loginFromChrome(url);
    writeLogin(name, login);
    const sites = [...new Set(login.state.cookies.map((c) => c.domain.replace(/^\./, '')))].sort();
    process.stdout.write(`✓ Saved login "${name}" from Chrome: ${login.state.cookies.length} cookie${login.state.cookies.length === 1 ? '' : 's'} for ${sites.join(', ')} in ${loginPath(name)}, readable only by you.\n`);
    process.stdout.write(`  Takes start signed in with it when their target has "login": "${name}". Nothing else was read from Chrome.\n`);
    return 0;
  }
  process.stdout.write(`Opening ${shownUrl(url)} in a browser window. Sign in there as you normally would, then close the window.\n`);
  process.stdout.write(`The login is saved for "${name}" in ${loginPath(name)}, outside your project, readable only by you.\n`);
  const r = await signIn(url, name).catch((e) => {
    throw e instanceof NoScreen ? new PlainError(`signing in needs a window you can see, and this computer has no screen. To fix it, run "${loginCommand(url, name)}" on a computer with a screen, then copy ~/.take/logins/${name}.json from there to ${loginPath(name)} on this one`) : e;
  });
  process.stdout.write(`✓ Saved login "${name}": ${r.cookies} cookie${r.cookies === 1 ? '' : 's'}${r.sites.length ? ` for ${r.sites.join(', ')}` : ''}.\n`);
  process.stdout.write(`  Takes start signed in with it when their target has "login": "${name}".\n`);
  return 0;
}

function logoutCommandLine(): number {
  const saved = savedLogins();
  const list = saved.length ? `saved logins: ${saved.join(', ')}` : 'there are no saved logins';
  if (!file) return fail(`name the login to forget, e.g. take logout boards.app (${list})`);
  if (!isLoginName(file) || !forgetLogin(file)) return fail(`there is no saved login "${file}" (${list})`);
  process.stdout.write(`✓ Forgot the login "${file}". Takes that use it will start signed out until you run take login again.\n`);
  return 0;
}

async function composeCommand(): Promise<number> {
  const files = filesOf(givenTake());
  const captured = readCaptureFiles(files.capture).info;
  const out = videoAt(outFlag, files);
  const theme = themeFlag ?? captured.theme;
  if (opts.address !== undefined && (captured.shows || !loadTheme(theme).theme.window)) process.stdout.write('⚠ this video shows no address bar, so --address changes nothing\n');
  process.stdout.write(`Composing ${file}…\n`);
  const r = await compose({ capture: files.capture, out, theme, appearance: captured.appearance, address: opts.address });
  process.stdout.write(`✓ ${r.size.join('×')}, ${r.frames} frames (${r.seconds.toFixed(2)} s) in ${r.renderSeconds} s → ${path.relative(process.cwd(), r.file) || r.file}\n${r.note ? `⚠ ${r.note}\n` : ''}`);
  return 0;
}

function givenVideo(): string {
  if (!file) throw new PlainError('give a video, e.g. take check takes/create-project.mp4');
  const takeFile = /\.mp4$/i.test(file) ? undefined : takeAt(file);
  const video = takeFile?.endsWith('.json') ? filesOf(takeFile).video : file;
  if (!existsSync(video)) throw new PlainError(`there is no video at ${path.relative(process.cwd(), video)}`);
  return video;
}

async function checkCommand(): Promise<number> {
  const video = givenVideo();
  const takeFile = takeOf(video);
  const taken = takeFile ? loadTake(takeFile) : undefined;
  const mode = /-draft\.mp4$/i.test(video) ? 'live' : 'studio';
  const files = taken?.ok ? filesOf(takeFile!, mode) : filesOf(video.replace(/\.[^./]+$/, '.json'));
  openWork(files);
  const report = await inspect({ video, sheet: files.sheet, loop: !opts['no-loop'] && !(taken?.ok && taken.take.loop === 'none'), mode, ...(taken?.ok ? { takeFile, files } : {}) });
  process.stdout.write(`${formatCheckReport(report)}Contact sheet: ${path.relative(process.cwd(), files.sheet)}\n`);
  return report.ok ? 0 : 1;
}

async function runCommand(): Promise<number> {
  const [mode, takeFile] = [modeOption(), givenTake()];
  return withUpdate({ noUpdate: opts['no-update'], log: say }, () => runTake(takeFile, mode));
}

function say(line: string) {
  process.stdout.write(`${line}\n`);
}

async function runTake(takeFile: string, mode?: Mode): Promise<number> {
  const r = await run(takeFile, { mode, theme: themeFlag, out: outFlag, headed, keep: opts.keep, log: say });
  say(formatCheckReport(r.report, { brief: true }).trimEnd());
  say(`${r.ok ? 'Video' : "The video didn't pass, so it stays here"}: ${path.relative(process.cwd(), r.video)}`);
  say(`Contact sheet: ${path.relative(process.cwd(), r.sheet)}`);
  say(`Done in ${r.seconds} s.`);
  return r.ok ? 0 : 1;
}

async function probeCommand(): Promise<number> {
  const takeFile = givenTake();
  const take = await readyTake(takeFile, themeFlag);
  const files = filesOf(takeFile);
  const out = files.probe;
  openWork(files);
  process.stdout.write(`Probing "${take.title}"…\n`);
  const r = await probe(take, out, { headed, speed: slow ? 1 : undefined });
  if (r.visibleWindow) process.stdout.write(`⚠ ${VISIBLE_NOTE}\n`);
  for (const note of r.notes ?? []) process.stdout.write(`⚠ ${note}\n`);
  if (!r.shots.length) return fail(r.error!);
  const outlineOf = (s: ProbeShot, intro: string) => `${intro} (${path.relative(process.cwd(), path.join(out, s.outline))}):\n${(s.shown ?? readFileSync(path.join(out, s.outline), 'utf8')).trimEnd()}\n`;
  if (r.shots[0].error) process.stdout.write(`✗ before step 1: ${r.shots[0].error}\n${outlineOf(r.shots[0], 'What the page had')}`);
  else if (r.setup) process.stdout.write(`✓ setup  ${r.setup.done} of ${r.setup.done + r.setup.skipped} done${r.setup.skipped ? `, ${r.setup.skipped} skipped: not on the page` : ''}\n`);
  for (const s of r.shots.slice(1)) {
    process.stdout.write(`${s.error ? '✗' : '✓'} ${String(s.step).padStart(2)}  ${s.length ? `${s.length.toFixed(2)} s  ` : ''}${s.label}${s.note ? `\n      ⚠ ${s.note}` : ''}${s.error ? `\n      ${s.error}` : ''}\n${s.error ? outlineOf(s, 'What the page had at that point') : ''}`);
  }
  const sheet = await storyboard(r, out, path.join(out, 'storyboard.jpg'), { theme: themeFlag ?? take.theme });
  const done = r.shots.length - 1 - (r.ok ? 0 : 1);
  process.stdout.write(`${r.script ? `${stepsWork(take.steps.length)}. The video will be about ${r.script.total.toFixed(1)} s` : `Stopped at step ${done + 1} of ${take.steps.length}`}. Storyboard: ${path.relative(process.cwd(), sheet)}\n`);
  if (r.ok && take.steps.every((s) => s.do === 'hold')) process.stdout.write(`\n${outlineOf(r.shots[0], 'The first screen')}`);
  return r.ok ? 0 : 1;
}
