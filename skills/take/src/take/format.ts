import { closest } from './closest.ts';
import { Checks, CONDITION_KINDS, isObj, show, TARGET_KINDS, type Obj } from './checks.ts';
import { phonePage, plainPhonePage } from './phone-geometry.ts';
import { keyProblem, phoneKeyProblem } from './keys.ts';

const TAKE_VERSION = 0;

export const isLoginName = (name: string) => /^[a-z0-9][a-z0-9._-]*$/i.test(name) && !name.includes('..');

export type Target =
  | { role: string; name?: string; exact?: boolean }
  | { label: string; exact?: boolean }
  | { text: string; exact?: boolean }
  | { placeholder: string; exact?: boolean }
  | { css: string };

export type Spot = Target | [number, number];

export type Condition = { text: string; exact?: boolean } | { visible: Target } | { hidden: Target };

interface Common {
  mark?: string;
  waitFor?: Condition;
  timeout?: number;
  ms?: number;
}

export type Step = Common &
  (
    | { do: 'click'; target: Spot; clicks?: number; hold?: number; button?: 'right'; with?: HeldKey[]; confirm?: 'ok' }
    | { do: 'hover'; target: Spot }
    | { do: 'drag'; from: Spot; to: Spot; confirm?: 'ok' }
    | { do: 'select'; text: string }
    | { do: 'type'; target?: Target; text: string; cps: number }
    | { do: 'press'; key: string; times?: number; confirm?: 'ok' }
    | { do: 'scroll'; target: Target }
    | { do: 'scroll'; by: [number, number]; with?: HeldKey[] }
    | { do: 'wait'; for: Condition; timeout: number; film?: false }
    | { do: 'hold'; ms: number }
    | { do: 'appearance'; to: Appearance }
  );

export type SetupStep = Step & { optional?: true };

const MAX_CLICKS = 20;
const MAX_PRESSES = 50;

const HELD_KEYS = ['Meta', 'Control', 'Alt', 'Shift'] as const;
type HeldKey = (typeof HELD_KEYS)[number];

const DEVICES = ['desktop', 'phone'] as const;
export type Device = (typeof DEVICES)[number];

export type Frame = 'safari' | 'plain';

export const APPEARANCES = ['light', 'dark'] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const onPage = (take: Take, viewport: [number, number]): Take => ({ ...take, target: { ...take.target, viewport } });

export type Room = [top: number, right: number, bottom: number, left: number];

export interface Focus {
  on: Target;
  room: Room;
}

export interface WebTarget {
  kind: 'web';
  device: Device;
  url: string;
  address?: string;
  viewport: [number, number];
  scale: number;
  login?: string;
  appearance?: Appearance;
  focus?: Focus;
  keyboard?: false;
  locale?: string;
  frame: Frame;
}

export interface Take {
  version: 0;
  title: string;
  resolution?: [number, number];
  target: WebTarget;
  given: { viewport: boolean; scale: boolean };
  theme: string;
  ready?: Condition[];
  setup?: SetupStep[];
  steps: Step[];
  loop: 'crossfade-to-start' | 'none';
  cursor: boolean;
  sound: boolean;
}

export const showsNoCursor = (take: Take) =>
  take.cursor === false || (take.target.device === 'desktop' && !take.steps.some((s) => ['click', 'hover', 'drag', 'select', 'scroll'].includes(s.do) || (s.do === 'type' && !!s.target)));

export const DEFAULTS = {
  viewport: [1440, 900] as [number, number],
  scale: 1.5 as const,
  theme: 'default',
  loop: 'crossfade-to-start' as const,
  cursor: true,
  sound: true,
  cps: { desktop: 14, phone: 7 } satisfies Record<Device, number>,
  timeout: 10_000,
  room: 48,
};

export const PAGE_LIMITS = [320, 3840] as const;
const VIDEO_LIMITS = [240, 3840] as const;

export type Result = { ok: true; take: Take } | { ok: false; errors: string[] };

