/**
 * Locale-aware formatting for token amounts and USD values.
 *
 * Token amounts are handled as integers in base units (e.g. wei) using bigint
 * arithmetic, so values never pass through a float and lose precision.
 */

export const DEFAULT_LOCALE = 'en-US';

export interface FormatTokenAmountOptions {
  /** BCP 47 locale used for grouping and decimal separators. */
  locale?: string;
  /** Most fraction digits to show. Defaults to 4. Extra digits are rounded half-up. */
  maxFractionDigits?: number;
  /** Fewest fraction digits to show (pads with zeros). Defaults to 0. */
  minFractionDigits?: number;
  /** Use compact notation (1.2K, 3.4M) for amounts of at least this many whole tokens. */
  compactThreshold?: bigint | number;
  /** Optional symbol appended after the amount, e.g. "NDI". */
  symbol?: string;
}

export interface FormatUsdOptions {
  locale?: string;
  /** Use compact notation ($1.2M) at or above this value. Defaults to 1,000,000. */
  compactThreshold?: number;
  /** Values below this (but not zero) are shown as "<$0.01". Defaults to 0.01. */
  minDisplay?: number;
}

/** A numeric string such as "1234.5", "-0.001" or "1e-9". */
type NumericString = `${number}`;

function assertDecimals(decimals: number): void {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
    throw new RangeError(`decimals must be an integer between 0 and 255, got ${decimals}`);
  }
}

function assertFractionDigits(name: string, digits: number): void {
  if (!Number.isInteger(digits) || digits < 0 || digits > 100) {
    throw new RangeError(`${name} must be an integer between 0 and 100, got ${digits}`);
  }
}

function toBigInt(value: bigint | string): bigint {
  if (typeof value === 'bigint') return value;
  const trimmed = value.trim();
  if (!/^-?\d+$/.test(trimmed)) {
    throw new TypeError(`Token amounts must be integer base units, got "${value}"`);
  }
  return BigInt(trimmed);
}

function decimalSeparator(locale: string): string {
  const part = new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === 'decimal');
  return part?.value ?? '.';
}

/**
 * Format an on-chain token amount (in base units) for display.
 *
 *   formatTokenAmount(1234567890000000000000n, 18)          // "1,234.5679"
 *   formatTokenAmount(1n, 18)                               // "<0.0001"
 *   formatTokenAmount(5_000_000n, 6, { symbol: 'USDC' })    // "5 USDC"
 */
export function formatTokenAmount(
  value: bigint | string,
  decimals: number,
  options: FormatTokenAmountOptions = {},
): string {
  assertDecimals(decimals);
  const {
    locale = DEFAULT_LOCALE,
    maxFractionDigits = 4,
    minFractionDigits = 0,
    compactThreshold,
    symbol,
  } = options;
  assertFractionDigits('maxFractionDigits', maxFractionDigits);
  assertFractionDigits('minFractionDigits', minFractionDigits);
  if (minFractionDigits > maxFractionDigits) {
    throw new RangeError('minFractionDigits cannot exceed maxFractionDigits');
  }

  const raw = toBigInt(value);
  const negative = raw < 0n;
  const abs = negative ? -raw : raw;
  const withSymbol = (s: string) => (symbol ? `${s} ${symbol}` : s);

  const base = 10n ** BigInt(decimals);
  let whole = abs / base;
  let fraction = abs % base;

  // Compact notation for large amounts (precision is intentionally reduced).
  if (compactThreshold !== undefined && whole >= BigInt(compactThreshold)) {
    const compact = new Intl.NumberFormat(locale, {
      notation: 'compact',
      maximumFractionDigits: 2,
    }).format(whole);
    return withSymbol(negative ? `-${compact}` : compact);
  }

  // Round the fraction to maxFractionDigits, half-up, carrying into `whole`.
  let digits = maxFractionDigits;
  if (decimals > digits) {
    const drop = 10n ** BigInt(decimals - digits);
    const rounded = (fraction + drop / 2n) / drop;
    const limit = 10n ** BigInt(digits);
    if (rounded >= limit) {
      whole += 1n;
      fraction = rounded - limit;
    } else {
      fraction = rounded;
    }
  } else {
    digits = decimals;
  }

  // Non-zero amounts too small to show at this precision.
  if (abs !== 0n && whole === 0n && fraction === 0n) {
    const smallest = digits === 0 ? '1' : `0${decimalSeparator(locale)}${'0'.repeat(digits - 1)}1`;
    return withSymbol(negative ? `>-${smallest}` : `<${smallest}`);
  }

  let fractionStr = digits > 0 ? fraction.toString().padStart(digits, '0') : '';
  fractionStr = fractionStr.replace(/0+$/, '');
  if (fractionStr.length < minFractionDigits) {
    fractionStr = fractionStr.padEnd(minFractionDigits, '0');
  }

  const wholeStr = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(whole);
  const body = fractionStr ? `${wholeStr}${decimalSeparator(locale)}${fractionStr}` : wholeStr;
  const isZero = whole === 0n && fraction === 0n;
  return withSymbol(negative && !isZero ? `-${body}` : body);
}

/**
 * Format a USD value. Large values use compact notation; tiny non-zero values
 * show as "<$0.01". Pass a numeric string to avoid float rounding on very
 * large or very precise inputs.
 *
 *   formatUsd(1234.5)        // "$1,234.50"
 *   formatUsd(12_345_678)    // "$12.35M"
 *   formatUsd(0.0004)        // "<$0.01"
 */
export function formatUsd(value: number | NumericString, options: FormatUsdOptions = {}): string {
  const { locale = DEFAULT_LOCALE, compactThreshold = 1_000_000, minDisplay = 0.01 } = options;
  const numeric = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(numeric)) {
    throw new RangeError(`USD value must be finite, got ${value}`);
  }

  const currency = (opts: Intl.NumberFormatOptions = {}) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', ...opts });

  const abs = Math.abs(numeric);
  if (abs !== 0 && abs < minDisplay) {
    const floor = currency({ maximumFractionDigits: 20 }).format(minDisplay);
    return numeric < 0 ? `>-${floor}` : `<${floor}`;
  }

  if (abs >= compactThreshold) {
    return currency({ notation: 'compact', maximumFractionDigits: 2 }).format(numeric);
  }

  // Intl accepts numeric strings as exact decimals (Intl.NumberFormat v3).
  return currency({ minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    value as unknown as number,
  );
}
