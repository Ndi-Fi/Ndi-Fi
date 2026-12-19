import { describe, expect, it } from 'vitest';
import { formatTokenAmount, formatUsd } from './format';

const WAD = 10n ** 18n;

describe('formatTokenAmount', () => {
  it('formats whole amounts respecting decimals', () => {
    expect(formatTokenAmount(5n * WAD, 18)).toBe('5');
    expect(formatTokenAmount(5_000_000n, 6)).toBe('5');
    expect(formatTokenAmount(42n, 0)).toBe('42');
  });

  it('formats fractional amounts and trims trailing zeros', () => {
    expect(formatTokenAmount(1_500_000n, 6)).toBe('1.5');
    expect(formatTokenAmount(1_234_567_890_000_000_000_000n, 18)).toBe('1,234.5679');
  });

  it('rounds half-up and carries into the whole part', () => {
    expect(formatTokenAmount(1_999_950n, 6)).toBe('2');
    expect(formatTokenAmount(1_999_949n, 6)).toBe('1.9999');
    expect(formatTokenAmount(999_999_999_999_999_999n, 18)).toBe('1');
  });

  it('shows a floor marker for non-zero amounts below display precision', () => {
    expect(formatTokenAmount(1n, 18)).toBe('<0.0001');
    expect(formatTokenAmount(-1n, 18)).toBe('>-0.0001');
    expect(formatTokenAmount(1n, 18, { maxFractionDigits: 0 })).toBe('<1');
  });

  it('formats zero without a sign or floor marker', () => {
    expect(formatTokenAmount(0n, 18)).toBe('0');
    expect(formatTokenAmount(0n, 18, { minFractionDigits: 2 })).toBe('0.00');
  });

  it('keeps every digit of very large amounts', () => {
    const maxUint256 = 2n ** 256n - 1n;
    const formatted = formatTokenAmount(maxUint256, 0);
    expect(formatted.replace(/,/g, '')).toBe(maxUint256.toString());

    expect(formatTokenAmount(123_456_789_012_345_678_901_234_567n * WAD, 18)).toBe(
      '123,456,789,012,345,678,901,234,567',
    );
  });

  it('keeps precision for tiny amounts when more digits are requested', () => {
    expect(formatTokenAmount(1n, 18, { maxFractionDigits: 18 })).toBe('0.000000000000000001');
    expect(formatTokenAmount(123n, 18, { maxFractionDigits: 18 })).toBe('0.000000000000000123');
  });

  it('formats negative amounts', () => {
    expect(formatTokenAmount(-1_500_000n, 6)).toBe('-1.5');
  });

  it('pads to minFractionDigits', () => {
    expect(formatTokenAmount(1_500_000n, 6, { minFractionDigits: 2 })).toBe('1.50');
  });

  it('accepts integer strings of base units', () => {
    expect(formatTokenAmount('2500000000000000000', 18)).toBe('2.5');
    expect(() => formatTokenAmount('1.5', 18)).toThrow(TypeError);
  });

  it('uses locale separators', () => {
    expect(formatTokenAmount(1_234_567_890_000_000_000_000n, 18, { locale: 'de-DE' })).toBe(
      '1.234,5679',
    );
    expect(formatTokenAmount(1n, 18, { locale: 'de-DE' })).toBe('<0,0001');
  });

  it('uses compact notation above the threshold', () => {
    expect(formatTokenAmount(1_234_567n * WAD, 18, { compactThreshold: 1_000_000 })).toBe('1.23M');
    expect(formatTokenAmount(999n * WAD, 18, { compactThreshold: 1_000 })).toBe('999');
  });

  it('appends a symbol', () => {
    expect(formatTokenAmount(5_000_000n, 6, { symbol: 'USDC' })).toBe('5 USDC');
    expect(formatTokenAmount(1n, 18, { symbol: 'NDI' })).toBe('<0.0001 NDI');
  });

  it('rejects invalid options', () => {
    expect(() => formatTokenAmount(1n, -1)).toThrow(RangeError);
    expect(() => formatTokenAmount(1n, 1.5)).toThrow(RangeError);
    expect(() => formatTokenAmount(1n, 18, { minFractionDigits: 5, maxFractionDigits: 2 })).toThrow(
      RangeError,
    );
  });
});

describe('formatUsd', () => {
  it('formats regular values with two decimals', () => {
    expect(formatUsd(1234.5)).toBe('$1,234.50');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(-12.345)).toBe('-$12.35');
  });

  it('uses compact notation for large values', () => {
    expect(formatUsd(12_345_678)).toBe('$12.35M');
    expect(formatUsd(2_500_000_000)).toBe('$2.5B');
    expect(formatUsd(999_999.99)).toBe('$999,999.99');
  });

  it('respects a custom compact threshold', () => {
    expect(formatUsd(12_345, { compactThreshold: 10_000 })).toBe('$12.35K');
  });

  it('shows a floor marker for tiny non-zero values', () => {
    expect(formatUsd(0.0004)).toBe('<$0.01');
    expect(formatUsd(-0.0004)).toBe('>-$0.01');
    expect(formatUsd('1e-12')).toBe('<$0.01');
  });

  it('formats numeric strings exactly', () => {
    // As a float, 1.005 is 1.00499999... and would round down to $1.00.
    expect(formatUsd('1.005')).toBe('$1.01');
    expect(formatUsd('999999.995')).toBe('$1,000,000.00');
  });

  it('uses locale formatting', () => {
    expect(formatUsd(1234.5, { locale: 'de-DE' })).toBe('1.234,50\u00a0$');
  });

  it('rejects non-finite values', () => {
    expect(() => formatUsd(Number.NaN)).toThrow(RangeError);
    expect(() => formatUsd(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});
