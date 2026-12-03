import { closest } from './closest.ts';
import { keyProblem } from './keys.ts';

const TAKE_VERSION = 0;

export const isLoginName = (name: string) => /^[a-z0-9][a-z0-9._-]*$/i.test(name) && !name.includes('..');

export type Target =
  | { role: string; name?: string; exact?: boolean }
  | { label: string; exact?: boolean }
  | { text: string; exact?: boolean }
  | { placeholder: string; exact?: boolean }
  | { css: string };

export type Spot = Target | [number, number];

export type Condition = { text: string } | { visible: Target } | { hidden: Target };

interface Common {
  mark?: string;
  waitFor?: Condition;
  ms?: number;
}

export type Step = Common &
  (
    | { do: 'click'; target: Spot; clicks?: number }
    | { do: 'hover'; target: Spot }
    | { do: 'drag'; from: Spot; to: Spot }
    | { do: 'type'; target?: Target; text: string; cps: number }
    | { do: 'press'; key: string }
    | { do: 'scroll'; target: Target }
    | { do: 'scroll'; by: [number, number] }
    | { do: 'wait'; for: Condition; timeout: number; film?: false }
    | { do: 'hold'; ms: number }
    | { do: 'appearance'; to: Appearance }
  );

const MAX_CLICKS = 20;

const DEVICES = ['desktop', 'phone'] as const;
export type Device = (typeof DEVICES)[number];

const APPEARANCES = ['light', 'dark'] as const;
export type Appearance = (typeof APPEARANCES)[number];

export const PHONE = {
  screen: [402, 874] as [number, number],
  statusBar: 54,
  pageTop: 62,
  innerHeight: { open: 714, folded: 754 },
  safariBar: 82,
  fold: { follow: 93, unfold: 200, commit: 0.35, settle: 280, spring: 300 },
  chinFade: 70,
  keyboard: { top: 472.33, accessory: 515, panel: 573, clearance: 16, slide: 250 },
};
export const phonePage = (safari = true): [number, number] => [PHONE.screen[0], safari ? PHONE.screen[1] - PHONE.pageTop : PHONE.screen[1]];
export const PLAIN_PHONE_SCALE = 3;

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
  scale: 1 | 1.5 | 2 | typeof PLAIN_PHONE_SCALE;
  login?: string;
  appearance?: Appearance;
  focus?: Focus;
  keyboard?: false;
  safari?: false;
}

export interface Take {
  version: 0;
  title: string;
  target: WebTarget;
  theme: string;
  ready?: Condition[];
  setup?: Step[];
  steps: Step[];
  loop: 'crossfade-to-start' | 'none';
  sound: boolean;
}

export const showsNoCursor = (take: Take) =>
  take.target.device === 'desktop' && !take.steps.some((s) => ['click', 'hover', 'drag', 'scroll'].includes(s.do) || (s.do === 'type' && !!s.target));

export const DEFAULTS = {
  viewport: [1440, 900] as [number, number],
  scale: 1.5 as const,
  theme: 'default',
  loop: 'crossfade-to-start' as const,
  sound: true,
  cps: { desktop: 14, phone: 7 } satisfies Record<Device, number>,
  timeout: 10_000,
  room: 48,
};

export type Result = { ok: true; take: Take } | { ok: false; errors: string[] };

const TARGET_KINDS = ['role', 'label', 'text', 'placeholder', 'css'] as const;
const ACTIONS = ['click', 'hover', 'drag', 'type', 'press', 'scroll', 'wait', 'hold', 'appearance'] as const;
const LOOPS = ['crossfade-to-start', 'none'] as const;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const show = (v: unknown) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));
const appearanceChoice = () => APPEARANCES.map((a) => `"${a}"`).join(' or ');

class Checks {
  errors: string[] = [];
  points: [string, [number, number]][] = [];

  fail(path: string, msg: string) {
    this.errors.push(`${path}: ${msg}`);
  }

  onlyKeys(o: Obj, path: string, allowed: readonly string[]) {
    for (const k of Object.keys(o)) {
      if (!allowed.includes(k)) {
        const near = closest(k, allowed);
        this.fail(path ? `${path}.${k}` : k, `unknown field${near ? ` (did you mean "${near}"?)` : ''}`);
      }
    }
  }

  text(o: Obj, key: string, path: string): string | undefined {
    if (!(key in o)) return void this.fail(path, `missing "${key}"`);
    if (!isText(o[key])) return void this.fail(`${path}.${key}`, `must be non-empty text, got ${show(o[key])}`);
    return o[key] as string;
  }

