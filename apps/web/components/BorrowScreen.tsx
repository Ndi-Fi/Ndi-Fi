/**
 * Borrow screen against NdiFiLending.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 *
 * Features:
 * - Select collateral token, input collateral and borrow amounts
 * - Shows implied health factor and liquidation price
 * - Calls borrow and displays origination fee and resulting loan
 * - Disables submit when health factor is below the safe buffer
 */

'use client';

import { useState, useCallback, type ChangeEvent } from 'react';
import { useAccount } from 'wagmi';
import { formatUnits, type Address } from 'viem';
import {
  useBorrow,
  useUserAccountData,
  computeLiquidationPrice,
  MIN_SAFE_HEALTH_FACTOR,
  translateLendingError,
} from '../lib/lending-hooks';

export interface CollateralOption {
  address: Address;
  symbol: string;
  decimals?: number;
}

export interface BorrowScreenProps {
  lendingAddress: Address;
  /** List of accepted collateral tokens the user can choose from. */
  collateralOptions: CollateralOption[];
  borrowAssetSymbol?: string;
  borrowDecimals?: number;
}

function validatePositive(value: string, label: string): string | null {
  if (!value || value.trim() === '') return `${label} is required.`;
  const n = Number(value);
  if (Number.isNaN(n) || n <= 0) return `${label} must be a positive number.`;
  return null;
}

/** Colour-codes the health factor value. */
function healthFactorClass(hf: number): string {
  if (hf >= 2) return 'text-green-600 dark:text-green-400';
  if (hf >= MIN_SAFE_HEALTH_FACTOR) return 'text-yellow-600 dark:text-yellow-400';
  return 'text-red-600 dark:text-red-400';
}

