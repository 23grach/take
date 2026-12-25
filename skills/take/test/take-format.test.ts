import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { validateTake, showsNoCursor, DEFAULTS, ACTIONS, SETUP_ONLY, STEP_COMMON, STEP_FIELDS, TAKE_FIELDS, TARGET_FIELDS } from '../src/take/format.ts';
import { CONDITION_KINDS, TARGET_KINDS } from '../src/take/checks.ts';
import { followedAddress } from '../src/take/address.ts';
import { loadTake } from '../src/take/load.ts';

const example = fileURLToPath(new URL('./fixtures/create-project.take.json', import.meta.url));
const bin = fileURLToPath(new URL('../bin/take', import.meta.url));

const minimal = () => ({
  version: 0,
  title: 'Minimal',
  target: { kind: 'web', url: 'http://127.0.0.1:4300/' },
  steps: [{ do: 'click', target: { role: 'button', name: 'New project' } }],
});

const errorsOf = (input: unknown) => {
  const r = validateTake(input);
  assert.equal(r.ok, false, 'expected the take to be rejected');
  return r.ok ? [] : r.errors;
};

test('the example take for the demo app is valid', () => {
  const r = loadTake(example);
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  assert.equal(r.take.steps.length, 5);
});

test('defaults are filled in', () => {
  const take = { ...minimal(), steps: [{ do: 'type', text: 'hi' }, { do: 'wait', for: { text: 'Done' } }] };
  const r = validateTake(take);
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  assert.deepEqual(r.take.target.viewport, DEFAULTS.viewport);
  assert.equal(r.take.target.scale, 1.5);
  assert.equal(r.take.theme, 'default');
  assert.equal(r.take.loop, 'crossfade-to-start');
  assert.equal(r.take.cursor, true);
  assert.equal(r.take.sound, true);
  assert.deepEqual(r.take.steps.map((s) => ('cps' in s ? s.cps : 'timeout' in s ? s.timeout : null)), [14, 10_000]);
});

test('a phone types with thumbs: slower unless the step says otherwise', () => {
  const phone = (steps: unknown[]) => validateTake({ ...minimal(), target: { kind: 'web', device: 'phone', url: 'http://localhost:3000' }, steps });
  const cpsOf = (r: ReturnType<typeof validateTake>) => (r.ok ? r.take.steps.map((s) => ('cps' in s ? s.cps : null)) : r.errors);
  assert.deepEqual(cpsOf(phone([{ do: 'type', text: 'hi' }, { do: 'type', text: 'hi', cps: 20 }])), [7, 20]);
  assert.deepEqual(cpsOf(validateTake({ ...minimal(), steps: [{ do: 'type', text: 'hi' }] })), [14]);
});

test('a language is written as the browser knows it, or refused with an example', () => {
  const localeOf = (locale: unknown) => {
    const r = validateTake({ ...minimal(), target: { ...minimal().target, locale } });
    return r.ok ? r.take.target.locale : r.errors;
  };
  assert.equal(localeOf('de-DE'), 'de-DE');
  assert.equal(localeOf('pt-br'), 'pt-BR');
  for (const wrong of ['German', 'de_DE', 'xx-YY', '', 7])
    assert.deepEqual(localeOf(wrong), [`target.locale: must be a language the site can be shown in, written as language-COUNTRY, e.g. "de-DE", "pt-BR" or "ja-JP", got ${JSON.stringify(wrong)}`]);
  const plain = validateTake(minimal());
  assert.ok(plain.ok && !('locale' in plain.take.target));
});

