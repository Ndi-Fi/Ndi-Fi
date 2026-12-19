'use client';

/**
 * useBorrow — wagmi hook for NdiFiLending borrow interactions.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 */

import { useWriteContract, useWaitForTransactionReceipt, useReadContract } from 'wagmi';
import { formatUnits } from 'viem';
import { CONTRACT_ABIS } from '../../../web/config/contract-registry.js';

/** Scaled health factor threshold below which submission is blocked. */
export const SAFE_HEALTH_FACTOR = 1.2;

/** Scale used by NdiFiLending for the health factor (1e18 = 1.0). */
const HF_SCALE = 10n ** 18n;

export interface BorrowResult {
  write: (args: { address: `0x${string}`; args: readonly unknown[] }) => void;
  isPending: boolean;
  isSuccess: boolean;
  error: Error | null;
  txHash: `0x${string}` | undefined;
}

export interface AccountData {
  totalCollateral: bigint;
  totalDebt: bigint;
  healthFactor: bigint;
  healthFactorFloat: number;
  isSafe: boolean;
}

/**
 * Hook to call NdiFiLending.borrow.
 */
export function useBorrow(): BorrowResult {
  const { writeContract, data: txHash, isPending: isWritePending, error: writeError } =
    useWriteContract();

  const { isLoading: isConfirming, isSuccess, error: receiptError } =
    useWaitForTransactionReceipt({ hash: txHash });

  const write = ({
    address,
    args,
  }: {
    address: `0x${string}`;
    args: readonly unknown[];
  }) => {
    writeContract({
      address,
      abi: CONTRACT_ABIS.NdiFiLending,
      functionName: 'borrow',
      args,
    });
  };

  return {
    write,
    isPending: isWritePending || isConfirming,
    isSuccess,
    error: (writeError ?? receiptError) as Error | null,
    txHash,
  };
}

/**
 * Hook to read a user's current account data from NdiFiLending.
 *
 * Returns `null` while loading or when the address is not connected.
 */
export function useAccountData(
  lendingAddress: `0x${string}` | undefined,
  account: `0x${string}` | undefined,
): AccountData | null {
  const { data } = useReadContract({
    address: lendingAddress,
    abi: CONTRACT_ABIS.NdiFiLending,
    functionName: 'getUserAccountData',
    args: account ? [account] : undefined,
    query: { enabled: !!(lendingAddress && account) },
  });

  if (!data) return null;

  const [totalCollateral, totalDebt, healthFactor] = data as [bigint, bigint, bigint];
  const healthFactorFloat = Number(formatUnits(healthFactor, 18));

  return {
    totalCollateral,
    totalDebt,
    healthFactor,
    healthFactorFloat,
    isSafe: healthFactorFloat >= SAFE_HEALTH_FACTOR,
  };
}

/**
 * Compute the implied liquidation price given collateral value and borrow amount.
 *
 * liquidationPrice = borrowAmount / (collateralAmount * liquidationThreshold)
 *
 * Both values are plain numbers denominated in the same unit (e.g. USD).
 */
export function computeLiquidationPrice(
  collateralUsd: number,
  borrowUsd: number,
  liquidationThreshold: number = 0.8,
): number | null {
  if (collateralUsd <= 0 || liquidationThreshold <= 0) return null;
  return borrowUsd / (collateralUsd * liquidationThreshold);
}
