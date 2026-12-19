import assert from 'node:assert/strict';
import test from 'node:test';

import {
  decodeHealthFactor,
  estimateHealthFactor,
  computeLiquidationPrice,
  isBorrowEnabled,
  validateBorrowForm,
  formatHealthFactor,
  translateBorrowError,
  DEFAULT_COLLATERAL_TOKENS,
  MIN_SAFE_HEALTH_FACTOR,
  HEALTH_FACTOR_SCALE,
} from './borrow-config.js';

// ── DEFAULT_COLLATERAL_TOKENS ─────────────────────────────────────────────────

test('DEFAULT_COLLATERAL_TOKENS is non-empty and frozen', () => {
  assert.ok(DEFAULT_COLLATERAL_TOKENS.length > 0);
  assert.ok(Object.isFrozen(DEFAULT_COLLATERAL_TOKENS));
  for (const t of DEFAULT_COLLATERAL_TOKENS) {
    assert.ok(typeof t.symbol === 'string');
    assert.ok(typeof t.label === 'string');
    assert.ok(typeof t.decimals === 'number');
  }
});

// ── decodeHealthFactor ────────────────────────────────────────────────────────

test('decodeHealthFactor converts 1e18 bigint to 1.0', () => {
  assert.equal(decodeHealthFactor(HEALTH_FACTOR_SCALE), 1.0);
});

test('decodeHealthFactor returns null for null/undefined/non-bigint', () => {
  assert.equal(decodeHealthFactor(null), null);
  assert.equal(decodeHealthFactor(undefined), null);
  assert.equal(decodeHealthFactor(1.5), null);
  assert.equal(decodeHealthFactor('1'), null);
});

test('decodeHealthFactor converts 1.5 × 1e18 to 1.5', () => {
  assert.ok(Math.abs(decodeHealthFactor(15n * 10n ** 17n) - 1.5) < 1e-9);
});

// ── estimateHealthFactor ──────────────────────────────────────────────────────

test('estimateHealthFactor returns correct value', () => {
  // collateral 1000 USD × 0.8 LT / 500 USD debt = 1.6
  const hf = estimateHealthFactor({
    collateralValue: 1000,
    debtValue: 500,
    liquidationThreshold: 0.8,
  });
  assert.ok(Math.abs(hf - 1.6) < 1e-9, `expected 1.6, got ${hf}`);
});

test('estimateHealthFactor returns null for zero or negative debt', () => {
  assert.equal(estimateHealthFactor({ collateralValue: 1000, debtValue: 0, liquidationThreshold: 0.8 }), null);
  assert.equal(estimateHealthFactor({ collateralValue: 1000, debtValue: -1, liquidationThreshold: 0.8 }), null);
});

test('estimateHealthFactor returns null for invalid inputs', () => {
  assert.equal(estimateHealthFactor({ collateralValue: NaN, debtValue: 100, liquidationThreshold: 0.8 }), null);
  assert.equal(estimateHealthFactor({ collateralValue: 1000, debtValue: 100, liquidationThreshold: 0 }), null);
});

// ── computeLiquidationPrice ───────────────────────────────────────────────────

test('computeLiquidationPrice returns correct value', () => {
  // debt 400 USD / (2 ETH × 0.8 LT) = 250
  const lp = computeLiquidationPrice({
    debtValue: 400,
    collateralAmount: 2,
    liquidationThreshold: 0.8,
  });
  assert.ok(Math.abs(lp - 250) < 1e-9, `expected 250, got ${lp}`);
});

test('computeLiquidationPrice returns null for zero collateral', () => {
  assert.equal(
    computeLiquidationPrice({ debtValue: 400, collateralAmount: 0, liquidationThreshold: 0.8 }),
    null,
  );
});

// ── isBorrowEnabled ───────────────────────────────────────────────────────────

test('isBorrowEnabled returns true when health factor is safely above threshold', () => {
  assert.equal(isBorrowEnabled({ healthFactor: 2.0, borrowAmount: '100', collateralAmount: '1' }), true);
});

test('isBorrowEnabled returns false when health factor is at or below the minimum', () => {
  assert.equal(isBorrowEnabled({ healthFactor: MIN_SAFE_HEALTH_FACTOR, borrowAmount: '100', collateralAmount: '1' }), false);
  assert.equal(isBorrowEnabled({ healthFactor: 1.0, borrowAmount: '100', collateralAmount: '1' }), false);
});

