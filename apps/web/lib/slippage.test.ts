import { describe, expect, it } from 'vitest';
import { bpsToPercent, minimumReceived, parseSlippagePercent } from './slippage';

describe('parseSlippagePercent', () => {
  it.each([
    ['0.5', 50],
    ['0,5', 50],
    ['0.01', 1],
    ['10', 1_000],
    [' 1.25 ', 125],
  ])('accepts %s', (input, bps) => expect(parseSlippagePercent(input)).toBe(bps));

  it.each(['', '0', '0.001', '10.01', '-1', '1e1', 'abc', '.5'])('rejects "%s"', (input) =>
    expect(parseSlippagePercent(input)).toBeNull(),
  );

  it('round-trips through bpsToPercent', () => {
    expect(parseSlippagePercent(bpsToPercent(25))).toBe(25);
  });
});

describe('minimumReceived', () => {
  it('subtracts the tolerance and rounds up', () => {
    expect(minimumReceived(10_000n, 50)).toBe(9_950n);
    expect(minimumReceived(1n, 50)).toBe(1n);
    expect(minimumReceived(0n, 50)).toBe(0n);
  });

  it('rejects a tolerance outside the bounds', () => {
    expect(() => minimumReceived(1n, 0)).toThrow(RangeError);
    expect(() => minimumReceived(1n, 10_000)).toThrow(RangeError);
  });
});
