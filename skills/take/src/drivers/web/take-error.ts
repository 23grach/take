import { PlainError } from '../../setup-error.ts';

export class TakeError extends PlainError {
  readonly step: number;
  readonly reason: string;
  constructor(step: number, reason: string) {
    super(step < 0 ? `opening the app: ${reason}` : `step ${step + 1}: ${reason}`);
    this.step = step;
    this.reason = reason;
  }
}

export class NotOnPage extends TakeError {}
