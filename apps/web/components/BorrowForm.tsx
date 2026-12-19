'use client';

/**
 * BorrowForm — borrow UI for NdiFiLending.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 *
 * Acceptance criteria:
 * - Select collateral token, input collateral and borrow amounts
 * - Show implied health factor and liquidation price
 * - Calls borrow and displays origination fee and resulting loan
 * - Disables submit when health factor is below SAFE_HEALTH_FACTOR
 */

import React, { useState, useId, useMemo } from 'react';
import { useAccount } from 'wagmi';
import { parseUnits, formatUnits } from 'viem';
import { useBorrow, useAccountData, computeLiquidationPrice, SAFE_HEALTH_FACTOR } from '../hooks/useBorrow';

/** Supported collateral tokens shown in the selector. */
const COLLATERAL_OPTIONS = [
  { symbol: 'WETH', decimals: 18 },
  { symbol: 'WBTC', decimals: 8 },
  { symbol: 'USDC', decimals: 6 },
] as const;

/** Origination fee in basis points (0.1%). Matches NdiFiLending default. */
const ORIGINATION_FEE_BPS = 10;

export interface BorrowFormProps {
  /** Deployed NdiFiLending contract address. */
  lendingAddress: `0x${string}`;
  /** Collateral token addresses keyed by symbol. */
  collateralAddresses: Record<string, `0x${string}`>;
  /** Lending asset decimals (default 18). */
  lendingDecimals?: number;
  /** Lending asset ticker (e.g. "USDC"). */
  lendingSymbol?: string;
}

/** Map revert messages to user-friendly text. */
function translateError(err: Error | null): string | null {
  if (!err) return null;
  const msg = err.message ?? '';
  if (msg.includes('NotApprovedBorrower') || msg.includes('not approved'))
    return 'Your address is not an approved borrower on this lending pool.';
  if (msg.includes('InsufficientCollateral') || msg.includes('health factor'))
    return 'Insufficient collateral — increase the collateral amount or reduce the borrow.';
  if (msg.includes('user rejected') || msg.includes('User denied'))
    return 'Transaction rejected in wallet.';
  return `Transaction failed: ${msg.slice(0, 120)}`;
}

