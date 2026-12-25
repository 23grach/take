import type { Cursor } from './cursor.ts';
import type { Caret } from './caret.ts';
import type { PageEdges } from './page-edges.ts';
import type { Appearance, Device, Frame } from '../../take/format.ts';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type Event =
  | { frame: number; type: 'down' | 'up'; x: number; y: number }
  | { frame: number; type: 'key'; key: string }
  | { frame: number; type: 'scroll'; dx: number; dy: number };

export type KeyboardLanguage = 'en' | 'ru' | 'de' | 'fr' | 'es';

export interface KeyboardField {
  language?: KeyboardLanguage;
  keys: 'text' | 'search' | 'email' | 'url' | 'number' | 'password' | 'phone' | 'digits' | 'decimal';
  passwords: boolean;
  enter: 'return' | 'next' | 'go' | 'search' | 'send' | 'done';
  shift: boolean;
  autofill: boolean;
  previous: boolean;
  next: boolean;
}

export interface KeyboardUp extends KeyboardField {
  since: number;
  lift: number;
  atOnce?: true;
}

export const keyboardOpening = (changes: readonly [number, KeyboardUp | null][], until = Infinity) =>
  changes.findLastIndex(([frame, up], i) => frame <= until && up && !changes[i - 1]?.[1]);

export interface PageTop {
  page: number;
  scrollY: number;
  scrollHeight: number;
  content: number;
  depth: number;
  inBody?: true;
  transition?: true;
}

export interface PageHistory {
  back: boolean;
  forward: boolean;
}

export function addNote(log: StepLog, note: string) {
  log.note = log.note ? `${log.note}; ${note}` : note;
}

export interface StepLog {
  index: number;
  do: string;
  start: number;
  end: number;
  mark?: string;
  note?: string;
  target?: Box;
}

export const CAPTURE_FORMAT = 2;

export interface EventLog {
  version: typeof CAPTURE_FORMAT;
  title: string;
  url: string;
  address: string;
  fps: number;
  device: Device;
  frame: Frame;
  viewport: [number, number];
  resolution?: [number, number];
  scale: number;
  frames: number;
  pointer: [number, number][];
  cursors: [number, Cursor][];
  carets: [number, Caret | null][];
  events: Event[];
  steps: StepLog[];
  marks: Record<string, number>;
  loop: 'crossfade-to-start' | 'none';
  videos?: [number, Box[]][];
  keyboard?: [number, KeyboardUp | null][];
  tops?: [number, PageTop][];
  above?: [number, string | null][];
  edges?: [number, PageEdges][];
  urls?: [number, string][];
  history?: [number, PageHistory][];
  folds?: [number, number][];
  backs?: [number, boolean][];
  appearances?: [number, Appearance][];
  noCursor?: true;
  focus?: Box;
  tinted?: true;
  covered?: number[];
  uninvited?: string[];
}
