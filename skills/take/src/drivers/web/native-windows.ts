import type { Dialog } from 'playwright-core';
import type { Device, Step } from '../../take/format.ts';
import { describe } from './targets.ts';

type Picker = 'menu' | 'date' | 'time' | 'color' | 'file' | 'print' | 'listbox' | 'contextmenu';
type Beside = 'suggestions' | 'bubble' | 'permission' | 'download';
export type Control = Picker | Beside | 'tab';

export type Native =
  | { kind: Picker }
  | { kind: Beside }
  | { kind: 'dialog'; type: string; says: string }
  | { kind: 'tab'; url?: string };

export function watchNativeControls(): void {
  const w = globalThis as unknown as { __takeWatchesControls?: true; __takeNative?: (kind: string) => void } & typeof globalThis;
  if (w.__takeWatchesControls || typeof HTMLSelectElement === 'undefined') return;
  w.__takeWatchesControls = true;
  const kinds: Record<string, string> = { date: 'date', 'datetime-local': 'date', month: 'date', time: 'time', color: 'color' };
  const kindOf = (field: Element | null): string | undefined => {
    if (field instanceof HTMLSelectElement) return field.disabled || getComputedStyle(field).appearance === 'base-select' ? undefined : field.multiple || field.size > 1 ? 'listbox' : 'menu';
    if (field instanceof HTMLInputElement) return field.disabled || field.readOnly ? undefined : kinds[field.type] ?? (field.list?.options.length ? 'suggestions' : undefined);
    return undefined;
  };
  const opened = (kind: string | undefined) => kind && w.__takeNative?.(kind);
  const checks: (() => void)[] = [];
  const later = new MessageChannel();
  later.port1.onmessage = () => checks.shift()?.();
  const afterwards = (check: () => void) => {
    checks.push(check);
    later.port2.postMessage(0);
  };
  const fieldUnder = (e: Event) => {
    const [el] = e.composedPath();
    return el instanceof Element ? el.closest('select, input') : null;
  };
  addEventListener('mousedown', (e) => {
    const field = fieldUnder(e);
    if (kindOf(field)) afterwards(() => !e.defaultPrevented && opened(kindOf(field)));
  }, true);
  addEventListener('pointerup', (e) => {
    const tapped = e.pointerType === 'touch' && kindOf(fieldUnder(e));
    if (tapped === 'listbox') afterwards(() => opened(tapped));
  }, true);
  addEventListener('click', (e) => {
    const field = fieldUnder(e);
    if (field instanceof HTMLInputElement && field.type === 'file' && !field.disabled) afterwards(() => !e.defaultPrevented && opened('file'));
    if (kindOf(field) === 'menu') e.preventDefault();
    const beside = (e.metaKey || e.ctrlKey || e.shiftKey) && e.composedPath().some((el) => el instanceof HTMLAnchorElement && el.href);
    if (beside) afterwards(() => !e.defaultPrevented && opened('tab'));
  }, true);
  addEventListener('keydown', (e) => {
    const field = fieldUnder(e);
    if (field instanceof HTMLSelectElement && kindOf(field)) afterwards(() => field.matches(':open') && opened('menu'));
  }, true);
  addEventListener('contextmenu', (e) => afterwards(() => !e.defaultPrevented && opened('contextmenu')), true);
  let quietly = false;
  for (const { prototype } of [HTMLFormElement, HTMLInputElement, HTMLSelectElement, HTMLTextAreaElement]) {
    const check = prototype.checkValidity;
    prototype.checkValidity = function () {
      quietly = true;
      try {
        return check.call(this);
      } finally {
        quietly = false;
      }
    };
  }
  addEventListener('invalid', (e) => {
    if (!quietly) afterwards(() => !e.defaultPrevented && opened('bubble'));
  }, true);
  const permissions: [owner: object | undefined, ask: string][] = [[w.Geolocation?.prototype, 'getCurrentPosition'], [w.Geolocation?.prototype, 'watchPosition'], [w.MediaDevices?.prototype, 'getUserMedia'], [w.Notification, 'requestPermission']];
  for (const [owner, name] of permissions as [Record<string, (...args: unknown[]) => unknown> | undefined, string][]) {
    const ask = owner?.[name];
    if (owner && ask) owner[name] = function (...args) {
      opened('permission');
      return ask.apply(this, args);
    };
  }
  w.print = () => void opened('print');
  for (const proto of [HTMLInputElement.prototype, HTMLSelectElement.prototype] as { showPicker?: (this: Element) => void }[]) {
    const show = proto.showPicker;
    if (!show) continue;
    proto.showPicker = function () {
      show.call(this);
      opened(kindOf(this));
    };
  }
}