export function BorrowForm({
  lendingAddress,
  collateralAddresses,
  lendingDecimals = 18,
  lendingSymbol = 'tokens',
}: BorrowFormProps) {
  const amountId = useId();
  const borrowId = useId();
  const collateralId = useId();

  const [collateralSymbol, setCollateralSymbol] = useState<string>(COLLATERAL_OPTIONS[0].symbol);
  const [collateralRaw, setCollateralRaw] = useState('');
  const [borrowRaw, setBorrowRaw] = useState('');

  const { address: account } = useAccount();
  const borrow = useBorrow();
  const accountData = useAccountData(lendingAddress, account);

  const selectedOption =
    COLLATERAL_OPTIONS.find((o) => o.symbol === collateralSymbol) ?? COLLATERAL_OPTIONS[0];

  const collateralAddress = collateralAddresses[collateralSymbol];

  const parsedCollateral = useMemo(() => {
    try {
      return collateralRaw ? parseUnits(collateralRaw, selectedOption.decimals) : null;
    } catch {
      return null;
    }
  }, [collateralRaw, selectedOption.decimals]);

  const parsedBorrow = useMemo(() => {
    try {
      return borrowRaw ? parseUnits(borrowRaw, lendingDecimals) : null;
    } catch {
      return null;
    }
  }, [borrowRaw, lendingDecimals]);

  /** Crude implied health factor based on the user's typed amounts (pre-tx). */
  const impliedHealthFactor = useMemo(() => {
    const c = Number(collateralRaw);
    const b = Number(borrowRaw);
    if (!c || !b || b <= 0) return null;
    // Assumes 1:1 USD pricing for preview purposes; real value comes from on-chain.
    return (c * 0.8) / b;
  }, [collateralRaw, borrowRaw]);

  const liquidationPrice = useMemo(() => {
    const c = Number(collateralRaw);
    const b = Number(borrowRaw);
    if (!c || !b) return null;
    return computeLiquidationPrice(c, b);
  }, [collateralRaw, borrowRaw]);

  const originationFee = useMemo(() => {
    if (!parsedBorrow) return null;
    return (parsedBorrow * BigInt(ORIGINATION_FEE_BPS)) / 10_000n;
  }, [parsedBorrow]);

  const isSafeToSubmit =
    impliedHealthFactor !== null && impliedHealthFactor >= SAFE_HEALTH_FACTOR;

  const isValid =
    parsedCollateral !== null &&
    parsedCollateral > 0n &&
    parsedBorrow !== null &&
    parsedBorrow > 0n &&
    !!collateralAddress &&
    isSafeToSubmit &&
    !!account &&
    !borrow.isPending;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || !account || !parsedBorrow || !collateralAddress) return;
    borrow.write({
      address: lendingAddress,
      args: [collateralAddress, parsedBorrow, account],
    });
  };

  const userError = translateError(borrow.error);

  return (
    <section aria-label="Borrow from NdiFiLending">
      <h2>Borrow</h2>

      {/* Current position */}
      {accountData && (
        <dl aria-label="Current position">
          <dt>Total collateral</dt>
          <dd data-testid="total-collateral">
            {formatUnits(accountData.totalCollateral, lendingDecimals)}
          </dd>
          <dt>Total debt</dt>
          <dd data-testid="total-debt">
            {formatUnits(accountData.totalDebt, lendingDecimals)}
          </dd>
          <dt>Health factor</dt>
          <dd
            data-testid="health-factor"
            aria-label={`Health factor ${accountData.healthFactorFloat.toFixed(2)}`}
          >
            {accountData.healthFactorFloat.toFixed(2)}
            {!accountData.isSafe && (
              <span role="alert" aria-live="assertive">
                {' '}⚠️ Below safe threshold
              </span>
            )}
          </dd>
        </dl>
      )}

      <form onSubmit={handleSubmit} noValidate>
        {/* Collateral token selector */}
        <div>
          <label htmlFor={collateralId}>Collateral token</label>
          <select
            id={collateralId}
            value={collateralSymbol}
            onChange={(e) => setCollateralSymbol(e.target.value)}
            disabled={borrow.isPending}
          >
            {COLLATERAL_OPTIONS.map((o) => (
              <option key={o.symbol} value={o.symbol}>
                {o.symbol}
              </option>
            ))}
          </select>
        </div>

        {/* Collateral amount */}
        <div>
          <label htmlFor={amountId}>Collateral amount ({collateralSymbol})</label>
          <input
            id={amountId}
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            placeholder="0.00"
            value={collateralRaw}
            onChange={(e) => setCollateralRaw(e.target.value)}
            disabled={borrow.isPending}
          />
        </div>

        {/* Borrow amount */}
        <div>
          <label htmlFor={borrowId}>Borrow amount ({lendingSymbol})</label>
          <input
            id={borrowId}
            type="number"
            min="0"
            step="any"
            inputMode="decimal"
            placeholder="0.00"
            value={borrowRaw}
            onChange={(e) => setBorrowRaw(e.target.value)}
            disabled={borrow.isPending}
          />
        </div>

        {/* Preview metrics */}
        {(impliedHealthFactor !== null || liquidationPrice !== null) && (
          <dl aria-label="Borrow preview">
            {impliedHealthFactor !== null && (
              <>
                <dt>Implied health factor</dt>
                <dd
                  data-testid="implied-health-factor"
                  style={{ color: isSafeToSubmit ? 'inherit' : 'red' }}
                >
                  {impliedHealthFactor.toFixed(2)}
                  {!isSafeToSubmit && (
                    <span role="alert"> ⚠️ Below safe level ({SAFE_HEALTH_FACTOR})</span>
                  )}
                </dd>
              </>
            )}
            {liquidationPrice !== null && (
              <>
                <dt>Liquidation price</dt>
                <dd data-testid="liquidation-price">${liquidationPrice.toFixed(4)}</dd>
              </>
            )}
            {originationFee !== null && (
              <>
                <dt>Origination fee ({ORIGINATION_FEE_BPS / 100}%)</dt>
                <dd data-testid="origination-fee">
                  {formatUnits(originationFee, lendingDecimals)} {lendingSymbol}
                </dd>
              </>
            )}
          </dl>
        )}

        {/* Error */}
        {userError && (
          <p role="alert" aria-live="assertive" data-testid="borrow-error">
            {userError}
          </p>
        )}

        {/* Success */}
        {borrow.isSuccess && (
          <p role="status" aria-live="polite" data-testid="borrow-success">
            Borrow confirmed.{' '}
            {borrow.txHash && (
              <a
                href={`https://etherscan.io/tx/${borrow.txHash}`}
                target="_blank"
                rel="noreferrer"
              >
                View on Etherscan
              </a>
            )}
          </p>
        )}

        <button
          type="submit"
          disabled={!isValid}
          aria-busy={borrow.isPending}
          aria-disabled={!isSafeToSubmit}
        >
          {borrow.isPending ? 'Borrowing…' : 'Borrow'}
        </button>

        {!isSafeToSubmit && impliedHealthFactor !== null && (
          <p role="note" data-testid="hf-warning">
            Health factor too low. Increase collateral or reduce borrow amount.
          </p>
        )}
      </form>
    </section>
  );
}

export default BorrowForm;
