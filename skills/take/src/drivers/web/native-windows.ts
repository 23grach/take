import type { Dialog } from 'playwright';
import type { Device, Step } from '../../take/format.ts';
import { describe } from './targets.ts';

export type Picker = 'menu' | 'date' | 'time' | 'color' | 'file' | 'print' | 'listbox' | 'suggestions';

export type Native =
  | { kind: Picker }
  | { kind: 'dialog'; type: string; says: string }
  | { kind: 'tab'; url: string };

export function watchNativeControls(): void {
  const w = globalThis as unknown as { __takeWatchesControls?: true; __takeNative?: (kind: string) => void } & Window;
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
  }, true);
  addEventListener('keydown', (e) => {
    const field = fieldUnder(e);
    if (field instanceof HTMLSelectElement && kindOf(field)) afterwards(() => field.matches(':open') && opened('menu'));
  }, true);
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
    desktop: ["the browser's own list of choices", 'Choose from the keyboard instead, which opens no list: "press" steps with "Tab" until it has the focus, then a "type" step with the choice and no "target". Or film a menu the app draws itself'],
    phone: PHONE_LIST,
  },
  listbox: { phone: PHONE_LIST },
  suggestions: {},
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

export const dialogShown = (dialog: Dialog): Native => ({ kind: 'dialog', type: dialog.type(), says: dialog.message().replace(/\s+/g, ' ').trim().slice(0, 120) });

export function coversThePage(native: Native, step: Step | undefined, device: Device): boolean {
  if (native.kind === 'dialog' || native.kind === 'tab') return true;
  const typesTheDate = device === 'desktop' && native.kind === 'date' && step?.do === 'type';
  return !typesTheDate && !!PICKERS[native.kind][device];
}

function doer(step: Step): string {
  if ('target' in step && step.target) return Array.isArray(step.target) ? `the click at ${step.target.join(', ')}` : describe(step.target);
  return step.do === 'press' ? `pressing ${step.key}` : 'the page';
}

const nameOf = (native: Native, device: Device): string => {
  if (native.kind === 'tab') return `a new tab${/^https?:/.test(native.url) ? ` (${native.url})` : ''}`;
  if (native.kind !== 'dialog') return PICKERS[native.kind][device]![0];
  return native.type === 'beforeunload' ? "the browser's own question before leaving the page" : `the browser's own ${native.type} window${native.says ? ` ("${native.says}")` : ''}`;
};

function adviceFor(native: Native, byStep: boolean, device: Device): string {
  const without = byStep ? 'Leave this step out, or film' : 'Film';
  if (native.kind === 'tab') return 'Leave this step out and start the take on the address it opens, or use a link that opens in the same tab';
  if (native.kind !== 'dialog') return PICKERS[native.kind][device]![1];
  return `${native.type === 'alert' ? '' : 'Take answered Cancel, so nothing happened. '}${without} the app with a dialog it draws itself`;
}

export function outsideThePage(native: Native, step: Step | undefined, device: Device): string {
  const why = native.kind === 'tab' ? 'Take films one page' : "It isn't part of the page, so the video can't show it";
  return `${step ? doer(step) : 'the page'} opened ${nameOf(native, device)}. ${why}. ${adviceFor(native, !!step, device)}`;
}

export const besideTheField = (native: Native): string | undefined =>
  native.kind === 'suggestions' ? 'the field has a list of suggestions that the browser draws itself, so the video does not show it' : undefined;

export const shownBefore = (native: Native, device: Device) => `the page opened ${nameOf(native, device)} before filming started, and Take closed it`;