test('"cursor": false hides the drawn cursor while the steps stay', () => {
  const hidden = validateTake({ ...minimal(), cursor: false });
  assert.ok(hidden.ok && hidden.take.cursor === false && showsNoCursor(hidden.take));
  const shown = validateTake(minimal());
  assert.ok(shown.ok && shown.take.cursor === true && !showsNoCursor(shown.take));
  const idle = validateTake({ ...minimal(), steps: [{ do: 'hold', ms: 500 }] });
  assert.ok(idle.ok && idle.take.cursor === true && showsNoCursor(idle.take));
  const scroll = validateTake({ ...minimal(), steps: [{ do: 'scroll', by: [0, 400] }] });
  assert.ok(scroll.ok && !showsNoCursor(scroll.take));
  const selecting = validateTake({ ...minimal(), steps: [{ do: 'select', text: 'hello' }] });
  assert.ok(selecting.ok && !showsNoCursor(selecting.take));
  assert.deepEqual(errorsOf({ ...minimal(), cursor: 'off' }), ['cursor: must be true or false, got "off"']);
  const phone = validateTake({ ...minimal(), cursor: false, target: { kind: 'web', device: 'phone', url: 'http://localhost:3000' } });
  assert.ok(phone.ok && phone.take.cursor === false && showsNoCursor(phone.take));
});

test('"sound" turns the page\'s own sound off, and is true or false', () => {
  const r = validateTake({ ...minimal(), sound: false });
  assert.ok(r.ok && r.take.sound === false);
  assert.deepEqual(errorsOf({ ...minimal(), sound: 'off' }), ['sound: must be true or false, got "off"']);
});

test('"target.appearance" picks light or dark, and follows the site when left out', () => {
  const r = validateTake({ ...minimal(), target: { ...minimal().target, appearance: 'dark' } });
  assert.ok(r.ok && r.take.target.appearance === 'dark');
  const left = validateTake(minimal());
  assert.ok(left.ok && !('appearance' in left.take.target));
  assert.deepEqual(errorsOf({ ...minimal(), target: { ...minimal().target, appearance: 'night' } }), ['target.appearance: must be "light" or "dark", or left out to follow the site, got "night"']);
});

test('an "appearance" step switches the computer to light or dark mid-video, on desktop, in the filmed steps', () => {
  const steps = (step: unknown) => ({ ...minimal(), steps: [step] });
  assert.ok(validateTake(steps({ do: 'appearance', to: 'dark' })).ok);
  assert.deepEqual(errorsOf(steps({ do: 'appearance', to: 'night' })), ['steps[0].to: must be "light" or "dark", got "night"']);
  assert.deepEqual(errorsOf(steps({ do: 'appearance' })), ['steps[0]: missing "to" ("light" or "dark": the mode the computer switches to)']);
  assert.deepEqual(errorsOf({ ...steps({ do: 'appearance', to: 'dark' }), target: { kind: 'web', url: 'http://localhost:3000/', device: 'phone' } }),
    ['steps[0].do: switching light and dark mid-video works on desktop only for now; on a phone, set target.appearance for the whole video']);
  assert.deepEqual(errorsOf({ ...minimal(), setup: [{ do: 'appearance', to: 'dark' }] }),
    ['setup[0].do: setup isn\'t filmed, so a switch there only changes how the video starts: set target.appearance instead']);
});

