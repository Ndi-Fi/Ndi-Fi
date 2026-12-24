/**
 * Unit tests for lending-hooks.ts (issue #95).
 */

import { describe, it, expect } from 'vitest';
import { parseUnits } from 'viem';
import {
  computeLiquidationPrice,
  translateLendingError,
  MIN_SAFE_HEALTH_FACTOR,
} from './lending-hooks';

// ---------------------------------------------------------------------------
// computeLiquidationPrice
// ---------------------------------------------------------------------------

describe('computeLiquidationPrice', () => {
  it('returns null when collateral is undefined', () => {
    expect(
      computeLiquidationPrice({ collateralUsd: undefined, debtUsd: parseUnits('500', 18) }),
    ).toBeNull();
  });

  it('returns null when debt is zero', () => {
    expect(
      computeLiquidationPrice({ collateralUsd: parseUnits('1000', 18), debtUsd: 0n }),
    ).toBeNull();
  });

  it('computes the correct price with default threshold (80%)', () => {
    // collateral = $1000, debt = $500, threshold = 80%
    // liq price = 500 / (1000 * 0.8) = 0.625
    const price = computeLiquidationPrice({
      collateralUsd: parseUnits('1000', 18),
      debtUsd: parseUnits('500', 18),
    });
    expect(price).not.toBeNull();
    expect(price!).toBeCloseTo(0.625, 6);
  });

  it('uses a custom liquidation threshold', () => {
    // collateral = $1000, debt = $500, threshold = 50%
    // liq price = 500 / (1000 * 0.5) = 1.0
    const price = computeLiquidationPrice({
      collateralUsd: parseUnits('1000', 18),
      debtUsd: parseUnits('500', 18),
      liquidationThresholdPct: 50,
    });
    expect(price).toBeCloseTo(1.0, 6);
  });
});

// ---------------------------------------------------------------------------
// translateLendingError
// ---------------------------------------------------------------------------

describe('translateLendingError', () => {
  it('returns null for null input', () => {
    expect(translateLendingError(null)).toBeNull();
  });

  it('translates InsufficientCollateral', () => {
    const msg = translateLendingError(new Error('InsufficientCollateral'));
    expect(msg).toMatch(/collateral/i);
  });

  it('translates BorrowCapExceeded', () => {
    const msg = translateLendingError(new Error('BorrowCapExceeded'));
    expect(msg).toMatch(/cap/i);
  });

  it('translates NotApprovedBorrower', () => {
    const msg = translateLendingError(new Error('NotApprovedBorrower'));
    expect(msg).toMatch(/approved/i);
  });

  it('translates user rejected', () => {
    const msg = translateLendingError(new Error('User rejected the request'));
    expect(msg).toMatch(/rejected/i);
  });

  it('returns a generic message for unknown errors', () => {
    const msg = translateLendingError(new Error('some unknown revert'));
    expect(msg).toBeTruthy();
    expect(msg).toMatch(/failed/i);
  });
});

// ---------------------------------------------------------------------------
// MIN_SAFE_HEALTH_FACTOR constant
// ---------------------------------------------------------------------------

describe('MIN_SAFE_HEALTH_FACTOR', () => {
  it('is at least 1', () => {
    expect(MIN_SAFE_HEALTH_FACTOR).toBeGreaterThanOrEqual(1);
  });
});