test('isBorrowEnabled returns false when healthFactor is null', () => {
  assert.equal(isBorrowEnabled({ healthFactor: null, borrowAmount: '100', collateralAmount: '1' }), false);
});

test('isBorrowEnabled returns false for zero or missing amounts', () => {
  assert.equal(isBorrowEnabled({ healthFactor: 2.0, borrowAmount: '0', collateralAmount: '1' }), false);
  assert.equal(isBorrowEnabled({ healthFactor: 2.0, borrowAmount: '100', collateralAmount: '0' }), false);
  assert.equal(isBorrowEnabled({ healthFactor: 2.0, borrowAmount: '', collateralAmount: '1' }), false);
});

// ── validateBorrowForm ────────────────────────────────────────────────────────

test('validateBorrowForm passes for a valid submission', () => {
  const { valid, error } = validateBorrowForm({
    collateralSymbol: DEFAULT_COLLATERAL_TOKENS[0].symbol,
    collateralAmount: '2',
    borrowAmount: '100',
    healthFactor: 2.5,
  });
  assert.equal(valid, true);
  assert.equal(error, '');
});

test('validateBorrowForm fails for unknown collateral symbol', () => {
  const { valid, error } = validateBorrowForm({
    collateralSymbol: 'SHIB',
    collateralAmount: '100',
    borrowAmount: '50',
    healthFactor: 2.0,
  });
  assert.equal(valid, false);
  assert.match(error, /Select a collateral token/i);
});

test('validateBorrowForm fails for zero collateral amount', () => {
  const { valid } = validateBorrowForm({
    collateralSymbol: DEFAULT_COLLATERAL_TOKENS[0].symbol,
    collateralAmount: '0',
    borrowAmount: '100',
    healthFactor: 2.0,
  });
  assert.equal(valid, false);
});

test('validateBorrowForm fails for zero borrow amount', () => {
  const { valid } = validateBorrowForm({
    collateralSymbol: DEFAULT_COLLATERAL_TOKENS[0].symbol,
    collateralAmount: '1',
    borrowAmount: '0',
    healthFactor: 2.0,
  });
  assert.equal(valid, false);
});

test('validateBorrowForm fails when health factor is too low', () => {
  const { valid, error } = validateBorrowForm({
    collateralSymbol: DEFAULT_COLLATERAL_TOKENS[0].symbol,
    collateralAmount: '1',
    borrowAmount: '1000',
    healthFactor: 1.0,
  });
  assert.equal(valid, false);
  assert.match(error, /Health factor is too low/i);
});

// ── formatHealthFactor ────────────────────────────────────────────────────────

test('formatHealthFactor formats normal values to 2 dp', () => {
  assert.equal(formatHealthFactor(1.5678), '1.57');
  assert.equal(formatHealthFactor(2.0), '2.00');
});

test('formatHealthFactor returns "— " for null', () => {
  assert.equal(formatHealthFactor(null), '—');
});

test('formatHealthFactor caps display at "> 100"', () => {
  assert.equal(formatHealthFactor(200), '> 100');
});

// ── translateBorrowError ──────────────────────────────────────────────────────

test('translateBorrowError maps known patterns', () => {
  assert.match(translateBorrowError('health factor violated'), /undercollateral/i);
  assert.match(translateBorrowError('not approved to borrow'), /not approved/i);
  assert.match(translateBorrowError('insufficient liquidity'), /insufficient liquidity/i);
  assert.match(translateBorrowError('paused'), /paused/i);
  assert.match(translateBorrowError('zero'), /greater than zero/i);
  assert.match(translateBorrowError('user rejected'), /rejected/i);
});

test('translateBorrowError handles null/undefined', () => {
  assert.match(translateBorrowError(null), /unknown error/i);
  assert.match(translateBorrowError(undefined), /unknown error/i);
  assert.match(translateBorrowError(''), /unknown error/i);
});

test('translateBorrowError falls back to raw message for unknown reverts', () => {
  assert.match(translateBorrowError('some obscure error'), /Borrow failed/i);
});