test('a phone take presses only keys the iPhone keyboard has, and selects no text: the check says what to do instead', () => {
  const onPhone = (step: unknown, list: 'setup' | 'steps' = 'steps') => {
    const checked = validateTake({ ...minimal(), target: { kind: 'web', device: 'phone', url: 'http://localhost:3000' }, [list]: [step] });
    return checked.ok ? [] : checked.errors;
  };
  assert.match(onPhone({ do: 'select', text: 'Moss' }).join(), /^steps\[0\]\.do: selecting text works on desktop only.*Leave the step out/);
  for (const key of ['Tab', 'Escape', 'ArrowDown', 'Meta+K']) {
    const [error] = onPhone({ do: 'press', key });
    assert.ok(error?.startsWith(`steps[0].key: an iPhone's keyboard has no ${key} key`) && error.includes('tap its close button'), error);
  }
  for (const key of ['Enter', 'Backspace', 'Space', 'a', '€']) assert.deepEqual(onPhone({ do: 'press', key }), []);
  assert.equal(onPhone({ do: 'press', key: 'Entr' }).length, 1, 'a misspelt key is reported once');
  assert.match(onPhone({ do: 'press', key: 'Escape' }, 'setup').join(), /^setup\[0\]\.key: an iPhone's keyboard/);
});

test('typos get a suggestion', () => {
  const take = minimal();
  (take.steps[0] as Record<string, unknown>).taget = take.steps[0].target;
  delete (take.steps[0] as Record<string, unknown>).target;
  const errors = errorsOf(take);
  assert.ok(errors.includes('steps[0]: missing "target" (what to click)'), errors.join('\n'));
  assert.ok(errors.includes('steps[0].taget: unknown field (did you mean "target"?)'), errors.join('\n'));
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'clik', target: { text: 'x' } }] })[0], /did you mean "click"/);
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'long-press', target: { text: 'x' } }] })[0], /unknown action "long-press": that is "click" with "hold": 800$/);
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'swipe', by: [0, 1] }] })[0], /that is "scroll" with "by"/);
});

test('a target needs exactly one way to find the element', () => {
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'click', target: {} }] })[0], /give exactly one of role, label, text, placeholder, css$/);
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'click', target: { role: 'button', text: 'Save' } }] })[0], /\(got role and text\)/);
  assert.match(errorsOf({ ...minimal(), steps: [{ do: 'click', target: { role: 'Button' } }] })[0], /^steps\[0\]\.target\.role: there is no role "Button"; use "button"$/);
});

test('only a setup step that aims at something can be optional', () => {
  const banner = { do: 'click', target: { role: 'button', name: 'Reject all' } };
  const r = validateTake({ ...minimal(), setup: [{ ...banner, optional: true }] });
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  assert.equal(r.take.setup![0].optional, true);
  assert.match(errorsOf({ ...minimal(), steps: [{ ...banner, optional: true }] })[0], /^steps\[0\]\.optional: only a step in "setup" can be optional/);
  assert.match(errorsOf({ ...minimal(), setup: [{ ...banner, optional: false }] })[0], /^setup\[0\]\.optional: can only be true .*got false$/);
  assert.match(errorsOf({ ...minimal(), setup: [{ do: 'press', key: 'Escape', optional: true }] })[0], /^setup\[0\]\.optional: only a step with a "target" can be optional/);
});

test('each problem is reported with where it is', () => {
  const errors = errorsOf({
    version: 1,
    title: '',
    target: { kind: 'ios', url: 'localhost:3000', viewport: [1440], scale: 3 },
    steps: [{ do: 'hold' }, { do: 'scroll' }, { do: 'press', key: 'Enter', mark: 'a' }, { do: 'hold', ms: -5, mark: 'a' }],
    loop: 'bounce',
  });
  assert.deepEqual(errors, [
    'version: must be 0, got 1',
    'take.title: must be non-empty text, got ""',
    'target.kind: must be "web", got "ios"',
    'target.url: must start with http:// or https://, got "localhost:3000"',
    'target.viewport: must be [width, height] in whole pixels between 320 and 3840, e.g. [1440, 900], got [1440]',
    'target.scale: must be 1, 1.5 or 2, got 3',
    'steps[0]: missing "ms"',
    'steps[1]: give either "target" (scroll it into view) or "by": [x, y] in pixels',
    'steps[3].ms: must be a number above 0, got -5',
    'steps: mark "a" is used more than once; marks must be unique',
    'loop: must be "none" for a video that ends, or left out for one that loops, got "bounce"',
  ]);
});

test('take validate reports a good and a broken take', () => {
  const out = execFileSync(process.execPath, [bin, 'validate', example], { encoding: 'utf8' });
  assert.match(out, /✓ .*"Create a project", 5 steps, page 1440×900, video 2560×1440/);
  const bad = spawnSync(process.execPath, [bin, 'validate', bin], { encoding: 'utf8' });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /is not valid JSON/);
});

