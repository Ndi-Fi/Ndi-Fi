/**
 * TypeScript-safe wagmi hooks for NdiFiLending.
 *
 * Issue #95 — Implement the Borrow screen against NdiFiLending
 */

'use client';

import { useReadContract, useWriteContract, useWaitForTransactionReceipt } from 'wagmi';
import { parseUnits, formatUnits, type Address } from 'viem';
import { useSettings } from '@/hooks/useSettings';
import { gasOverrides } from './settings';
import { CONTRACT_ABIS } from '../../../web/config/contract-registry.js';

/** ERC-20 approve ABI (also used for collateral approval). */
const ERC20_APPROVE_ABI = [
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

/**
 * Extended NdiFiLending ABI including getUserAccountData and collateral functions
 * needed for the borrow screen.
 */
const LENDING_ABI = [
  ...CONTRACT_ABIS.NdiFiLending,
  {
    type: 'function',
    name: 'addCollateral',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'collateral', type: 'address' },
      { name: 'amount', type: 'uint256' },
      { name: 'onBehalfOf', type: 'address' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'getOriginationFee',
    stateMutability: 'view',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [{ name: 'fee', type: 'uint256' }],
  },
] as const;

/**
 * Precision factor for health-factor fixed-point values returned by the
 * contract (1e18 = factor of 1).
 */
export const HEALTH_FACTOR_DECIMALS = 18;

/** Health factor below this value is considered unsafe for borrowing. */
export const MIN_SAFE_HEALTH_FACTOR = 1.5;

export interface UseUserAccountDataOptions {
  lendingAddress: Address;
  user: Address | undefined;
}

export interface UserAccountData {
  totalCollateral: bigint;
  totalDebt: bigint;
  healthFactor: bigint;
  /** Health factor as a human-readable number (NaN if not available). */
  healthFactorNum: number;
  isSafe: boolean;
}

/** Returns the user's collateral, debt, and health factor from NdiFiLending. */
export function useUserAccountData({ lendingAddress, user }: UseUserAccountDataOptions): {
  data: UserAccountData | undefined;
  isLoading: boolean;
  isFetching: boolean;
  error: Error | null;
  refetch: () => void;
} {
  const {
    data: raw,
    isLoading,
    isFetching,
    error,
    refetch: refetchRaw,
  } = useReadContract({
    address: lendingAddress,
    abi: LENDING_ABI,
    functionName: 'getUserAccountData',
    args: user ? [user] : undefined,
    query: { enabled: Boolean(user) },
  });

  const refetch = () => void refetchRaw();

  if (!raw) return { data: undefined, isLoading, isFetching, error: error ?? null, refetch };

  const [totalCollateral, totalDebt, healthFactor] = raw as [bigint, bigint, bigint];
  const healthFactorNum = Number(formatUnits(healthFactor, HEALTH_FACTOR_DECIMALS));

  return {
    data: {
      totalCollateral,
      totalDebt,
      healthFactor,
      healthFactorNum,
      isSafe: healthFactorNum >= MIN_SAFE_HEALTH_FACTOR,
    },
    isLoading,
    isFetching,
    error: error ?? null,
    refetch,
  };
}

export interface UseLiquidationPriceOptions {
  /** Current collateral amount in USD (18-decimal bigint). */
  collateralUsd: bigint | undefined;
  /** Current total debt in USD (18-decimal bigint). */
  debtUsd: bigint | undefined;
  /**
   * Liquidation threshold as a percentage (e.g. 80 means 80%).
   * Default matches a typical 80% LTV threshold.
   */
  liquidationThresholdPct?: number;
}

/**
 * Derives the liquidation price — the collateral-to-debt ratio at which the
 * health factor drops to 1.0.
 *
 * Returns null when inputs are unavailable or debt is zero.
 */
export function computeLiquidationPrice({
  collateralUsd,
  debtUsd,
  liquidationThresholdPct = 80,
}: UseLiquidationPriceOptions): number | null {
  if (collateralUsd == null || debtUsd == null || debtUsd === 0n) return null;

  const collateral = Number(formatUnits(collateralUsd, 18));
  const debt = Number(formatUnits(debtUsd, 18));
  const threshold = liquidationThresholdPct / 100;

  // liquidation price = debt / (collateral * threshold)
  return debt / (collateral * threshold);
}

export interface UseBorrowOptions {
  lendingAddress: Address;
  collateralAddress: Address;
  borrower: Address | undefined;
  /** Human-readable collateral amount (e.g. "1.5"). */
  collateralAmountStr: string;
  /** Human-readable borrow amount (e.g. "500"). */
  borrowAmountStr: string;
  collateralDecimals?: number;
  borrowDecimals?: number;
}

export interface BorrowResult {
  approveCollateral: () => void;
  addCollateral: () => void;
  borrow: () => void;
  needsCollateralApproval: boolean;
  isPendingApproval: boolean;
  isPendingAddCollateral: boolean;
  isPendingBorrow: boolean;
  isConfirmingApproval: boolean;
  isConfirmingAddCollateral: boolean;
  isConfirmingBorrow: boolean;
  isSuccessApproval: boolean;
  isSuccessAddCollateral: boolean;
  isSuccessBorrow: boolean;
  approveTxHash: `0x${string}` | undefined;
  addCollateralTxHash: `0x${string}` | undefined;
  borrowTxHash: `0x${string}` | undefined;
  approvalError: Error | null;
  addCollateralError: Error | null;
  borrowError: Error | null;
}

/**
 * Encapsulates the approve-collateral → add-collateral → borrow three-step
 * flow for NdiFiLending.
 *
 * The UI should:
 * 1. Call approveCollateral() when needsCollateralApproval is true.
 * 2. Wait for isSuccessApproval, then call addCollateral().
 * 3. Wait for isSuccessAddCollateral, then call borrow().
 */
export function useBorrow({
  lendingAddress,
  collateralAddress,
  borrower,
  collateralAmountStr,
  borrowAmountStr,
  collateralDecimals = 18,
  borrowDecimals = 18,
}: UseBorrowOptions): BorrowResult {
  const { settings } = useSettings();
  const collateralEnabled = Boolean(
    borrower && collateralAmountStr && Number(collateralAmountStr) > 0,
  );
  const borrowEnabled = Boolean(borrower && borrowAmountStr && Number(borrowAmountStr) > 0);

  const collateralWei = collateralEnabled
    ? parseUnits(collateralAmountStr, collateralDecimals)
    : 0n;
  const borrowWei = borrowEnabled ? parseUnits(borrowAmountStr, borrowDecimals) : 0n;

  // Check collateral allowance.
  const { data: allowance } = useReadContract({
    address: collateralAddress,
    abi: ERC20_APPROVE_ABI,
    functionName: 'allowance',
    args: borrower ? [borrower, lendingAddress] : undefined,
    query: { enabled: Boolean(borrower) },
  });

  const needsCollateralApproval = allowance != null ? (allowance as bigint) < collateralWei : true;

  // Approve collateral spend.
  const {
    writeContract: writeApprove,
    data: approveTxHash,
    isPending: isPendingApproval,
    error: approveError,
  } = useWriteContract();

  const {
    isLoading: isConfirmingApproval,
    isSuccess: isSuccessApproval,
    error: approvalReceiptError,
  } = useWaitForTransactionReceipt({ hash: approveTxHash });

  // Add collateral.
  const {
    writeContract: writeAddCollateral,
    data: addCollateralTxHash,
    isPending: isPendingAddCollateral,
    error: addCollateralError,
  } = useWriteContract();

  const {
    isLoading: isConfirmingAddCollateral,
    isSuccess: isSuccessAddCollateral,
    error: addCollateralReceiptError,
  } = useWaitForTransactionReceipt({ hash: addCollateralTxHash });

  // Borrow.
  const {
    writeContract: writeBorrow,
    data: borrowTxHash,
    isPending: isPendingBorrow,
    error: borrowError,
  } = useWriteContract();

  const {
    isLoading: isConfirmingBorrow,
    isSuccess: isSuccessBorrow,
    error: borrowReceiptError,
  } = useWaitForTransactionReceipt({ hash: borrowTxHash });

  const approveCollateral = () => {
    if (!borrower || collateralWei === 0n) return;
    writeApprove({
      address: collateralAddress,
      abi: ERC20_APPROVE_ABI,
      functionName: 'approve',
      args: [lendingAddress, collateralWei],
      ...gasOverrides(settings),
    });
  };

  const addCollateral = () => {
    if (!borrower || collateralWei === 0n) return;
    writeAddCollateral({
      address: lendingAddress,
      abi: LENDING_ABI,
      functionName: 'addCollateral',
      args: [collateralAddress, collateralWei, borrower],
      ...gasOverrides(settings),
    });
  };

  const borrow = () => {
    if (!borrower || borrowWei === 0n) return;
    writeBorrow({
      address: lendingAddress,
      abi: LENDING_ABI,
      functionName: 'borrow',
      args: [collateralAddress, borrowWei, borrower],
      ...gasOverrides(settings),
    });
  };

  return {
    approveCollateral,
    addCollateral,
    borrow,
    needsCollateralApproval,
    isPendingApproval,
    isPendingAddCollateral,
    isPendingBorrow,
    isConfirmingApproval,
    isConfirmingAddCollateral,
    isConfirmingBorrow,
    isSuccessApproval,
    isSuccessAddCollateral,
    isSuccessBorrow,
    approveTxHash,
    addCollateralTxHash,
    borrowTxHash,
    approvalError: approveError ?? approvalReceiptError ?? null,
    addCollateralError: addCollateralError ?? addCollateralReceiptError ?? null,
    borrowError: borrowError ?? borrowReceiptError ?? null,
  };
}

/** Translates common contract revert reasons to user-friendly messages. */
export function translateLendingError(err: Error | null): string | null {
  if (!err) return null;
  const msg = err.message ?? '';

  if (msg.includes('InsufficientCollateral') || msg.includes('health factor'))
    return 'Insufficient collateral — health factor would drop below the safe threshold.';
  if (msg.includes('BorrowCapExceeded') || msg.includes('borrow cap'))
    return 'The borrow cap for this asset has been reached.';
  if (msg.includes('NotApprovedBorrower'))
    return 'Your address is not approved to borrow from this pool.';
  if (msg.includes('user rejected') || msg.includes('User rejected'))
    return 'Transaction rejected in wallet.';
  if (msg.includes('insufficient funds')) return 'Insufficient ETH balance for gas.';

  return 'Transaction failed. Check the console for details.';
}
