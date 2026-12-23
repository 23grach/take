export class TakeError extends Error {
  readonly step: number;
  readonly reason: string;
  constructor(step: number, reason: string) {
    super(step < 0 ? `opening the app: ${reason}` : `step ${step + 1}: ${reason}`);
    this.step = step;
    this.reason = reason;
  }
}
