/** Slippage tolerance: bounds, parsing and minimum-received arithmetic. */

export const BPS_DENOMINATOR = 10_000;
export const SLIPPAGE_PRESETS_BPS = [25, 50, 100, 200] as const;
export const DEFAULT_SLIPPAGE_BPS = 50;
export const MIN_SLIPPAGE_BPS = 1;
export const MAX_SLIPPAGE_BPS = 1_000;
/** Above this the UI warns that the trade may execute at a poor rate. */
export const HIGH_SLIPPAGE_BPS = 200;

export function isValidSlippageBps(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_SLIPPAGE_BPS &&
    value <= MAX_SLIPPAGE_BPS
  );
}

/** Parses a percentage such as "0.5" to basis points; null when invalid or out of bounds. */
export function parseSlippagePercent(input: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return isValidSlippageBps(bps) ? bps : null;
}

/** 50 -> "0.5" */
export function bpsToPercent(bps: number): string {
  return String(bps / 100);
}

/** Smallest acceptable output for a quoted amount, rounded up in the user's favour. */
export function minimumReceived(quote: bigint, slippageBps: number): bigint {
  if (!isValidSlippageBps(slippageBps)) {
    throw new RangeError(`Invalid slippage: ${slippageBps} bps`);
  }
  const denominator = BigInt(BPS_DENOMINATOR);
  return (quote * BigInt(BPS_DENOMINATOR - slippageBps) + denominator - 1n) / denominator;
}

export class SlippageExceededError extends Error {
  constructor() {
    super('SlippageExceeded: the rate moved beyond the slippage tolerance');
    this.name = 'SlippageExceededError';
  }
}

export class QuoteUnavailableError extends Error {
  constructor() {
    super('QuoteUnavailable: could not confirm the current rate');
    this.name = 'QuoteUnavailableError';
  }
}
