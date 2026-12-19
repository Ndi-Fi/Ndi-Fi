'use client';

/**
 * useVaultDeposit / useVaultRedeem — wagmi hooks for NdiFiVault interactions.
 *
 * Issue #94 — Implement the Lending deposit/withdraw UI against NdiFiVault
 */

import { useWriteContract, useWaitForTransactionReceipt } from 'wagmi';
import { CONTRACT_ABIS } from '../../../web/config/contract-registry.js';

export interface VaultWriteResult {
  /** Call to send the transaction. */
  write: (args: { address: `0x${string}`; args: readonly unknown[] }) => void;
  /** True while the tx is awaiting wallet signature or mine confirmation. */
  isPending: boolean;
  /** True once the receipt is confirmed on-chain. */
  isSuccess: boolean;
  /** Error from the write call or receipt fetch, if any. */
  error: Error | null;
  /** The transaction hash, available after the wallet signs. */
  txHash: `0x${string}` | undefined;
}

function useVaultWrite(): VaultWriteResult {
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
      abi: CONTRACT_ABIS.NdiFiVault,
      functionName: 'deposit',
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
 * Hook for depositing assets into NdiFiVault.
 *
 * Usage:
 *   const { write, isPending, isSuccess, error } = useVaultDeposit();
 *   write({ address: vaultAddress, args: [assets, receiver] });
 */
export function useVaultDeposit(): VaultWriteResult {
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
      abi: CONTRACT_ABIS.NdiFiVault,
      functionName: 'deposit',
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
 * Hook for redeeming shares from NdiFiVault (withdraw).
 *
 * Usage:
 *   const { write, isPending, isSuccess, error } = useVaultRedeem();
 *   write({ address: vaultAddress, args: [assets, receiver, owner] });
 */
export function useVaultRedeem(): VaultWriteResult {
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
      abi: CONTRACT_ABIS.NdiFiVault,
      functionName: 'withdraw',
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

export default useVaultWrite;