export const ACTIONS = ['click', 'hover', 'drag', 'select', 'type', 'press', 'scroll', 'wait', 'hold', 'appearance'] as const;
export const STEP_COMMON = ['do', 'mark', 'waitFor', 'timeout', 'ms'] as const;
export const SETUP_ONLY = ['optional'] as const;
export const STEP_FIELDS = {
  click: ['target', 'clicks', 'hold', 'button', 'with', 'confirm'],
  hover: ['target'],
  drag: ['from', 'to', 'confirm'],
  select: ['text'],
  type: ['target', 'text', 'cps'],
  press: ['key', 'times', 'confirm'],
  scroll: ['target', 'by', 'with'],
  wait: ['for', 'film'],
  hold: [],
  appearance: ['to'],
} satisfies Record<(typeof ACTIONS)[number], readonly string[]>;
export const TAKE_FIELDS = ['version', 'title', 'resolution', 'target', 'theme', 'ready', 'setup', 'steps', 'loop', 'cursor', 'sound'] as const;
export const TARGET_FIELDS = ['kind', 'device', 'url', 'address', 'viewport', 'scale', 'login', 'appearance', 'focus', 'keyboard', 'locale'] as const;
const LOOPS = ['crossfade-to-start', 'none'] as const;

const INSTEAD: Record<string, string> = {
  tap: '"click"',
  doubleclick: '"click" with "clicks": 2',
  rightclick: '"click" with "button": "right"',
  longpress: '"click" with "hold": 800',
  swipe: '"scroll" with "by", or "drag" for something that follows the finger',
  goto: '"click" on a link; the first page is target.url',
};

const appearanceChoice = () => APPEARANCES.map((a) => `"${a}"`).join(' or ');

function checkOptional(c: Checks, v: Obj, path: string, inSetup: boolean) {
  if (!('optional' in v)) return;
  if (!inSetup) c.fail(`${path}.optional`, 'only a step in "setup" can be optional: every filmed step has to happen');
  else if (v.optional !== true) c.fail(`${path}.optional`, `can only be true (skip the step when its target isn't on the page); leave it out otherwise, got ${show(v.optional)}`);
  else if (!isObj(v.target)) c.fail(`${path}.optional`, 'only a step with a "target" can be optional: it is skipped when the target isn\'t on the page');
}

const FROM_A_LIST = 'To choose from a drop-down list, "click" it, then "click" the option; if the browser draws the list itself, Take says what to do instead';

function placeInStep(action: (typeof ACTIONS)[number], key: string, value: unknown): string | undefined {
  const inside = (field: string, name = key) => `in "${field}": { "${name}": ${show(value)} }`;
  if (action === 'scroll' && key === 'to') return isObj(value) ? `in "target": ${show(value)}` : 'in "target" (scroll until it shows) or "by": [x, y] (scroll that many pixels)';
  if (action === 'select' && ['option', 'value'].includes(key)) return `to a drop-down list, and "select" drags across words. ${FROM_A_LIST}`;
  if (action === 'wait') return CONDITION_KINDS.some((kind) => kind === key) ? inside('for') : undefined;
  if (!(STEP_FIELDS[action] as readonly string[]).includes('target')) return undefined;
  if (key === 'selector') return inside('target', 'css');
  return [...TARGET_KINDS, 'name'].some((kind) => kind === key) ? inside('target') : undefined;
}