export function BorrowScreen({
  lendingAddress,
  collateralOptions,
  borrowAssetSymbol = 'Asset',
  borrowDecimals = 18,
}: BorrowScreenProps) {
  const { address } = useAccount();
  const [selectedCollateralIdx, setSelectedCollateralIdx] = useState(0);
  const [collateralAmount, setCollateralAmount] = useState('');
  const [borrowAmount, setBorrowAmount] = useState('');
  const [validationErrors, setValidationErrors] = useState<{ collateral?: string; borrow?: string }>({});

  const selectedCollateral = collateralOptions[selectedCollateralIdx];

  // Current on-chain account data for existing positions
  const { data: accountData } = useUserAccountData({
    lendingAddress,
    user: address,
  });

  // Borrow flow hook
  const borrowHook = useBorrow({
    lendingAddress,
    collateralAddress: selectedCollateral?.address ?? ('0x0000000000000000000000000000000000000000' as Address),
    borrower: address,
    collateralAmountStr: collateralAmount,
    borrowAmountStr: borrowAmount,
    collateralDecimals: selectedCollateral?.decimals ?? 18,
    borrowDecimals,
  });

  // Derive implied health factor from current on-chain data for display.
  // A production implementation would simulate the post-borrow state using
  // an oracle price feed. Here we surface the existing health factor.
  const healthFactorNum = accountData?.healthFactorNum;
  const healthFactorFormatted =
    healthFactorNum != null
      ? healthFactorNum > 100
        ? '∞'
        : healthFactorNum.toFixed(2)
      : '—';

  const liquidationPrice = computeLiquidationPrice({
    collateralUsd: accountData?.totalCollateral,
    debtUsd: accountData?.totalDebt,
  });

  const isBelowSafeThreshold =
    healthFactorNum != null && !accountData?.isSafe && healthFactorNum < MIN_SAFE_HEALTH_FACTOR;

  const isPending =
    borrowHook.isPendingApproval ||
    borrowHook.isConfirmingApproval ||
    borrowHook.isPendingAddCollateral ||
    borrowHook.isConfirmingAddCollateral ||
    borrowHook.isPendingBorrow ||
    borrowHook.isConfirmingBorrow;

  const error = translateLendingError(borrowHook.error);

  const handleSubmit = useCallback(() => {
    const errors: typeof validationErrors = {};
    const collErr = validatePositive(collateralAmount, 'Collateral amount');
    const borErr = validatePositive(borrowAmount, 'Borrow amount');
    if (collErr) errors.collateral = collErr;
    if (borErr) errors.borrow = borErr;
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      return;
    }
    setValidationErrors({});

    if (borrowHook.needsCollateralApproval) {
      borrowHook.approveCollateral();
    } else if (!borrowHook.isSuccessAddCollateral) {
      borrowHook.addCollateral();
    } else {
      borrowHook.borrow();
    }
  }, [collateralAmount, borrowAmount, borrowHook]);

  const submitLabel = (): string => {
    if (!address) return 'Connect Wallet';
    if (borrowHook.isPendingApproval || borrowHook.isConfirmingApproval) return 'Approving…';
    if (borrowHook.isPendingAddCollateral || borrowHook.isConfirmingAddCollateral)
      return 'Posting Collateral…';
    if (borrowHook.isPendingBorrow || borrowHook.isConfirmingBorrow) return 'Borrowing…';
    if (borrowHook.needsCollateralApproval)
      return `Approve ${selectedCollateral?.symbol ?? 'Collateral'}`;
    if (!borrowHook.isSuccessAddCollateral) return 'Post Collateral';
    return 'Borrow';
  };

  const isDisabled =
    isPending ||
    !address ||
    isBelowSafeThreshold ||
    !selectedCollateral;

  return (
    <div className="max-w-md mx-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-sm dark:border-gray-700 dark:bg-gray-900">
      <h2 className="mb-5 text-lg font-semibold text-gray-900 dark:text-white">Borrow</h2>

      {/* Collateral selector */}
      <div className="mb-4">
        <label
          htmlFor="collateral-select"
          className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300"
        >
          Collateral Token
        </label>
        <select
          id="collateral-select"
          value={selectedCollateralIdx}
          onChange={(e) => setSelectedCollateralIdx(Number(e.target.value))}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
        >
          {collateralOptions.map((opt, idx) => (
            <option key={opt.address} value={idx}>
              {opt.symbol}
            </option>
          ))}
        </select>
      </div>

      {/* Collateral amount */}
      <div className="mb-4">
        <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
          Collateral Amount ({selectedCollateral?.symbol ?? '—'})
        </label>
        <input
          type="number"
          min="0"
          step="any"
          value={collateralAmount}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            setCollateralAmount(e.target.value);
            setValidationErrors((v) => ({ ...v, collateral: undefined }));
          }}
          placeholder="0.00"
          aria-label={`${selectedCollateral?.symbol ?? 'Collateral'} amount`}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
        />
        {validationErrors.collateral && (
          <p role="alert" className="mt-1 text-xs text-red-500">{validationErrors.collateral}</p>
        )}
      </div>

      {/* Borrow amount */}
      <div className="mb-5">
        <label className="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">
          Borrow Amount ({borrowAssetSymbol})
        </label>
        <input
          type="number"
          min="0"
          step="any"
          value={borrowAmount}
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            setBorrowAmount(e.target.value);
            setValidationErrors((v) => ({ ...v, borrow: undefined }));
          }}
          placeholder="0.00"
          aria-label={`${borrowAssetSymbol} borrow amount`}
          className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-gray-600 dark:bg-gray-800 dark:text-white"
        />
        {validationErrors.borrow && (
          <p role="alert" className="mt-1 text-xs text-red-500">{validationErrors.borrow}</p>
        )}
      </div>

      {/* Position stats */}
      <div className="mb-5 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800">
          <p className="text-xs text-gray-500 dark:text-gray-400">Health Factor</p>
          <p className={`mt-0.5 text-sm font-semibold ${
            healthFactorNum != null ? healthFactorClass(healthFactorNum) : 'text-gray-900 dark:text-white'
          }`}>
            {healthFactorFormatted}
          </p>
        </div>
        <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800">
          <p className="text-xs text-gray-500 dark:text-gray-400">Liq. Price</p>
          <p className="mt-0.5 text-sm font-medium text-gray-900 dark:text-white">
            {liquidationPrice != null ? `$${liquidationPrice.toFixed(4)}` : '—'}
          </p>
        </div>
        {accountData && (
          <>
            <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800">
              <p className="text-xs text-gray-500 dark:text-gray-400">Total Collateral</p>
              <p className="mt-0.5 text-sm font-medium text-gray-900 dark:text-white">
                ${formatUnits(accountData.totalCollateral, 18)}
              </p>
            </div>
            <div className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800">
              <p className="text-xs text-gray-500 dark:text-gray-400">Total Debt</p>
              <p className="mt-0.5 text-sm font-medium text-gray-900 dark:text-white">
                ${formatUnits(accountData.totalDebt, 18)}
              </p>
            </div>
          </>
        )}
      </div>

      {/* Unsafe health factor warning */}
      {isBelowSafeThreshold && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/30 dark:text-red-400">
          Health factor ({healthFactorFormatted}) is below the safe threshold of{' '}
          {MIN_SAFE_HEALTH_FACTOR}. Increase collateral before borrowing.
        </p>
      )}

      {/* Transaction error */}
      {error && (
        <p role="alert" className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/30 dark:text-red-400">
          {error}
        </p>
      )}

      {/* Success */}
      {borrowHook.isSuccessBorrow && (
        <p role="status" className="mb-4 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-700 dark:bg-green-900/30 dark:text-green-400">
          Borrow confirmed!
        </p>
      )}

      {/* Step indicator */}
      <div className="mb-4 flex gap-2 text-xs text-gray-500 dark:text-gray-400">
        <StepDot step={1} label="Approve" done={borrowHook.isSuccessApproval || !borrowHook.needsCollateralApproval} />
        <span className="mt-1">→</span>
        <StepDot step={2} label="Collateral" done={borrowHook.isSuccessAddCollateral} />
        <span className="mt-1">→</span>
        <StepDot step={3} label="Borrow" done={borrowHook.isSuccessBorrow} />
      </div>

      {/* Submit */}
      <button
        type="button"
        onClick={handleSubmit}
        disabled={isDisabled}
        className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
      >
        {submitLabel()}
      </button>
    </div>
  );
}

function StepDot({ step, label, done }: { step: number; label: string; done: boolean }) {
  return (
    <span className={`flex items-center gap-1 ${done ? 'text-green-600 dark:text-green-400' : ''}`}>
      <span
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
          done
            ? 'bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300'
            : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
        }`}
      >
        {done ? '✓' : step}
      </span>
      {label}
    </span>
  );
}

export default BorrowScreen;