test('press keys use the browser\'s names; common other names get the right one', async () => {
  const { keyProblem } = await import('../src/take/keys.ts');
  for (const ok of ['Enter', 'Meta+A', 'Shift+Tab', 'ControlOrMeta+K', 'a', 'Meta++', '+', 'F5', 'Space']) assert.equal(keyProblem(ok), undefined, ok);
  assert.match(keyProblem('Cmd+K') ?? '', /unknown key "Cmd"; use Meta/);
  assert.match(keyProblem('Esc') ?? '', /use Escape/);
  assert.match(keyProblem('Ctrl+Shift+P') ?? '', /use Control \(e\.g\. "Control\+Shift\+P"\)/);
  assert.match(keyProblem('Enterr') ?? '', /use Enter/);
});

test('a field in the wrong place is sent to the right one', () => {
  const step = (fields: object) => errorsOf({ ...minimal(), steps: [fields] })[0];
  assert.equal(step({ do: 'click', selector: '.save' }), 'steps[0].selector: belongs in "target": { "css": ".save" }');
  assert.equal(step({ do: 'click', name: 'Save' }), 'steps[0].name: belongs in "target": { "name": "Save" }');
  assert.equal(step({ do: 'wait', text: 'Saved' }), 'steps[0].text: belongs in "for": { "text": "Saved" }');
  assert.equal(step({ do: 'hold', ms: 100, text: 'x' }), 'steps[0].text: unknown field');
  assert.equal(step({ do: 'scroll', to: { text: 'Prices' } }), 'steps[0].to: belongs in "target": {"text":"Prices"}');
  assert.equal(step({ do: 'scroll', to: 600 }), 'steps[0].to: belongs in "target" (scroll until it shows) or "by": [x, y] (scroll that many pixels)');
  assert.match(step({ do: 'select', option: 'Large', text: 'x' }), /^steps\[0\]\.option: .*To choose from a drop-down list, "click" it, then "click" the option/);
  const { target, ...rest } = minimal() as { target: object };
  assert.deepEqual(errorsOf({ ...rest, target: { ...target, theme: 'plain' } }), ['target.theme: belongs one level up, next to "target"']);
  assert.deepEqual(errorsOf({ ...rest, target, viewport: [800, 600] }), ['viewport: belongs inside "target"']);
  assert.equal(step({ do: 'click', target: { role: 'btn' } }), 'steps[0].target.role: there is no role "btn". The outline of the page names the role of everything on it');
});

test('any step can be given a length in ms; a type step takes cps or ms, not both', () => {
  const take = (steps: unknown[]) => ({ ...minimal(), steps });
  const r = validateTake(take([{ do: 'click', target: { role: 'button', name: 'New project' }, ms: 3000 }, { do: 'type', text: 'Hi', ms: 2000 }]));
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  assert.equal(r.take.steps[0].ms, 3000);
  assert.deepEqual(errorsOf(take([{ do: 'press', key: 'Enter', ms: 0 }])), ['steps[0].ms: must be a number above 0, got 0']);
  assert.deepEqual(errorsOf(take([{ do: 'type', text: 'Hi', cps: 8, ms: 2000 }])), ['steps[0]: give "cps" (typing speed) or "ms" (how long the step lasts: the typing speed follows), not both']);
});

