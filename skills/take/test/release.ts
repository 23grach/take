import fs from 'node:fs';
import path from 'node:path';

const TOOL = path.resolve(import.meta.dirname, '..');
const REPO = path.resolve(TOOL, '../..');
const VERSIONED = ['skills/take/package.json', '.claude-plugin/plugin.json', '.cursor-plugin/plugin.json'];

const versionOf = (file: string) => (JSON.parse(fs.readFileSync(path.join(REPO, file), 'utf8')) as { version?: string }).version;

export function versionProblem(tag?: string): string | undefined {
  const versions = VERSIONED.map((file) => `${file}: ${versionOf(file)}`);
  if (new Set(VERSIONED.map(versionOf)).size !== 1) return `Versions differ (AGENTS.md): set the same "version" in all three files:\n  ${versions.join('\n  ')}`;
  if (tag !== undefined && tag !== `v${versionOf(VERSIONED[0])}`) return `The tag ${tag} doesn't match the version ${versionOf(VERSIONED[0])}: tag v${versionOf(VERSIONED[0])}, or bump the version in:\n  ${VERSIONED.join('\n  ')}`;
  return undefined;
}

if (process.argv[1] === import.meta.filename) {
  const tag = process.argv[2];
  if (!tag) throw new Error('usage: node test/release.ts <tag>, for example v1.0.0');
  const problem = versionProblem(tag);
  if (problem) throw new Error(problem);
}
