/**
 * Unit tests for useBorrow helpers.
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 */

import { describe, it, expect } from 'vitest';
import { computeLiquidationPrice, SAFE_HEALTH_FACTOR } from './useBorrow';

describe('SAFE_HEALTH_FACTOR', () => {
  it('is at least 1.0', () => {
    expect(SAFE_HEALTH_FACTOR).toBeGreaterThanOrEqual(1.0);
  });
});

describe('computeLiquidationPrice', () => {
  it('computes the correct liquidation price', () => {
    // 1000 USD collateral, 500 USD borrow, 80% threshold
    // liqPrice = 500 / (1000 * 0.8) = 0.625
    const price = computeLiquidationPrice(1000, 500, 0.8);
    expect(price).toBeCloseTo(0.625, 6);
  });

  it('returns null when collateral is zero', () => {
    expect(computeLiquidationPrice(0, 100)).toBeNull();
  });

  it('returns null when threshold is zero', () => {
    expect(computeLiquidationPrice(1000, 100, 0)).toBeNull();
  });

  it('uses 0.8 as the default threshold', () => {
    const explicit = computeLiquidationPrice(2000, 400, 0.8);
    const withDefault = computeLiquidationPrice(2000, 400);
    expect(withDefault).toBeCloseTo(explicit!, 10);
  });

  it('scales linearly with borrow amount', () => {
    const p1 = computeLiquidationPrice(1000, 100)!;
    const p2 = computeLiquidationPrice(1000, 200)!;
    expect(p2).toBeCloseTo(p1 * 2, 10);
  });

  it('scales inversely with collateral amount', () => {
    const p1 = computeLiquidationPrice(1000, 500)!;
    const p2 = computeLiquidationPrice(2000, 500)!;
    expect(p2).toBeCloseTo(p1 / 2, 10);
  });
});