test('the address follows the page like Safari: only the site is left on another page, and the first page keeps the text the take gives it', () => {
  assert.equal(followedAddress('shop.example', 'https://shop.example/', 'https://shop.example/payments'), 'shop.example');
  assert.equal(followedAddress('code.example.com/acme/app', 'https://code.example.com/acme-inc/app', 'https://code.example.com/acme-inc/app/issues/38261'), 'code.example.com');
  assert.equal(followedAddress('boards.app/projects', 'http://localhost:5173/', 'http://localhost:5173/settings/'), 'boards.app');
  assert.equal(followedAddress('code.example.com/acme/app', 'https://code.example.com/acme-inc/app', 'https://code.example.com/acme-inc/app#readme'), 'code.example.com/acme/app');
  assert.equal(followedAddress('boards.app', 'http://localhost:5173/', 'https://www.docs.example.com/start?id=1'), 'docs.example.com');
  assert.equal(followedAddress('shop.example', 'https://www.shop.example/', 'https://shop.example/pay'), 'shop.example');
  assert.equal(followedAddress('', 'http://localhost:5173/', 'http://localhost:5173/projects'), '');
  assert.equal(followedAddress('boards.app', 'http://localhost:5173/', 'http://127.0.0.1:8080/sign-in'), 'boards.app', 'another local app is still this product');
});