  optText(o: Obj, key: string, path: string) {
    if (key in o && !isText(o[key])) this.fail(`${path}.${key}`, `must be non-empty text, got ${show(o[key])}`);
  }

  optBool(o: Obj, key: string, path: string) {
    if (key in o && typeof o[key] !== 'boolean') this.fail(`${path}.${key}`, `must be true or false, got ${show(o[key])}`);
  }

  positive(o: Obj, key: string, path: string, fallback?: number): number | undefined {
    if (!(key in o)) {
      if (fallback === undefined) this.fail(path, `missing "${key}"`);
      return fallback;
    }
    const v = o[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      this.fail(`${path}.${key}`, `must be a number above 0, got ${show(v)}`);
      return undefined;
    }
    return v;
  }

  target(v: unknown, path: string): Target | undefined {
    if (!isObj(v)) return void this.fail(path, `must be an object such as { "role": "button", "name": "Save" }, got ${show(v)}`);
    const kinds = TARGET_KINDS.filter((k) => k in v);
    if (kinds.length !== 1) {
      this.fail(path, `give exactly one of ${TARGET_KINDS.join(', ')}${kinds.length ? ` (got ${kinds.join(' and ')})` : ''}`);
      this.onlyKeys(v, path, [...TARGET_KINDS, 'name', 'exact']);
      return undefined;
    }
    const [kind] = kinds;
    this.onlyKeys(v, path, kind === 'role' ? ['role', 'name', 'exact'] : kind === 'css' ? ['css'] : [kind, 'exact']);
    this.text(v, kind, path);
    if (kind === 'role') {
      if (isText(v.role) && v.role !== v.role.toLowerCase()) this.fail(`${path}.role`, `roles are lowercase, e.g. "${v.role.toLowerCase()}"`);
      this.optText(v, 'name', path);
    }
    this.optBool(v, 'exact', path);
    return v as Target;
  }

  spot(v: unknown, path: string) {
    if (!Array.isArray(v)) return void this.target(v, path);
    if (v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n)))
      return void this.fail(path, `must be a target such as { "role": "button", "name": "Card" } or a point [x, y] in pixels, e.g. [600, 400], got ${show(v)}`);
    this.points.push([path, v as [number, number]]);
  }

  condition(v: unknown, path: string): Condition | undefined {
    const kinds = ['text', 'visible', 'hidden'];
    if (!isObj(v)) return void this.fail(path, `must be { "text": … }, { "visible": target } or { "hidden": target }, got ${show(v)}`);
    const given = kinds.filter((k) => k in v);
    if (given.length !== 1) {
      this.fail(path, `give exactly one of text, visible, hidden${given.length ? ` (got ${given.join(' and ')})` : ''}`);
      return undefined;
    }
    this.onlyKeys(v, path, given);
    if (given[0] === 'text') this.text(v, 'text', path);
    else this.target(v[given[0]], `${path}.${given[0]}`);
    return v as Condition;
  }
}

