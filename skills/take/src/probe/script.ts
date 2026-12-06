import type { Spot, Step, Take } from '../take/format.ts';
import { describe, describeCondition } from '../drivers/web/targets.ts';
import type { StepLog } from '../drivers/web/events.ts';
import { frames } from '../drivers/web/pacing.ts';

interface ScriptLine {
  step: number;
  label: string;
  mark?: string;
  start: number;
  length: number;
  fixed: boolean;
  atLeast?: number;
}

export interface Script {
  title: string;
  lines: ScriptLine[];
  loop: number;
  total: number;
  estimated: boolean;
}

export function timeline(take: Take, logs: StepLog[], total: number, { fps, speed = 1, loopFrames = 0, rehearsed = false }: { fps: number; speed?: number; loopFrames?: number; rehearsed?: boolean }): Script {
  let at = 0;
  const lines = logs.map((log, i): ScriptLine => {
    const s = take.steps[log.index];
    const raw = (logs[i + 1]?.start ?? total) - log.start;
    const spent = Math.round(raw - (log.waited ?? 0) * (1 - 1 / speed));
    const span = s.do === 'hold' ? Math.max(frames(s.ms), spent) : spent;
    const line: ScriptLine = { step: log.index + 1, label: describeStep(s), start: at / fps, length: span / fps, fixed: s.ms !== undefined && !(s.do === 'hold' && spent > frames(s.ms) + 1) };
    if (s.mark) line.mark = s.mark;
    if (s.do !== 'hold' && s.ms !== undefined && span > frames(s.ms) + 1) line.atLeast = span / fps;
    at += span;
    return line;
  });
  return { title: take.title, lines, loop: loopFrames / fps, total: (at + loopFrames) / fps, estimated: rehearsed };
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, '0')}`;
const secs = (s: number) => `${s.toFixed(2)} s`;

export function formatScript(script: Script): string {
  const rows = script.lines.map((l) => {
    const len = `${secs(l.length)}${l.fixed ? '*' : ' '}`;
    const warn = l.atLeast ? `   ⚠ set shorter than its action needs; it can't be under ${secs(l.atLeast)}` : '';
    return `  ${String(l.step).padStart(2)}  ${clock(l.start)}  ${len.padStart(8)}  ${l.label}${l.mark ? ` [${l.mark}]` : ''}${warn}`;
  });
  const end = script.total - script.loop;
  if (script.loop) rows.push(`      ${clock(end)}  ${secs(script.loop).padStart(7)}   Back to the start (loop)`);
  rows.push(`      ${clock(script.total)}            End`);
  return [
    `Script: "${script.title}", ${secs(script.total)}${script.estimated ? ' (from the rehearsal: steps that wait for the app may come out a little different)' : ' (as recorded)'}`,
    '   #  start      length  step',
    ...rows,
    '  * length set in take.json ("ms"); the others last as long as the action, plus a 0.45 s pause',
  ].join('\n') + '\n';
}

export function describeStep(s: Step): string {
  let text: string;
  switch (s.do) {
    case 'click': text = `${s.clicks === 2 ? 'Double-click' : s.clicks === 3 ? 'Triple-click' : 'Click'} ${Array.isArray(s.target) ? `at ${s.target.join(', ')}` : describe(s.target)}${s.clicks && s.clicks > 3 ? ` ${s.clicks} times quickly` : ''}`; break;
    case 'hover': text = `Hover ${Array.isArray(s.target) ? `at ${s.target.join(', ')}` : describe(s.target)}`; break;
    case 'drag': text = `Drag from ${describeSpot(s.from)} to ${describeSpot(s.to)}`; break;
    case 'select': text = `Select "${s.text}"`; break;
    case 'type': text = `Type "${s.text}"${s.target ? ` into ${describe(s.target)}` : ''}`; break;
    case 'press': text = `Press ${s.key}`; break;
    case 'scroll': text = 'target' in s ? `Scroll to ${describe(s.target)}` : `Scroll by ${s.by.join(', ')} px`; break;
    case 'wait': text = `Wait for ${describeCondition(s.for)}${s.film === false ? ', not filmed' : ''}`; break;
    case 'hold': text = `Hold ${+(s.ms / 1000).toFixed(2)} s`; break;
    case 'appearance': text = `Switch the computer to ${s.to} mode`; break;
  }
  return s.waitFor ? `${text}, then wait for ${describeCondition(s.waitFor)}` : text;
}

const describeSpot = (s: Spot) => (Array.isArray(s) ? `${s[0]}, ${s[1]}` : describe(s));
