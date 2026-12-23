import type { Spot, Step, Take } from '../take/format.ts';
import { describe, describeCondition } from '../drivers/web/targets.ts';
import type { StepLog } from '../drivers/web/events.ts';
import { frames } from '../drivers/web/pacing.ts';

interface StepTime {
  length: number;
  atLeast?: number;
}

export interface Script {
  steps: StepTime[];
  total: number;
}

export function timeline(take: Take, logs: StepLog[], total: number, { fps, speed, loopFrames }: { fps: number; speed: number; loopFrames: number }): Script {
  const spans = logs.map((log, i) => {
    const s = take.steps[log.index];
    const spent = Math.round((logs[i + 1]?.start ?? total) - log.start - (log.waited ?? 0) * (1 - 1 / speed));
    return s.do === 'hold' ? Math.max(frames(s.ms), spent) : spent;
  });
  const steps = spans.map((span, i): StepTime => {
    const s = take.steps[logs[i].index];
    return { length: span / fps, ...(s.do !== 'hold' && s.ms !== undefined && span > frames(s.ms) + 1 ? { atLeast: span / fps } : {}) };
  });
  return { steps, total: (spans.reduce((sum, span) => sum + span, 0) + loopFrames) / fps };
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