function checkStep(c: Checks, v: unknown, path: string, device: Device, inSetup: boolean): Step | undefined {
  if (!isObj(v)) return void c.fail(path, `must be an object such as { "do": "click", "target": … }, got ${show(v)}`);
  if (!('do' in v)) return void c.fail(path, `missing "do" (one of ${ACTIONS.join(', ')})`);
  const action = v.do;
  if (!ACTIONS.includes(action as (typeof ACTIONS)[number])) {
    const instead = INSTEAD[`${action}`.toLowerCase().replace(/[^a-z]/g, '')];
    const near = typeof action === 'string' ? closest(action, ACTIONS) : undefined;
    return void c.fail(`${path}.do`, `unknown action ${show(action)}${instead ? `: that is ${instead}` : `${near ? ` (did you mean "${near}"?)` : ''}; use one of ${ACTIONS.join(', ')}`}`);
  }
  c.optText(v, 'mark', path);
  if (action !== 'hold' && 'ms' in v) c.positive(v, 'ms', path);
  if ('waitFor' in v) c.condition(v.waitFor, `${path}.waitFor`);
  if ('timeout' in v) c.positive(v, 'timeout', path);
  if ('timeout' in v && action !== 'wait' && !('waitFor' in v)) c.fail(`${path}.timeout`, 'is how long "waitFor" may take, and this step has none; add a "waitFor" or leave "timeout" out');
  const out: Obj = { ...v };
  checkOptional(c, v, path, inSetup);
  c.onlyKeys(v, path, [...STEP_COMMON, ...SETUP_ONLY, ...STEP_FIELDS[action as (typeof ACTIONS)[number]]], (key) => placeInStep(action as (typeof ACTIONS)[number], key, v[key]));

  if ('confirm' in v && v.confirm !== 'ok') c.fail(`${path}.confirm`, `can only be "ok" (the browser's own window that this step opens is answered OK and not shown), got ${show(v.confirm)}`);
  if ('with' in v && !(Array.isArray(v.with) && v.with.length && v.with.every((key) => HELD_KEYS.includes(key)) && new Set(v.with).size === v.with.length))
    c.fail(`${path}.with`, `must be a list of the keys held down meanwhile: "Meta" (⌘), "Control", "Alt" (⌥) or "Shift", e.g. ["Meta"], got ${show(v.with)}`);

  switch (action) {
    case 'click':
    case 'hover':
      if (!('target' in v)) c.fail(path, `missing "target" (what to ${action})`);
      else c.spot(v.target, `${path}.target`);
      if ('clicks' in v && !(Number.isInteger(v.clicks) && (v.clicks as number) >= 2 && (v.clicks as number) <= MAX_CLICKS))
        c.fail(`${path}.clicks`, `must be a whole number from 2 to ${MAX_CLICKS}: 2 double-clicks (selects a word), 3 triple-clicks (selects a line), more clicks that many times in quick succession, got ${show(v.clicks)}`);
      if ('button' in v && v.button !== 'right') c.fail(`${path}.button`, `can only be "right" (a right-click); leave it out for the usual one, got ${show(v.button)}`);
      if ('hold' in v) c.positive(v, 'hold', path);
      if ('hold' in v && 'clicks' in v) c.fail(path, 'give "clicks" (several quick ones) or "hold" (one, held down for that many milliseconds), not both');
      break;
    case 'drag':
      for (const k of ['from', 'to']) {
        if (!(k in v)) c.fail(path, `missing "${k}" (where the drag ${k === 'from' ? 'starts' : 'ends'}: a target or a point [x, y])`);
        else c.spot(v[k], `${path}.${k}`);
      }
      break;
    case 'select':
      if (!('text' in v)) c.fail(path, `missing "text" (the words to drag across). ${FROM_A_LIST}`);
      else if (typeof v.text !== 'string' || v.text === '') c.fail(`${path}.text`, `must be the words to drag across, got ${show(v.text)}`);
      break;
    case 'type':
      if ('target' in v) c.target(v.target, `${path}.target`);
      if (!('text' in v)) c.fail(path, 'missing "text" (what to type)');
      else if (typeof v.text !== 'string' || v.text === '') c.fail(`${path}.text`, `must be non-empty text, got ${show(v.text)}`);
      if ('cps' in v && 'ms' in v) c.fail(path, 'give "cps" (typing speed) or "ms" (how long the step lasts: the typing speed follows), not both');
      out.cps = c.positive(v, 'cps', path, DEFAULTS.cps[device]);
      break;
    case 'press': {
      const key = c.text(v, 'key', path);
      const bad = key === undefined ? undefined : keyProblem(key);
      if (bad) c.fail(`${path}.key`, bad);
      if ('times' in v && !(Number.isInteger(v.times) && (v.times as number) >= 2 && (v.times as number) <= MAX_PRESSES)) c.fail(`${path}.times`, `must be a whole number from 2 to ${MAX_PRESSES}: how many times the key is pressed in a row, got ${show(v.times)}`);
      break;
    }
    case 'scroll':
      if ('target' in v === 'by' in v) c.fail(path, 'give either "target" (scroll it into view) or "by": [x, y] in pixels');
      else if ('target' in v) c.target(v.target, `${path}.target`);
      else if (!Array.isArray(v.by) || v.by.length !== 2 || !v.by.every((n) => typeof n === 'number' && Number.isFinite(n)))
        c.fail(`${path}.by`, `must be [x, y] in pixels, e.g. [0, 600], got ${show(v.by)}`);
      if ('with' in v && 'target' in v) c.fail(`${path}.with`, 'goes with "by": holding a key while the wheel turns, as to zoom a canvas');
      break;
    case 'wait':
      if (!('for' in v)) c.fail(path, 'missing "for" (what to wait for)');
      else c.condition(v.for, `${path}.for`);
      out.timeout = v.timeout ?? DEFAULTS.timeout;
      if ('film' in v && v.film !== false) c.fail(`${path}.film`, `can only be false (wait without filming); leave it out to film the wait, got ${show(v.film)}`);
      if (v.film === false && 'ms' in v) c.fail(path, '"ms" sets how long a step shows, and a wait with "film": false isn\'t shown; leave out "ms"');
      break;
    case 'hold':
      c.positive(v, 'ms', path);
      break;
    case 'appearance':
      if (!('to' in v)) c.fail(path, `missing "to" (${appearanceChoice()}: the mode the computer switches to)`);
      else if (!APPEARANCES.includes(v.to as Appearance)) c.fail(`${path}.to`, `must be ${appearanceChoice()}, got ${show(v.to)}`);
      break;
  }
  return out as unknown as Step;
}

