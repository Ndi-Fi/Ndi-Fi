/**
 * Configuration and pure logic for the Borrow screen.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 */

/** Health factor at or below which the submit button is disabled. */
export const MIN_SAFE_HEALTH_FACTOR = 1.1;

/**
 * Scale used by the contract when encoding health factors as fixed-point
 * integers (1e18 = health factor 1.0).
 */
export const HEALTH_FACTOR_SCALE = 10n ** 18n;

/**
 * Map a contract-encoded health factor (uint256, 1e18 = 1.0) to a JS number.
 *
 * @param {bigint | null | undefined} raw
 * @returns {number | null}  Decoded health factor or null when unavailable.
 */
export function decodeHealthFactor(raw) {
  if (raw == null || typeof raw !== 'bigint') return null;
  return Number(raw) / 1e18;
}

/**
 * Compute an *estimated* health factor given position sizes and a price.
 *
 * healthFactor = (collateralValue × liquidationThreshold) / debtValue
 *
 * Both collateral and debt are expressed in the same unit (e.g. USD-equivalent).
 *
 * @param {{ collateralValue: number, debtValue: number, liquidationThreshold: number }} params
 * @returns {number | null}  Estimated health factor or null when inputs are invalid.
 */
export function estimateHealthFactor({ collateralValue, debtValue, liquidationThreshold }) {
  if (
    !Number.isFinite(collateralValue) ||
    !Number.isFinite(debtValue) ||
    !Number.isFinite(liquidationThreshold) ||
    debtValue <= 0 ||
    collateralValue < 0 ||
    liquidationThreshold <= 0
  ) {
    return null;
  }
  return (collateralValue * liquidationThreshold) / debtValue;
}

/**
 * Compute the liquidation price of the collateral given the loan parameters.
 *
 * liquidationPrice = (debtValue) / (collateralAmount × liquidationThreshold)
 *
 * @param {{ debtValue: number, collateralAmount: number, liquidationThreshold: number }} params
 * @returns {number | null}
 */
export function computeLiquidationPrice({ debtValue, collateralAmount, liquidationThreshold }) {
  if (
    !Number.isFinite(debtValue) ||
    !Number.isFinite(collateralAmount) ||
    !Number.isFinite(liquidationThreshold) ||
    collateralAmount <= 0 ||
    liquidationThreshold <= 0 ||
    debtValue < 0
  ) {
    return null;
  }
  return debtValue / (collateralAmount * liquidationThreshold);
}

/**
 * Decide whether the borrow submit button should be enabled.
 *
 * @param {{ healthFactor: number | null, borrowAmount: string, collateralAmount: string }} params
 * @returns {boolean}
 */
export function isBorrowEnabled({ healthFactor, borrowAmount, collateralAmount }) {
  const borrow = Number(borrowAmount);
  const collateral = Number(collateralAmount);
  if (!Number.isFinite(borrow) || borrow <= 0) return false;
  if (!Number.isFinite(collateral) || collateral <= 0) return false;
  if (healthFactor === null) return false;
  return healthFactor > MIN_SAFE_HEALTH_FACTOR;
}

/**
 * Supported collateral token options.
 * In a real app this list would come from the contract registry.
 */
export const DEFAULT_COLLATERAL_TOKENS = Object.freeze([
  Object.freeze({ symbol: 'WETH', label: 'Wrapped Ether', decimals: 18 }),
  Object.freeze({ symbol: 'WBTC', label: 'Wrapped Bitcoin', decimals: 8 }),
  Object.freeze({ symbol: 'USDC', label: 'USD Coin', decimals: 6 }),
]);

/**
 * Validate a borrow form submission.
 *
 * @param {{ collateralSymbol: string, collateralAmount: string, borrowAmount: string, healthFactor: number | null }} params
 * @returns {{ valid: boolean, error: string }}
 */
export function validateBorrowForm({ collateralSymbol, collateralAmount, borrowAmount, healthFactor }) {
  const knownSymbols = DEFAULT_COLLATERAL_TOKENS.map((t) => t.symbol);
  if (!knownSymbols.includes(collateralSymbol)) {
    return { valid: false, error: 'Select a collateral token.' };
  }

  const collateral = Number(collateralAmount);
  if (!Number.isFinite(collateral) || collateral <= 0) {
    return { valid: false, error: 'Enter a valid collateral amount greater than zero.' };
  }

  const borrow = Number(borrowAmount);
  if (!Number.isFinite(borrow) || borrow <= 0) {
    return { valid: false, error: 'Enter a valid borrow amount greater than zero.' };
  }

  if (healthFactor !== null && healthFactor <= MIN_SAFE_HEALTH_FACTOR) {
    return {
      valid: false,
      error: `Health factor is too low (${healthFactor.toFixed(2)}). Increase collateral or reduce borrow amount.`,
    };
  }

  return { valid: true, error: '' };
}

/**
 * Format a health factor number for display.
 *
 * @param {number | null} hf
 * @returns {string}
 */
export function formatHealthFactor(hf) {
  if (hf === null || !Number.isFinite(hf)) return '—';
  if (hf >= 100) return '> 100';
  return hf.toFixed(2);
}

/**
 * Translate a borrow revert message to a user-readable string.
 *
 * @param {string | null | undefined} raw
 * @returns {string}
 */
export function translateBorrowError(raw) {
  if (!raw) return 'An unknown error occurred.';
  const msg = String(raw).toLowerCase();

  if (msg.includes('health') || msg.includes('undercollateral')) {
    return 'Position would be undercollateralized. Increase collateral or reduce borrow amount.';
  }
  if (msg.includes('not approved') || msg.includes('unauthorized')) {
    return 'Your address is not approved to borrow. Contact the protocol owner.';
  }
  if (msg.includes('insufficient liquidity') || msg.includes('insufficient funds')) {
    return 'The vault has insufficient liquidity for this borrow.';
  }
  if (msg.includes('paused')) {
    return 'Borrowing is currently paused. Please try again later.';
  }
  if (msg.includes('zero')) {
    return 'Borrow amount must be greater than zero.';
  }
  if (msg.includes('user rejected') || msg.includes('denied')) {
    return 'Transaction was rejected in your wallet.';
  }
  return `Borrow failed: ${raw}`;
}
