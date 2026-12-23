import { readFileSync } from 'node:fs';
import { shownUrl } from './address.ts';
import { validateTake, type Result, type Take } from './format.ts';
import { lookedAs, pageProblem } from '../compose/looked.ts';
import { themeProblem } from '../compose/themes.ts';

export function loadTake(file: string): Result {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return { ok: false, errors: [`can't read ${file}`] };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { ok: false, errors: [`${file} is not valid JSON: ${(e as Error).message}`] };
  }
  return validateTake(json);
}

export function problems(file: string, errors: string[]): string {
  return `${file}: ${errors.length} problem${errors.length === 1 ? '' : 's'}\n${errors.map((e) => `  ${e}`).join('\n')}`;
}

export async function readyTake(file: string, theme?: string): Promise<{ take: Take; error?: undefined } | { take?: undefined; error: string }> {
  const loaded = loadTake(file);
  if (!loaded.ok) return { error: problems(file, loaded.errors) };
  const look = theme ?? loaded.take.theme;
  const badTheme = themeProblem(look);
  if (badTheme) return { error: badTheme };
  const take = lookedAs(loaded.take, look);
  const problem = pageProblem(take) ?? (await appIsDown(take.target.url));
  return problem ? { error: problem } : { take };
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