const FROM_THE_START = 'Leave this step out and open the page with it already chosen (in its address, for example)';

const PHONE_LIST: [what: string, instead: string] = ["the phone's own list of choices", FROM_THE_START];

const PICKERS: Record<Picker, Partial<Record<Device, [what: string, instead: string]>>> = {
  menu: {
    desktop: ["the browser's own list of choices", 'Choose from the keyboard instead, which opens no list: click its label (or "press" "Tab" until it has the focus), then a "type" step with the choice and no "target"'],
    phone: PHONE_LIST,
  },
  listbox: { phone: PHONE_LIST },
  contextmenu: {
    desktop: ["the browser's own right-click menu", 'Right-click something that opens a menu the app draws itself, or leave this step out'],
  },
  date: {
    desktop: ["the browser's own calendar", 'Type the date instead: a "type" step with this target and the digits'],
    phone: ["the phone's own date picker", FROM_THE_START],
  },
  time: {
    phone: ["the phone's own time picker", FROM_THE_START],
  },
  color: {
    desktop: ["the system's own colour window", FROM_THE_START],
    phone: ["the phone's own colour picker", FROM_THE_START],
  },
  file: {
    desktop: ["the system's own window for choosing a file", 'Leave this step out and start where the file is already added'],
    phone: ["the phone's own window for choosing a file", 'Leave this step out and start where the file is already added'],
  },
  print: {
    desktop: ["the browser's own print window", 'Leave this step out, or film the page the app prints'],
    phone: ["the phone's own print window", 'Leave this step out, or film the page the app prints'],
  },
};

type Covering = Exclude<Native, { kind: Beside }>;

export const dialogShown = (dialog: Dialog): Native => ({ kind: 'dialog', type: dialog.type(), says: dialog.message().replace(/\s+/g, ' ').trim().slice(0, 120) });

export function coversThePage(native: Native, step: Step | undefined, device: Device): native is Covering {
  if (native.kind === 'dialog' || native.kind === 'tab') return true;
  const typesTheDate = device === 'desktop' && native.kind === 'date' && step?.do === 'type';
  return !typesTheDate && !isBeside(native) && !!PICKERS[native.kind][device];
}

function doer(step: Step): string {
  if ('target' in step && step.target) return Array.isArray(step.target) ? `the click at ${step.target.join(', ')}` : describe(step.target);
  return step.do === 'press' ? `pressing ${step.key}` : 'the page';
}

const nameOf = (native: Covering, device: Device): string => {
  if (native.kind === 'tab') return `a new window${native.url && /^https?:/.test(native.url) ? ` (${native.url})` : ''}`;
  if (native.kind !== 'dialog') return PICKERS[native.kind][device]![0];
  return native.type === 'beforeunload' ? "the browser's own question before leaving the page" : `the browser's own ${native.type} window${native.says ? ` ("${native.says}")` : ''}`;
};

function adviceFor(native: Covering, device: Device): string {
  if (native.kind === 'tab') return 'Leave this step out and start the take on the address it opens; for signing in, use a saved login ("login" in "target")';
  if (native.kind !== 'dialog') return PICKERS[native.kind][device]![1];
  return `${native.type === 'alert' ? '' : 'Take answered Cancel, so nothing happened. '}Give the step that opens it "confirm": "ok", and Take answers OK without showing it`;
}

export function outsideThePage(native: Covering, step: Step | undefined, device: Device): string {
  const why = native.kind === 'tab' ? 'Take films one page' : "It isn't part of the page, so the video can't show it";
  return `${step ? doer(step) : 'the page'} opened ${nameOf(native, device)}. ${why}. ${adviceFor(native, device)}`;
}

const BESIDE: Record<Beside, string> = {
  suggestions: 'the field has a list of suggestions that the browser draws itself, so the video does not show it',
  bubble: "the browser's own message about a field that isn't filled in right is not part of the page, so the video does not show it",
  permission: 'the page asked to use the location, the camera, the microphone or notifications: the browser asks that outside the page, so the video does not show it, and Take answers no',
  download: 'a file was downloaded: the browser shows that outside the page, so the video does not',
};

const isBeside = (native: Native): native is { kind: Beside } => native.kind in BESIDE;

export const besideThePage = (native: Native): string | undefined => (isBeside(native) ? BESIDE[native.kind] : undefined);

export const shownBefore = (native: Covering, device: Device) => `the page opened ${nameOf(native, device)} before filming started, and Take closed it`;
