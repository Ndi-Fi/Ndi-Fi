/**
 * Pure helpers behind <ndi-deposit-form> and <ndi-borrow-form>: amount
 * parsing/validation and health-factor maths. No DOM, so they are easy to
 * reuse and test.
 */

const DECIMAL = /^(\d+)?(?:\.(\d*))?$/;

/** Floors `value` to `decimals` places (never rounds up past a limit). */
export function floorTo(value, decimals) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  const factor = 10 ** decimals;
  return Math.floor(value * factor + 1e-9) / factor;
}

/** Formats a number for display without trailing zeros. */
export function formatAmount(value, decimals = 7) {
  if (!Number.isFinite(value)) return '∞';
  return floorTo(value, decimals).toLocaleString('en-US', { maximumFractionDigits: decimals });
}

/**
 * Validates a user-typed amount.
 *
 * @param {string} text
 * @param {{ decimals?: number, max?: number, token?: string, maxLabel?: string }} [options]
 * @returns {{ ok: true, value: string, amount: number } | { ok: false, error: string }}
 */
export function parseAmount(text, { decimals = 7, max = Infinity, token = '', maxLabel = 'balance' } = {}) {
  const raw = String(text ?? '').trim().replace(/,/g, '');
  if (!raw) return { ok: false, error: 'Enter an amount.' };
  const match = DECIMAL.exec(raw);
  if (!match || raw === '.') return { ok: false, error: 'Enter a valid number, for example 10.5.' };
  if ((match[2] ?? '').length > decimals) {
    return { ok: false, error: `Use at most ${decimals} decimal places.` };
  }
  const amount = Number(raw);
  if (!(amount > 0)) return { ok: false, error: 'Enter an amount greater than 0.' };
  if (amount > max) {
    const unit = token ? ` ${token}` : '';
    return { ok: false, error: `That is more than your ${maxLabel} of ${formatAmount(max, decimals)}${unit}.` };
  }
  return { ok: true, value: raw, amount };
}

/**
 * Health factor = collateral value × liquidation threshold ÷ debt value.
 * Infinity when there is no debt. Below 1 the position can be liquidated.
 */
export function healthFactor({ collateralValue, debtValue, liquidationThreshold }) {
  if (!(debtValue > 0)) return Infinity;
  return (collateralValue * liquidationThreshold) / debtValue;
}

/**
 * Largest amount (in tokens) that keeps the health factor at or above
 * `minHealthFactor`.
 */
export function maxBorrowable({ collateralValue, debtValue, liquidationThreshold, price, minHealthFactor, decimals = 7 }) {
  if (!(price > 0) || !(minHealthFactor > 0)) return 0;
  const capacity = (collateralValue * liquidationThreshold) / minHealthFactor - debtValue;
  return floorTo(capacity / price, decimals);
}
