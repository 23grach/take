import { readFileSync } from 'node:fs';
import { shownUrl } from './address.ts';
import { validateTake, type Result, type Take } from './format.ts';
import { lookedAs, pageProblem } from '../compose/looked.ts';
import { PlainError } from '../setup-error.ts';

export function loadTake(file: string): Result {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return { ok: false, errors: ['the file can\'t be read'] };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, errors: [`the file is not valid JSON: ${(e as Error).message}`] };
  }
  return validateTake(json);
}

export function checkedTake(file: string, theme?: string): Take {
  const loaded = loadTake(file);
  if (!loaded.ok) throw new PlainError(loaded.errors.length === 1 ? `${file}: ${loaded.errors[0]}` : [`${file} has ${loaded.errors.length} problems`, ...loaded.errors].join('\n  '));
  const take = lookedAs(loaded.take, theme);
  const problem = pageProblem(take);
  if (problem) throw new PlainError(`${file}: ${problem}`);
  return take;
}

export async function readyTake(file: string, theme?: string): Promise<Take> {
  const take = checkedTake(file, theme);
  const problem = await appIsDown(take.target.url);
  if (problem) throw new PlainError(problem);
  return take;
}

const ANSWER_MS = 30_000;

async function appIsDown(url: string): Promise<string | undefined> {
  if (!onThisComputer(url)) return undefined;
  try {
    await fetch(url, { signal: AbortSignal.timeout(ANSWER_MS) });
    return undefined;
  } catch (e) {
    return (e as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED' ? `nothing answers at ${shownUrl(url)}. Is the app running?` : undefined;
  }
}

function onThisComputer(url: string): boolean {
  const host = new URL(url).hostname;
  return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || host === '0.0.0.0' || host.startsWith('127.');
}
