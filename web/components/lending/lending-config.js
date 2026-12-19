/**
 * Configuration and pure logic for the Lending deposit/withdraw screen.
 *
 * Issue #94 — Implement the Lending deposit/withdraw UI against NdiFiVault
 */

export const LENDING_ACTIONS = Object.freeze({ DEPOSIT: 'deposit', WITHDRAW: 'withdraw' });

/** Default slippage tolerance in basis points (0.5 %). */
export const DEFAULT_SLIPPAGE_BPS = 50;

/** Maximum slippage the UI accepts (10 %). */
export const MAX_SLIPPAGE_BPS = 1000;

/** Minimum non-zero amount allowed (expressed as a string). */
export const MIN_AMOUNT = '0';

/**
 * Parse a user-supplied amount string into a positive-finite number.
 * Returns `null` when the value is blank or cannot be parsed as a valid amount.
 *
 * @param {string} raw
 * @returns {number | null}
 */
export function parseAmount(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return n;
}

/**
 * Compute the minimum acceptable output for a deposit/withdraw taking slippage
 * into account.  Slippage is expressed in basis points (1 bps = 0.01 %).
 *
 * @param {number} amount   The expected output amount.
 * @param {number} bps      Slippage tolerance in basis points.
 * @returns {number}        The minimum acceptable amount.
 */
export function applySlippage(amount, bps) {
  if (!Number.isFinite(amount) || amount < 0) return 0;
  const tolerance = Math.max(0, Math.min(bps, MAX_SLIPPAGE_BPS));
  return amount * (1 - tolerance / 10_000);
}

/**
 * Map a contract revert message or error code to a user-readable string.
 *
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function translateRevertError(raw) {
  if (!raw) return 'An unknown error occurred.';
  const msg = String(raw).toLowerCase();

  if (msg.includes('insufficient') || msg.includes('exceeds balance')) {
    return 'Insufficient balance for this transaction.';
  }
  if (msg.includes('slippage') || msg.includes('min shares') || msg.includes('min assets')) {
    return 'Slippage tolerance exceeded. Try increasing slippage or reducing the amount.';
  }
  if (msg.includes('paused')) {
    return 'The vault is currently paused. Please try again later.';
  }
  if (msg.includes('zero')) {
    return 'Amount must be greater than zero.';
  }
  if (msg.includes('user rejected') || msg.includes('denied')) {
    return 'Transaction was rejected in your wallet.';
  }
  return `Transaction failed: ${raw}`;
}

/**
 * Validate a lending form submission.
 *
 * @param {{ action: string, amount: string, slippageBps: number }} params
 * @returns {{ valid: boolean, error: string }}
 */
export function validateLendingForm({ action, amount, slippageBps }) {
  if (!Object.values(LENDING_ACTIONS).includes(action)) {
    return { valid: false, error: 'Invalid action.' };
  }
  const parsed = parseAmount(amount);
  if (parsed === null) {
    return { valid: false, error: 'Enter a valid amount greater than zero.' };
  }
  if (!Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) {
    return { valid: false, error: `Slippage must be between 0 and ${MAX_SLIPPAGE_BPS / 100}%.` };
  }
  return { valid: true, error: '' };
}

/**
 * Build the display string for a share price.
 *
 * @param {bigint | null | undefined} totalAssets  Total assets in the vault (wei).
 * @param {bigint | null | undefined} totalSupply  Total vault share supply.
 * @param {number} decimals                         Token decimals (default 18).
 * @returns {string}
 */
export function formatSharePrice(totalAssets, totalSupply, decimals = 18) {
  if (
    totalAssets == null ||
    totalSupply == null ||
    typeof totalAssets !== 'bigint' ||
    typeof totalSupply !== 'bigint' ||
    totalSupply === 0n
  ) {
    return '—';
  }
  const scale = 10n ** BigInt(decimals);
  const price = Number((totalAssets * scale) / totalSupply) / Number(scale);
  return price.toFixed(6);
}
