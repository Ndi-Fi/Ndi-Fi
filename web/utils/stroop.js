const DECIMALS = 7;
const SCALE = 10n ** BigInt(DECIMALS);

/**
 * Normalize an i128 stroop value (BigInt, string, or number) into a BigInt.
 * Throws on invalid input.
 *
 * @param {bigint|string|number} value
 * @returns {bigint}
 */
function toStroops(value) {
  if (typeof value === 'bigint') {
    return value;
  }

  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('Amount must be a finite number');
    }
    if (!Number.isInteger(value)) {
      throw new TypeError('Stroop amount must be an integer');
    }
    return BigInt(value);
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') {
      return 0n;
    }
    if (!/^[+-]?\d+$/.test(trimmed)) {
      throw new TypeError(`Invalid stroop amount: ${value}`);
    }
    return BigInt(trimmed);
  }

  throw new TypeError('Unsupported stroop amount type');
}

/**
 * Format an i128 stroop amount as a 7-decimal string without float rounding.
 *
 * @param {bigint|string|number} value - amount in stroops
 * @returns {string} decimal string, e.g. "-123.4500000"
 */
export function formatAmount(value) {
  const stroops = toStroops(value);
  const negative = stroops < 0n;
  const abs = negative ? -stroops : stroops;

  const whole = abs / SCALE;
  const fraction = abs % SCALE;

  const fractionStr = fraction.toString().padStart(DECIMALS, '0');
  const sign = negative ? '-' : '';

  return `${sign}${whole.toString()}.${fractionStr}`;
}

/**
 * Parse a decimal amount string into BigInt stroops (7 decimals).
 * Handles negatives, empty input, and values above Number.MAX_SAFE_INTEGER.
 * Extra fractional digits beyond 7 are rejected to avoid silent rounding.
 *
 * @param {string} value - decimal string, e.g. "123.45"
 * @returns {bigint} amount in stroops
 */
export function parseAmount(value) {
  if (value === null || value === undefined) {
    return 0n;
  }

  if (typeof value !== 'string') {
    throw new TypeError('Amount must be a string');
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    return 0n;
  }

  const match = /^([+-])?(\d*)(?:\.(\d*))?$/.exec(trimmed);
  if (!match) {
    throw new TypeError(`Invalid amount: ${value}`);
  }

  const [, sign, wholePart = '', fractionPart = ''] = match;

  if (wholePart === '' && fractionPart === '') {
    throw new TypeError(`Invalid amount: ${value}`);
  }

  if (fractionPart.length > DECIMALS) {
    throw new RangeError(
      `Amount has more than ${DECIMALS} decimal places: ${value}`
    );
  }

  const whole = wholePart === '' ? 0n : BigInt(wholePart);
  const fraction = fractionPart === ''
    ? 0n
    : BigInt(fractionPart.padEnd(DECIMALS, '0'));

  const stroops = whole * SCALE + fraction;

  return sign === '-' ? -stroops : stroops;
}

export default { formatAmount, parseAmount };
```

File: web/utils/stroop.test.js

```js
import { describe, it, expect } from 'vitest';
import { formatAmount, parseAmount } from './stroop.js';

describe('formatAmount', () => {
  it('formats zero', () => {
    expect(formatAmount(0n)).toBe('0.0000000');
    expect(formatAmount('0')).toBe('0.0000000');
  });

  it('formats whole and fractional stroops', () => {
    expect(formatAmount(10_000_000n)).toBe('1.0000000');
    expect(formatAmount(12_345_678n)).toBe('1.2345678');
    expect(formatAmount(1n)).toBe('0.0000001');
  });

  it('pads fractional part to 7 decimals', () => {
    expect(formatAmount(1_500_000n)).toBe('0.1500000');
    expect(formatAmount(100_000n)).toBe('0.0100000');
  });

  it('handles negatives', () => {
    expect(formatAmount(-1n)).toBe('-0.0000001');
    expect(formatAmount(-12_345_678n)).toBe('-1.2345678');
    expect(formatAmount('-10000000')).toBe('-1.0000000');
  });

  it('handles values above Number.MAX_SAFE_INTEGER without float rounding', () => {
    const big = 9_007_199_254_740_993n; // MAX_SAFE_INTEGER + 2
    expect(formatAmount(big)).toBe('900719925.4740993');

    const huge = 123_456_789_012_345_678_901_234_567n;
    expect(formatAmount(huge)).toBe('12345678901234567890.1234567');
  });

  it('accepts string input', () => {
    expect(formatAmount('12345678901234567890')).toBe(
      '1234567890.1234567'
    );
  });

  it('rejects non-integer numbers', () => {
    expect(() => formatAmount(1.5)).toThrow();
  });
});

describe('parseAmount', () => {
  it('parses empty input as zero', () => {
    expect(parseAmount('')).toBe(0n);
    expect(parseAmount('   ')).toBe(0n);
    expect(parseAmount(null)).toBe(0n);
    expect(parseAmount(undefined)).toBe(0n);
  });

  it('parses whole and fractional amounts', () => {
    expect(parseAmount('1')).toBe(10_000_000n);
    expect(parseAmount('1.2345678')).toBe(12_345_678n);
    expect(parseAmount('0.0000001')).toBe(1n);
    expect(parseAmount('.5')).toBe(5_000_000n);
    expect(parseAmount('5.')).toBe(50_000_000n);
  });

  it('handles negatives', () => {
    expect(parseAmount('-1.2345678')).toBe(-12_345_678n);
    expect(parseAmount('-0.0000001')).toBe(-1n);
  });

  it('handles values above Number.MAX_SAFE_INTEGER', () => {
    expect(parseAmount('900719925.4740993')).toBe(9_007_199_254_740_993n);
    expect(parseAmount('12345678901234567890.1234567')).toBe(
      123_456_789_012_345_678_901_234_567n
    );
  });

  it('rejects more than 7 decimal places instead of rounding', () => {
    expect(() => parseAmount('1.23456789')).toThrow(RangeError);
  });

  it('rejects invalid input', () => {
    expect(() => parseAmount('abc')).toThrow();
    expect(() => parseAmount('1.2.3')).toThrow();
    expect(() => parseAmount('.')).toThrow();
  });

  it('round-trips with formatAmount', () => {
    const values = [
      0n,
      1n,
      -1n,
      12_345_678n,
      -12_345_678n,
      9_007_199_254_740_993n,
      123_456_789_012_345_678_901_234_567n,
    ];
    for (const v of values) {
      expect(parseAmount(formatAmount(v))).toBe(v);
    }
  });
});