const formatDoc = readFileSync(fileURLToPath(new URL('../docs/take-format.md', import.meta.url)), 'utf8');
const docSection = (heading: string) => formatDoc.split(/^## /m).find((part) => part.startsWith(`${heading}\n`)) ?? '';
const tableRows = (section: string) =>
  section
    .split('\n')
    .filter((line) => line.startsWith('| `') && !line.startsWith('| `do` |'))
    .map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
const codeNames = (cell: string) => [...cell.matchAll(/`(\w+)/g)].map((match) => match[1]);
const sorted = (names: Iterable<string>) => [...names].sort();

test('"timeout" goes with something to wait for, and "exact" with a text', () => {
  const withSteps = (steps: unknown[]) => ({ ...minimal(), steps });
  const go = { do: 'click', target: { role: 'button', name: 'Go' } };
  assert.equal(validateTake(withSteps([{ ...go, waitFor: { text: 'Ready', exact: true }, timeout: 20000 }])).ok, true);
  assert.deepEqual(errorsOf(withSteps([{ ...go, timeout: 20000 }])), ['steps[0].timeout: is how long "waitFor" may take, and this step has none; add a "waitFor" or leave "timeout" out']);
  assert.deepEqual(errorsOf(withSteps([{ ...go, waitFor: { text: 'Ready' }, timeout: 0 }])), ['steps[0].timeout: must be a number above 0, got 0']);
});

test('a click takes one way of pressing, held keys by name, and none of them on a phone', () => {
  const click = (more: object) => ({ do: 'click', target: { text: 'x' }, ...more });
  const take = (step: object, device = 'desktop') => ({ ...minimal(), target: { kind: 'web', url: 'http://localhost', device }, steps: [step] });
  const wrong = (step: object, device?: string) => errorsOf(take(step, device));
  for (const step of [click({ hold: 800 }), click({ button: 'right', with: ['Shift'] }), click({ confirm: 'ok' }), { do: 'press', key: 'ArrowDown', times: 3 }, { do: 'scroll', by: [0, 100], with: ['Meta'] }]) assert.ok(validateTake(take(step)).ok, JSON.stringify(step));
  assert.match(wrong(click({ hold: 800, clicks: 2 }))[0], /not both$/);
  assert.match(wrong(click({ with: ['Cmd'] }))[0], /^steps\[0\]\.with: must be a list of the keys held down meanwhile/);
  assert.match(wrong(click({ button: 'middle' }))[0], /can only be "right"/);
  assert.match(wrong(click({ confirm: true }))[0], /can only be "ok"/);
  assert.match(wrong({ do: 'press', key: 'Tab', times: 90 })[0], /from 2 to 50/);
  assert.match(wrong({ do: 'scroll', target: { text: 'x' }, with: ['Meta'] })[0], /goes with "by"/);
  assert.match(wrong(click({ button: 'right' }), 'phone')[0], /a phone has no right button/);
  assert.match(wrong(click({ with: ['Meta'] }), 'phone')[0], /a phone has no keys to hold/);
});

test('docs/take-format.md lists every field the take accepts, and no others', () => {
  const documented = tableRows(docSection('Top level')).map(([field]) => field.replaceAll('`', ''));
  const accepted = [...TAKE_FIELDS.filter((field) => field !== 'target'), ...TARGET_FIELDS.map((field) => `target.${field}`)];
  assert.deepEqual(sorted(documented), sorted(accepted));
});

test('docs/take-format.md lists every step and its fields, and no others', () => {
  const steps = docSection('Steps');
  const documented = Object.fromEntries(tableRows(steps).map(([action, fields]) => [action.replaceAll('`', ''), sorted(codeNames(fields).filter((f) => !(STEP_COMMON as readonly string[]).includes(f)))]));
  const accepted = Object.fromEntries(ACTIONS.map((action) => [action, sorted(STEP_FIELDS[action])]));
  assert.deepEqual(documented, accepted);
  const shared = steps.split('\n').find((line) => line.startsWith('Every step has')) ?? '';
  assert.deepEqual(sorted(codeNames(shared)), sorted(STEP_COMMON));
  const setup = tableRows(docSection('Top level')).find(([field]) => field === '`setup`')?.join(' | ') ?? '';
  for (const field of SETUP_ONLY) assert.match(setup, new RegExp(`"${field}": true`));
});

test('docs/take-format.md lists every kind of target and condition', () => {
  assert.deepEqual(tableRows(docSection('Targets')).map(([target]) => codeNames(target)[0]), [...TARGET_KINDS]);
  assert.deepEqual([...docSection('Conditions').matchAll(/^- `\{ "(\w+)"/gm)].map((match) => match[1]), [...CONDITION_KINDS]);
});

test('docs/take-format.md gives the defaults the validator fills in', () => {
  const inline = (value: unknown) => `\`${JSON.stringify(value).replaceAll(',', ', ')}\``;
  const defaultOf = Object.fromEntries(tableRows(docSection('Top level')).map(([field, , fallback]) => [field.replaceAll('`', ''), fallback]));
  assert.deepEqual(
    [defaultOf['target.viewport'], defaultOf['target.scale'], defaultOf.theme, defaultOf.loop, defaultOf.cursor, defaultOf.sound],
    [DEFAULTS.viewport, DEFAULTS.scale, DEFAULTS.theme, DEFAULTS.loop, DEFAULTS.cursor, DEFAULTS.sound].map(inline),
  );
  const focusRow = tableRows(docSection('Top level')).find(([field]) => field === '`target.focus`')?.join(' | ') ?? '';
  assert.match(focusRow, new RegExp(`default ${inline(DEFAULTS.room)}`));
  const stepFields = Object.fromEntries(tableRows(docSection('Steps')).map(([action, fields]) => [action.replaceAll('`', ''), fields]));
  assert.match(stepFields.type ?? '', new RegExp(`= ${DEFAULTS.cps.desktop} \\(${DEFAULTS.cps.phone} on a phone\\)`));
  assert.match(docSection('Steps'), new RegExp(`${DEFAULTS.timeout} when left out`));
});

test('the take and the errors shown in docs/take-format.md are what the validator says', () => {
  const shown = JSON.parse(formatDoc.match(/```json\n([\s\S]*?)```/)![1]);
  const r = validateTake(shown);
  assert.ok(r.ok, r.ok ? '' : r.errors.join('\n'));
  const button = { role: 'button', name: 'New project' };
  const broken = { ...minimal(), steps: [{ do: 'hold', ms: 1000 }, { do: 'click', taget: button }, { do: 'hold', ms: 1000 }, { do: 'clik', target: button }] };
  const printed = docSection('Validation').match(/```\n✗[^\n]*\n([\s\S]*?)```/)![1];
  assert.deepEqual(printed.trimEnd().split('\n').map((line) => line.trim()), errorsOf(broken));
});
