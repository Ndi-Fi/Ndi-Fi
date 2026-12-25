/**
 * TypeScript-safe wagmi hooks for NdiFiVault (ERC-4626).
 *
 * Issue #94 — Implement the Lending deposit/withdraw UI against NdiFiVault
 */

'use client';

import { useReadContract, useWriteContract, useWaitForTransactionReceipt } from 'wagmi';
import { parseUnits, formatUnits, type Address } from 'viem';
import { useSettings } from '@/hooks/useSettings';
import { useSlippageGuard } from '@/hooks/useSlippageGuard';
import { gasOverrides } from './settings';
import { CONTRACT_ABIS } from '../../../web/config/contract-registry.js';

/** Minimal ERC-20 ABI for token approval. */
const ERC20_ABI = [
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
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
] as const;

/** Extended vault ABI including redeem and convertToAssets. */
const VAULT_ABI = [
  ...CONTRACT_ABIS.NdiFiVault,
  {
    type: 'function',
    name: 'redeem',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'shares', type: 'uint256' },
      { name: 'receiver', type: 'address' },
      { name: 'owner', type: 'address' },
    ],
    outputs: [{ name: 'assets', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'convertToAssets',
    stateMutability: 'view',
    inputs: [{ name: 'shares', type: 'uint256' }],
    outputs: [{ name: 'assets', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'convertToShares',
    stateMutability: 'view',
    inputs: [{ name: 'assets', type: 'uint256' }],
    outputs: [{ name: 'shares', type: 'uint256' }],
  },
] as const;

export interface UseVaultShareBalanceOptions {
  vaultAddress: Address;
  account: Address | undefined;
}

/** Returns the user's share balance and formatted value. */
export function useVaultShareBalance({ vaultAddress, account }: UseVaultShareBalanceOptions) {
  const { data: raw, ...rest } = useReadContract({
    address: vaultAddress,
    abi: VAULT_ABI,
    functionName: 'balanceOf',
    args: account ? [account] : undefined,
    query: { enabled: Boolean(account) },
  });

  const shares = raw as bigint | undefined;
  const formatted = shares != null ? formatUnits(shares, 18) : '0';

  return { shares, formatted, ...rest };
}

/** Returns the vault's total assets. */
export function useVaultTotalAssets({ vaultAddress }: { vaultAddress: Address }) {
  const { data: raw, ...rest } = useReadContract({
    address: vaultAddress,
    abi: VAULT_ABI,
    functionName: 'totalAssets',
    args: [],
  });

  return { totalAssets: raw as bigint | undefined, ...rest };
}

export interface UseVaultSharePriceOptions {
  vaultAddress: Address;
  /** 1 share denominated in the vault's native decimal (usually 1e18). */
  oneShare?: bigint;
}

/** Returns how many assets one full share converts to (i.e. the share price). */
export function useVaultSharePrice({
  vaultAddress,
  oneShare = 10n ** 18n,
}: UseVaultSharePriceOptions) {
  const { data: raw, ...rest } = useReadContract({
    address: vaultAddress,
    abi: VAULT_ABI,
    functionName: 'convertToAssets',
    args: [oneShare],
  });

  return { assetsPerShare: raw as bigint | undefined, ...rest };
}

export interface UseVaultDepositOptions {
  vaultAddress: Address;
  assetAddress: Address;
  receiver: Address | undefined;
  /** Human-readable deposit amount (e.g. "100.5"). */
  amountStr: string;
  assetDecimals?: number;
}

export interface VaultDepositResult {
  approve: () => void;
  deposit: () => void;
  needsApproval: boolean;
  isPendingApproval: boolean;
  isPendingDeposit: boolean;
  isConfirmingApproval: boolean;
  isConfirmingDeposit: boolean;
  isSuccessApproval: boolean;
  isSuccessDeposit: boolean;
  approveTxHash: `0x${string}` | undefined;
  depositTxHash: `0x${string}` | undefined;
  approvalError: Error | null;
  /** Failed write or receipt, or a deposit stopped by the slippage check. */
  depositError: Error | null;
  /** Fewest shares accepted at the current slippage tolerance. */
  minReceived: bigint | undefined;
  isLoadingQuote: boolean;
  quoteError: Error | null;
}

/**
 * Encapsulates the approve → deposit two-step flow for NdiFiVault.
 */
export function useVaultDeposit({
  vaultAddress,
  assetAddress,
  receiver,
  amountStr,
  assetDecimals = 18,
}: UseVaultDepositOptions): VaultDepositResult {
  const enabled = Boolean(receiver && amountStr && Number(amountStr) > 0);
  const amountWei = enabled ? parseUnits(amountStr, assetDecimals) : 0n;
  const { settings } = useSettings();
  const slippage = useSlippageGuard({
    vaultAddress,
    preview: 'previewDeposit',
    amount: amountWei,
    slippageBps: settings.slippageBps,
  });

  // Current allowance
  const { data: allowance } = useReadContract({
    address: assetAddress,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: receiver ? [receiver, vaultAddress] : undefined,
    query: { enabled: Boolean(receiver) },
  });

  const needsApproval = allowance != null ? (allowance as bigint) < amountWei : true;

  // Approval write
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

  // Deposit write
  const {
    writeContract: writeDeposit,
    data: depositTxHash,
    isPending: isPendingDeposit,
    error: depositError,
  } = useWriteContract();

  const {
    isLoading: isConfirmingDeposit,
    isSuccess: isSuccessDeposit,
    error: depositReceiptError,
  } = useWaitForTransactionReceipt({ hash: depositTxHash });

  const approve = () => {
    if (!receiver || amountWei === 0n) return;
    writeApprove({
      address: assetAddress,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [vaultAddress, amountWei],
      ...gasOverrides(settings),
    });
  };

  const deposit = () => {
    if (!receiver || amountWei === 0n) return;
    void slippage.guard(() =>
      writeDeposit({
        address: vaultAddress,
        abi: VAULT_ABI,
        functionName: 'deposit',
        args: [amountWei, receiver],
        ...gasOverrides(settings),
      }),
    );
  };

  return {
    approve,
    deposit,
    needsApproval,
    isPendingApproval,
    isPendingDeposit: isPendingDeposit || slippage.isChecking,
    isConfirmingApproval,
    isConfirmingDeposit,
    isSuccessApproval,
    isSuccessDeposit,
    approveTxHash,
    depositTxHash,
    approvalError: approveError ?? approvalReceiptError ?? null,
    depositError: slippage.error ?? depositError ?? depositReceiptError ?? null,
    minReceived: slippage.minReceived,
    isLoadingQuote: slippage.isLoadingQuote,
    quoteError: slippage.quoteError,
  };
}

export interface UseVaultRedeemOptions {
  vaultAddress: Address;
  owner: Address | undefined;
  receiver: Address | undefined;
  /** Human-readable share amount to redeem (e.g. "50"). */
  sharesStr: string;
  shareDecimals?: number;
}

export interface VaultRedeemResult {
  redeem: () => void;
  isPending: boolean;
  isConfirming: boolean;
  isSuccess: boolean;
  txHash: `0x${string}` | undefined;
  /** Failed write or receipt, or a redeem stopped by the slippage check. */
  error: Error | null;
  /** Fewest assets accepted at the current slippage tolerance. */
  minReceived: bigint | undefined;
  isLoadingQuote: boolean;
  quoteError: Error | null;
}

/** Encapsulates the redeem flow for NdiFiVault. */
export function useVaultRedeem({
  vaultAddress,
  owner,
  receiver,
  sharesStr,
  shareDecimals = 18,
}: UseVaultRedeemOptions): VaultRedeemResult {
  const enabled = Boolean(owner && receiver && sharesStr && Number(sharesStr) > 0);
  const sharesWei = enabled ? parseUnits(sharesStr, shareDecimals) : 0n;
  const { settings } = useSettings();
  const slippage = useSlippageGuard({
    vaultAddress,
    preview: 'previewRedeem',
    amount: sharesWei,
    slippageBps: settings.slippageBps,
  });

  const { writeContract, data: txHash, isPending, error } = useWriteContract();

  const {
    isLoading: isConfirming,
    isSuccess,
    error: receiptError,
  } = useWaitForTransactionReceipt({ hash: txHash });

  const redeem = () => {
    if (!owner || !receiver || sharesWei === 0n) return;
    void slippage.guard(() =>
      writeContract({
        address: vaultAddress,
        abi: VAULT_ABI,
        functionName: 'redeem',
        args: [sharesWei, receiver, owner],
        ...gasOverrides(settings),
      }),
    );
  };

  return {
    redeem,
    isPending: isPending || slippage.isChecking,
    isConfirming,
    isSuccess,
    txHash,
    error: slippage.error ?? error ?? receiptError ?? null,
    minReceived: slippage.minReceived,
    isLoadingQuote: slippage.isLoadingQuote,
    quoteError: slippage.quoteError,
  };
}
