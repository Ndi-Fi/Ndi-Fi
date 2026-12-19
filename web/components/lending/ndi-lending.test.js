import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseAmount,
  applySlippage,
  translateRevertError,
  validateLendingForm,
  formatSharePrice,
  LENDING_ACTIONS,
  DEFAULT_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
} from './lending-config.js';

// ── LENDING_ACTIONS ───────────────────────────────────────────────────────────

test('LENDING_ACTIONS contains deposit and withdraw', () => {
  assert.equal(LENDING_ACTIONS.DEPOSIT, 'deposit');
  assert.equal(LENDING_ACTIONS.WITHDRAW, 'withdraw');
  assert.ok(Object.isFrozen(LENDING_ACTIONS));
});

// ── parseAmount ───────────────────────────────────────────────────────────────

test('parseAmount returns a positive number for valid input', () => {
  assert.equal(parseAmount('1'), 1);
  assert.equal(parseAmount('100.5'), 100.5);
  assert.equal(parseAmount('  42  '), 42);
});

test('parseAmount returns null for blank or invalid input', () => {
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('   '), null);
  assert.equal(parseAmount('0'), null);
  assert.equal(parseAmount('-5'), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount(null), null);
  assert.equal(parseAmount(undefined), null);
});

// ── applySlippage ─────────────────────────────────────────────────────────────

test('applySlippage reduces amount by the tolerance fraction', () => {
  // 0.5 % of 1000 is 5, so minimum is 995
  assert.equal(applySlippage(1000, 50), 995);
  // 1 % of 2000 is 20, so minimum is 1980
  assert.equal(applySlippage(2000, 100), 1980);
});

test('applySlippage clamps bps to 0–MAX_SLIPPAGE_BPS', () => {
  assert.equal(applySlippage(1000, -100), 1000); // negative bps → 0 bps tolerance
  // MAX_SLIPPAGE_BPS = 1000 (10 %), so 99999 is clamped to 1000:
  // 1000 × (1 - 1000/10000) = 1000 × 0.9 = 900
  assert.equal(applySlippage(1000, 99999), 900);
});

test('applySlippage returns 0 for non-finite amounts', () => {
  assert.equal(applySlippage(NaN, 50), 0);
  assert.equal(applySlippage(Infinity, 50), 0);
});

// ── translateRevertError ──────────────────────────────────────────────────────

test('translateRevertError maps known patterns to friendly messages', () => {
  assert.match(translateRevertError('insufficient balance'), /Insufficient balance/i);
  assert.match(translateRevertError('min shares violated'), /Slippage/i);
  assert.match(translateRevertError('paused'), /paused/i);
  assert.match(translateRevertError('zero'), /greater than zero/i);
  assert.match(translateRevertError('user rejected'), /rejected/i);
});

test('translateRevertError returns unknown error message for unrecognised revert', () => {
  const result = translateRevertError('some obscure revert');
  assert.match(result, /Transaction failed/i);
});

test('translateRevertError handles null/undefined gracefully', () => {
  assert.match(translateRevertError(null), /unknown error/i);
  assert.match(translateRevertError(undefined), /unknown error/i);
  assert.match(translateRevertError(''), /unknown error/i);
});

// ── validateLendingForm ───────────────────────────────────────────────────────

test('validateLendingForm passes for valid deposit input', () => {
  const { valid, error } = validateLendingForm({
    action: LENDING_ACTIONS.DEPOSIT,
    amount: '100',
    slippageBps: DEFAULT_SLIPPAGE_BPS,
  });
  assert.equal(valid, true);
  assert.equal(error, '');
});

test('validateLendingForm passes for valid withdraw input', () => {
  const { valid } = validateLendingForm({
    action: LENDING_ACTIONS.WITHDRAW,
    amount: '50.5',
    slippageBps: 100,
  });
  assert.equal(valid, true);
});

test('validateLendingForm fails for invalid action', () => {
  const { valid, error } = validateLendingForm({
    action: 'stake',
    amount: '10',
    slippageBps: 50,
  });
  assert.equal(valid, false);
  assert.match(error, /Invalid action/i);
});

test('validateLendingForm fails for zero or blank amount', () => {
  const cases = ['', '0', '-1', 'abc'];
  for (const amount of cases) {
    const { valid } = validateLendingForm({ action: 'deposit', amount, slippageBps: 50 });
    assert.equal(valid, false, `expected failure for amount "${amount}"`);
  }
});

test('validateLendingForm fails for out-of-range slippage', () => {
  const { valid } = validateLendingForm({
    action: 'deposit',
    amount: '10',
    slippageBps: MAX_SLIPPAGE_BPS + 1,
  });
  assert.equal(valid, false);
});

// ── formatSharePrice ──────────────────────────────────────────────────────────

test('formatSharePrice returns a numeric string for valid bigints', () => {
  // 1_000_000e18 assets / 1_000_000e18 shares = 1.000000
  const assets = 1_000_000n * 10n ** 18n;
  const supply = 1_000_000n * 10n ** 18n;
  assert.equal(formatSharePrice(assets, supply), '1.000000');
});

test('formatSharePrice handles share price > 1 (accrued yield)', () => {
  const assets = 1_050_000n * 10n ** 18n;
  const supply = 1_000_000n * 10n ** 18n;
  const price = formatSharePrice(assets, supply);
  assert.match(price, /^1\.05/);
});

test('formatSharePrice returns "—" when supply is zero', () => {
  assert.equal(formatSharePrice(1000n, 0n), '—');
});

test('formatSharePrice returns "—" for null inputs', () => {
  assert.equal(formatSharePrice(null, null), '—');
  assert.equal(formatSharePrice(undefined, undefined), '—');
});