function checkSteps(c: Checks, list: unknown[], name: 'setup' | 'steps', device: Device): Step[] {
  const steps: Step[] = [];
  list.forEach((s, i) => {
    const out = checkStep(c, s, `${name}[${i}]`, device, name === 'setup');
    if (out) steps.push(out);
  });
  return steps;
}

function checkFocus(c: Checks, f: unknown, phone: boolean): Focus | undefined {
  if (phone) c.fail('target.focus', 'filming one component works on desktop only; leave "focus" out of a phone take');
  if (!isObj(f) || !('on' in f)) return void c.fail('target.focus', `must be { "on": target } with the element to film, e.g. { "on": { "role": "button", "name": "Like" } }, got ${show(f)}`);
  c.onlyKeys(f, 'target.focus', ['on', 'room']);
  const on = c.target(f.on, 'target.focus.on');
  const room = roomOf(f.room ?? DEFAULTS.room);
  if (!room) c.fail('target.focus.room', `must be the space around the element in page pixels: one number, [top and bottom, sides] or [top, right, bottom, left], e.g. [160, 120, 40, 120], got ${show(f.room)}`);
  return on && room ? { on, room } : undefined;
}

function checkTarget(c: Checks, t: unknown): WebTarget | undefined {
  if (!isObj(t)) return void c.fail('target', `must be an object such as { "kind": "web", "url": "http://localhost:3000" }, got ${show(t)}`);
  c.onlyKeys(t, 'target', TARGET_FIELDS, (key) => (TAKE_FIELDS.some((field) => field === key) ? 'one level up, next to "target"' : undefined));
  const device = t.device ?? 'desktop';
  if (!DEVICES.includes(device as Device)) {
    const near = typeof device === 'string' ? closest(device, DEVICES) : undefined;
    c.fail('target.device', `must be ${DEVICES.map((d) => `"${d}"`).join(' or ')}, got ${show(device)}${near ? ` (did you mean "${near}"?)` : ''}`);
  }
  const phone = device === 'phone';
  if (phone && 'viewport' in t) c.fail('target.viewport', `a phone's page size comes from the look (${phonePage().join('×')} below Safari's status band, ${plainPhonePage().join('×')} or the video's shape in the plain look); leave "viewport" out`);
  if (t.kind !== 'web') c.fail('target.kind', `must be "web", got ${show(t.kind)}`);
  const url = c.text(t, 'url', 'target');
  if (url && !/^https?:\/\//.test(url)) c.fail('target.url', `must start with http:// or https://, got ${show(url)}`);
  const address = t.address;
  if (address !== undefined && (typeof address !== 'string' || /^[a-z]+:\/\//i.test(address) || /\s/.test(address.trim())))
    c.fail('target.address', `must be the address as it should appear in the address bar, e.g. "boards.app" or "boards.app/projects" (no http://), got ${show(address)}`);
  const viewport = phone ? phonePage() : t.viewport ?? DEFAULTS.viewport;
  if (!Array.isArray(viewport) || viewport.length !== 2 || !viewport.every((n) => Number.isInteger(n) && n >= PAGE_LIMITS[0] && n <= PAGE_LIMITS[1]))
    c.fail('target.viewport', `must be [width, height] in whole pixels between ${PAGE_LIMITS.join(' and ')}, e.g. [1440, 900], got ${show(t.viewport)}`);
  const scale = t.scale ?? DEFAULTS.scale;
  if (scale !== 1 && scale !== 1.5 && scale !== 2) c.fail('target.scale', `must be 1, 1.5 or 2, got ${show(t.scale)}`);
  const login = t.login;
  if (login !== undefined && (typeof login !== 'string' || !isLoginName(login)))
    c.fail('target.login', `must be the name of a saved login, e.g. "boards.app" (letters, digits, dots, dashes, underscores), got ${show(login)}`);
  const appearance = t.appearance;
  if (appearance !== undefined && !APPEARANCES.includes(appearance as Appearance))
    c.fail('target.appearance', `must be ${appearanceChoice()}, or left out to follow the site, got ${show(appearance)}`);
  const focus = 'focus' in t ? checkFocus(c, t.focus, phone) : undefined;
  const keyboard = t.keyboard ?? true;
  if (typeof keyboard !== 'boolean') c.fail('target.keyboard', `must be true (the iPhone keyboard comes up for typing) or false (text just appears), got ${show(t.keyboard)}`);
  else if (!keyboard && !phone) c.fail('target.keyboard', 'only a phone shows a keyboard; leave "keyboard" out of a desktop take');
  const locale = localeOf(t.locale);
  if ('locale' in t && !locale) c.fail('target.locale', `must be a language the site can be shown in, written as language-COUNTRY, e.g. "de-DE", "pt-BR" or "ja-JP", got ${show(t.locale)}`);
  return {
    kind: 'web',
    device: phone ? 'phone' : 'desktop',
    frame: 'safari',
    url: url ?? '',
    ...(typeof address === 'string' ? { address: address.trim() } : {}),
    viewport: viewport as [number, number],
    scale: scale as number,
    ...(typeof login === 'string' ? { login } : {}),
    ...(appearance !== undefined ? { appearance: appearance as Appearance } : {}),
    ...(focus ? { focus } : {}),
    ...(keyboard === false ? { keyboard: false as const } : {}),
    ...(locale ? { locale } : {}),
  };
}

function checkStepRules(c: Checks, web: WebTarget | undefined, setup: Step[], steps: Step[]) {
  if (web?.device === 'phone')
    for (const [list, name] of [[setup, 'setup'], [steps, 'steps']] as const)
      list.forEach((s, i) => {
        if (s.do === 'hover') c.fail(`${name}[${i}].do`, 'a phone has no hover: tap the element ("click") or leave the step out');
        if (s.do === 'select') c.fail(`${name}[${i}].do`, "selecting text works on desktop only: it drags a mouse across the words, and Take doesn't draw the iPhone's selection handles. Leave the step out, or film it on desktop");
        if ('with' in s) c.fail(`${name}[${i}].with`, 'a phone has no keys to hold down; leave it out');
        if ('button' in s) c.fail(`${name}[${i}].button`, 'a phone has no right button: press and hold instead ("hold": 800), or leave it out');
        const noKey = s.do === 'press' && !keyProblem(s.key) && phoneKeyProblem(s.key);
        if (noKey) c.fail(`${name}[${i}].key`, noKey);
        if (s.do === 'appearance' && name === 'steps') c.fail(`${name}[${i}].do`, 'switching light and dark mid-video works on desktop only for now; on a phone, set target.appearance for the whole video');
      });
  setup.forEach((s, i) => s.do === 'appearance' && c.fail(`setup[${i}].do`, 'setup isn\'t filmed, so a switch there only changes how the video starts: set target.appearance instead'));

  const marks = steps.map((s) => s.mark).filter((m): m is string => !!m);
  for (const m of new Set(marks.filter((m, i) => marks.indexOf(m) !== i))) c.fail('steps', `mark "${m}" is used more than once; marks must be unique`);
}

export function validateTake(input: unknown): Result {
  if (!isObj(input)) return { ok: false, errors: ['the take must be a JSON object'] };
  const c = new Checks();
  c.onlyKeys(input, '', TAKE_FIELDS, (key) => (TARGET_FIELDS.some((field) => field === key) ? 'inside "target"' : undefined));
  const ready = 'ready' in input ? (Array.isArray(input.ready) ? input.ready : [input.ready]) : undefined;
  if (ready?.length === 0) c.fail('ready', 'give a condition, e.g. { "visible": { "role": "button", "name": "Deposit" } }, or a list of them');
  ready?.forEach((r, i) => c.condition(r, Array.isArray(input.ready) ? `ready[${i}]` : 'ready'));

  if (input.version !== TAKE_VERSION) c.fail('version', `must be ${TAKE_VERSION}, got ${show(input.version)}`);
  c.text(input, 'title', 'take');
  c.optText(input, 'theme', 'take');

  const web = checkTarget(c, input.target);
  const device = web?.device ?? 'desktop';

  let setup: Step[] = [];
  if ('setup' in input) {
    if (!Array.isArray(input.setup) || input.setup.length === 0) c.fail('setup', 'must be a list of steps, e.g. [{ "do": "click", "target": { "role": "button", "name": "Reject all" } }]');
    else setup = checkSteps(c, input.setup, 'setup', device);
  }

  let steps: Step[] = [];
  if (!Array.isArray(input.steps) || input.steps.length === 0) c.fail('steps', 'must be a list with at least one step');
  else steps = checkSteps(c, input.steps, 'steps', device);

  checkStepRules(c, web, setup, steps);
  const given = { viewport: isObj(input.target) && 'viewport' in input.target, scale: isObj(input.target) && 'scale' in input.target };
  if (web && given.viewport && Array.isArray(web.viewport)) c.errors.push(...pointsOutside({ target: web, setup, steps }));

  const { resolution } = input;
  if (resolution !== undefined && !(Array.isArray(resolution) && resolution.length === 2 && resolution.every((n) => Number.isInteger(n) && n % 2 === 0 && n >= VIDEO_LIMITS[0] && n <= VIDEO_LIMITS[1])))
    c.fail('resolution', `must be the video's [width, height] in even pixels between ${VIDEO_LIMITS.join(' and ')}, e.g. [2560, 1440], [1920, 1080], [1080, 1920] or [3840, 2160], got ${show(resolution)}`);

  const loop = input.loop ?? DEFAULTS.loop;
  if (!LOOPS.includes(loop as (typeof LOOPS)[number])) c.fail('loop', `must be "none" for a video that ends, or left out for one that loops, got ${show(input.loop)}`);
  const cursor = input.cursor ?? DEFAULTS.cursor;
  if (typeof cursor !== 'boolean') c.fail('cursor', `must be true or false, got ${show(input.cursor)}`);
  const sound = input.sound ?? DEFAULTS.sound;
  if (typeof sound !== 'boolean') c.fail('sound', `must be true or false, got ${show(input.sound)}`);

  if (c.errors.length) return { ok: false, errors: c.errors };
  return {
    ok: true,
    take: {
      version: 0,
      title: input.title as string,
      ...(resolution ? { resolution: resolution as [number, number] } : {}),
      target: web!,
      given,
      theme: (input.theme as string | undefined) ?? DEFAULTS.theme,
      ...(ready ? { ready: ready as Condition[] } : {}),
      ...(setup.length ? { setup } : {}),
      steps,
      loop: loop as Take['loop'],
      cursor: cursor as boolean,
      sound: sound as boolean,
    },
  };
}

export function pointsOutside({ target, setup = [], steps }: Pick<Take, 'target' | 'setup' | 'steps'>): string[] {
  const [w, h] = target.viewport;
  const inList = (list: Step[], name: string) => list.flatMap((step, i) => Object.entries(step).flatMap(([field, at]) => {
    if (!['target', 'from', 'to'].includes(field) || !Array.isArray(at) || at.length !== 2 || !at.every(Number.isFinite) || (at[0] >= 0 && at[1] >= 0 && at[0] <= w && at[1] <= h)) return [];
    return [`${name}[${i}].${field}: point [${at.join(', ')}] is outside the ${w}×${h} page`];
  }));
  return [...inList(setup, 'setup'), ...inList(steps, 'steps')];
}

function localeOf(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(v)[0];
  } catch {
    return undefined;
  }
}

function roomOf(v: unknown): Room | undefined {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (ok(v)) return [v, v, v, v];
  if (!Array.isArray(v) || !v.every(ok)) return undefined;
  if (v.length === 2) return [v[0], v[1], v[0], v[1]];
  if (v.length === 4) return v as Room;
  return undefined;
}