function checkStep(c: Checks, v: unknown, path: string, device: Device): Step | undefined {
  if (!isObj(v)) return void c.fail(path, `must be an object such as { "do": "click", "target": … }, got ${show(v)}`);
  if (!('do' in v)) return void c.fail(path, `missing "do" (one of ${ACTIONS.join(', ')})`);
  const action = v.do;
  if (!ACTIONS.includes(action as (typeof ACTIONS)[number])) {
    const near = typeof action === 'string' ? closest(action, ACTIONS) : undefined;
    return void c.fail(`${path}.do`, `unknown action ${show(action)}${near ? ` (did you mean "${near}"?)` : ''}; use one of ${ACTIONS.join(', ')}`);
  }
  const common = ['do', 'mark', 'waitFor', 'ms'];
  c.optText(v, 'mark', path);
  if (action !== 'hold' && 'ms' in v) c.positive(v, 'ms', path);
  if ('waitFor' in v) c.condition(v.waitFor, `${path}.waitFor`);
  const out: Obj = { ...v };

  switch (action) {
    case 'click':
    case 'hover':
      c.onlyKeys(v, path, [...common, 'target', ...(action === 'click' ? ['clicks'] : [])]);
      if (!('target' in v)) c.fail(path, `missing "target" (what to ${action})`);
      else c.spot(v.target, `${path}.target`);
      if ('clicks' in v && !(Number.isInteger(v.clicks) && (v.clicks as number) >= 2 && (v.clicks as number) <= MAX_CLICKS))
        c.fail(`${path}.clicks`, `must be a whole number from 2 to ${MAX_CLICKS}: 2 double-clicks (selects a word), 3 triple-clicks (selects a line), more clicks that many times in quick succession, got ${show(v.clicks)}`);
      break;
    case 'drag':
      c.onlyKeys(v, path, [...common, 'from', 'to']);
      for (const k of ['from', 'to']) {
        if (!(k in v)) c.fail(path, `missing "${k}" (where the drag ${k === 'from' ? 'starts' : 'ends'}: a target or a point [x, y])`);
        else c.spot(v[k], `${path}.${k}`);
      }
      break;
    case 'type':
      c.onlyKeys(v, path, [...common, 'target', 'text', 'cps']);
      if ('target' in v) c.target(v.target, `${path}.target`);
      if (!('text' in v)) c.fail(path, 'missing "text" (what to type)');
      else if (typeof v.text !== 'string' || v.text === '') c.fail(`${path}.text`, `must be non-empty text, got ${show(v.text)}`);
      if ('cps' in v && 'ms' in v) c.fail(path, 'give "cps" (typing speed) or "ms" (how long the step lasts: the typing speed follows), not both');
      out.cps = c.positive(v, 'cps', path, DEFAULTS.cps[device]);
      break;
    case 'press': {
      c.onlyKeys(v, path, [...common, 'key']);
      const key = c.text(v, 'key', path);
      const bad = key === undefined ? undefined : keyProblem(key);
      if (bad) c.fail(`${path}.key`, bad);
      break;
    }
    case 'scroll':
      c.onlyKeys(v, path, [...common, 'target', 'by']);
      if ('target' in v === 'by' in v) c.fail(path, 'give either "target" (scroll it into view) or "by": [x, y] in pixels');
      else if ('target' in v) c.target(v.target, `${path}.target`);
      else if (!Array.isArray(v.by) || v.by.length !== 2 || !v.by.every((n) => typeof n === 'number' && Number.isFinite(n)))
        c.fail(`${path}.by`, `must be [x, y] in pixels, e.g. [0, 600], got ${show(v.by)}`);
      break;
    case 'wait':
      c.onlyKeys(v, path, [...common, 'for', 'timeout', 'film']);
      if (!('for' in v)) c.fail(path, 'missing "for" (what to wait for)');
      else c.condition(v.for, `${path}.for`);
      out.timeout = c.positive(v, 'timeout', path, DEFAULTS.timeout);
      if ('film' in v && v.film !== false) c.fail(`${path}.film`, `can only be false (wait without filming); leave it out to film the wait, got ${show(v.film)}`);
      if (v.film === false && 'ms' in v) c.fail(path, '"ms" sets how long a step shows, and a wait with "film": false isn\'t shown; leave out "ms"');
      break;
    case 'hold':
      c.onlyKeys(v, path, common);
      c.positive(v, 'ms', path);
      break;
    case 'appearance':
      c.onlyKeys(v, path, [...common, 'to']);
      if (!('to' in v)) c.fail(path, `missing "to" (${appearanceChoice()}: the mode the computer switches to)`);
      else if (!APPEARANCES.includes(v.to as Appearance)) c.fail(`${path}.to`, `must be ${appearanceChoice()}, got ${show(v.to)}`);
      break;
  }
  return out as unknown as Step;
}

