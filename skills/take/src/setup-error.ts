import { fileURLToPath } from 'node:url';

const takeFolder = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

export const inFolder = (folder: string, command: string) => `cd "${folder}" && ${command}`;

export const inTakeFolder = (command: string) => inFolder(takeFolder, command);

export const INSTALL_PACKAGES = 'npm ci --omit=dev';

export class PlainError extends Error {}

export class SetupError extends PlainError {
  readonly problem: string;
  readonly fix: string;
  constructor(problem: string, fix: string) {
    super(`${problem}. To fix it, ${fix}`);
    this.problem = problem;
    this.fix = fix;
  }
}
