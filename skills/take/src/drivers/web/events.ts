import type { Cursor } from './cursor.ts';
import type { Caret } from './caret.ts';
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

export interface KeyboardUp {
  lift: number;
  previous: boolean;
  next: boolean;
}

export const keyboardOpening = (changes: readonly [number, KeyboardUp | null][], until = Infinity) =>
  changes.findLastIndex(([frame, up], i) => frame <= until && up && !changes[i - 1]?.[1]);

export interface PageTop {
  scrollY: number;
  scrollHeight: number;
  inner: number;
  cover: string | null;
  depth: number;
  color: string;
}

export interface StepLog {
  index: number;
  do: string;
  start: number;
  end: number;
  mark?: string;
  note?: string;
  waited?: number;
  target?: Box;
  waitedFor?: Box;
}

export const CAPTURE_FORMAT = 1;

export interface EventLog {
  version: typeof CAPTURE_FORMAT;
  title: string;
  url: string;
  address: string;
  fps: number;
  device: Device;
  frame: Frame;
  viewport: [number, number];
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
  chins?: [number, string | null][];
  urls?: [number, string][];
  folds?: [number, number][];
  appearances?: [number, Appearance][];
  noCursor?: true;
  focus?: Box;
  covered?: number[];
}