function checkSteps(c: Checks, list: unknown[], name: string, device: Device): Step[] {
  const steps: Step[] = [];
  list.forEach((s, i) => {
    const out = checkStep(c, s, `${name}[${i}]`, device);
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
  c.onlyKeys(t, 'target', ['kind', 'device', 'url', 'address', 'viewport', 'scale', 'login', 'appearance', 'focus', 'keyboard']);
  const device = t.device ?? 'desktop';
  if (!DEVICES.includes(device as Device)) {
    const near = typeof device === 'string' ? closest(device, DEVICES) : undefined;
    c.fail('target.device', `must be ${DEVICES.map((d) => `"${d}"`).join(' or ')}, got ${show(device)}${near ? ` (did you mean "${near}"?)` : ''}`);
  }
  const phone = device === 'phone';
  if (phone && 'viewport' in t) c.fail('target.viewport', `a phone's page size comes from the look (${phonePage().join('×')} below Safari's status band, ${phonePage(false).join('×')} in the plain look); leave "viewport" out`);
  if (t.kind !== 'web') c.fail('target.kind', `must be "web", got ${show(t.kind)}`);
  const url = c.text(t, 'url', 'target');
  if (url && !/^https?:\/\//.test(url)) c.fail('target.url', `must start with http:// or https://, got ${show(url)}`);
  const address = t.address;
  if (address !== undefined && (typeof address !== 'string' || /^[a-z]+:\/\//i.test(address) || /\s/.test(address.trim())))
    c.fail('target.address', `must be the address as it should appear in the address bar, e.g. "boards.app" or "boards.app/projects" (no http://), got ${show(address)}`);
  const viewport = phone ? phonePage() : t.viewport ?? DEFAULTS.viewport;
  if (!Array.isArray(viewport) || viewport.length !== 2 || !viewport.every((n) => Number.isInteger(n) && n >= 320 && n <= 3840))
    c.fail('target.viewport', `must be [width, height] in whole pixels between 320 and 3840, e.g. [1440, 900], got ${show(t.viewport)}`);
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
  return {
    kind: 'web',
    device: phone ? 'phone' : 'desktop',
    url: url ?? '',
    ...(typeof address === 'string' ? { address: address.trim() } : {}),
    viewport: viewport as [number, number],
    scale: scale as 1 | 1.5 | 2,
    ...(typeof login === 'string' ? { login } : {}),
    ...(appearance !== undefined ? { appearance: appearance as Appearance } : {}),
    ...(focus ? { focus } : {}),
    ...(keyboard === false ? { keyboard: false as const } : {}),
  };
}

function checkStepRules(c: Checks, web: WebTarget | undefined, setup: Step[], steps: Step[]) {
  if (web?.device === 'phone')
    for (const [list, name] of [[setup, 'setup'], [steps, 'steps']] as const)
      list.forEach((s, i) => {
        if (s.do === 'hover') c.fail(`${name}[${i}].do`, 'a phone has no hover: tap the element ("click") or leave the step out');
        if (s.do === 'appearance' && name === 'steps') c.fail(`${name}[${i}].do`, 'switching light and dark mid-video works on desktop only for now; on a phone, set target.appearance for the whole video');
      });
  if (web?.focus)
    steps.forEach((s, i) => s.do === 'scroll' && c.fail(`steps[${i}].do`, 'a component video keeps the camera still on the component, and scrolling would move it out of the picture; leave the scroll out (Take scrolls the component into view before filming)'));
  setup.forEach((s, i) => s.do === 'appearance' && c.fail(`setup[${i}].do`, 'setup isn\'t filmed, so a switch there only changes how the video starts: set target.appearance instead'));

  if (web && Array.isArray(web.viewport)) {
    const [w, h] = web.viewport;
    for (const [path, [x, y]] of c.points)
      if (x < 0 || y < 0 || x > w || y > h) c.fail(path, `point [${x}, ${y}] is outside the ${w}×${h} page`);
  }

  const marks = steps.map((s) => s.mark).filter((m): m is string => !!m);
  for (const m of new Set(marks.filter((m, i) => marks.indexOf(m) !== i))) c.fail('steps', `mark "${m}" is used more than once; marks must be unique`);
}

export function validateTake(input: unknown): Result {
  if (!isObj(input)) return { ok: false, errors: ['the take must be a JSON object'] };
  const c = new Checks();
  c.onlyKeys(input, '', ['version', 'title', 'target', 'theme', 'ready', 'setup', 'steps', 'loop', 'sound']);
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

  const loop = input.loop ?? DEFAULTS.loop;
  if (!LOOPS.includes(loop as (typeof LOOPS)[number])) c.fail('loop', `must be one of ${LOOPS.join(', ')}, got ${show(input.loop)}`);
  const sound = input.sound ?? DEFAULTS.sound;
  if (typeof sound !== 'boolean') c.fail('sound', `must be true or false, got ${show(input.sound)}`);

  if (c.errors.length) return { ok: false, errors: c.errors };
  return {
    ok: true,
    take: {
      version: 0,
      title: input.title as string,
      target: web!,
      theme: (input.theme as string | undefined) ?? DEFAULTS.theme,
      ...(ready ? { ready: ready as Condition[] } : {}),
      ...(setup.length ? { setup } : {}),
      steps,
      loop: loop as Take['loop'],
      sound: sound as boolean,
    },
  };
}

function roomOf(v: unknown): Room | undefined {
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
  if (ok(v)) return [v, v, v, v];
  if (!Array.isArray(v) || !v.every(ok)) return undefined;
  if (v.length === 2) return [v[0], v[1], v[0], v[1]];
  if (v.length === 4) return v as Room;
  return undefined;
}
