import fs from 'node:fs';
import path from 'node:path';

const TESTS = import.meta.dirname;

export const testFiles = () => fs.readdirSync(TESTS).filter((f) => f.endsWith('.test.ts')).sort();

export const shardSeconds = (): Record<string, number> => JSON.parse(fs.readFileSync(path.join(TESTS, 'shard-seconds.json'), 'utf8'));

export function shards(files: string[], seconds: Record<string, number>, count: number): string[][] {
  const bins = Array.from({ length: count }, () => ({ files: [] as string[], seconds: 0 }));
  const cost = (f: string) => {
    if (!(f in seconds)) throw new Error(`test/shard-seconds.json has no time for ${f}`);
    return seconds[f];
  };
  for (const f of [...files].sort((a, b) => cost(b) - cost(a) || a.localeCompare(b))) {
    const lightest = bins.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    lightest.files.push(f);
    lightest.seconds += cost(f);
  }
  return bins.map((b) => b.files.sort());
}

if (process.argv[1] === import.meta.filename) {
  const [index, count] = (process.argv[2] ?? '').split('/').map(Number);
  if (!(count >= 1 && index >= 1 && index <= count)) throw new Error('usage: node test/shards.ts <part>/<parts>, for example 2/5');
  for (const f of shards(testFiles(), shardSeconds(), count)[index - 1]) console.log(`test/${f}`);
}
