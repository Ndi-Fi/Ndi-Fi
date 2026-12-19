'use client';

import { useEffect, useRef } from 'react';
import type { Address, Hash } from 'viem';
import { useWaitForTransactionReceipt } from 'wagmi';
import { useInvalidateContractReads } from './useInvalidateContractReads';

export interface UseInvalidateOnTxSuccessParameters {
  /** Hash of the submitted transaction, e.g. from `useWriteContract().data`. */
  hash?: Hash;
  /** Contracts whose cached reads the transaction changes. */
  addresses: readonly Address[];
  chainId?: number;
}

/**
 * Waits for a transaction and, once it succeeds, invalidates the cached reads
 * of the contracts it touched so balances, allowances and positions refresh.
 * Returns the `useWaitForTransactionReceipt` result.
 *
 *   const { writeContract, data: hash } = useWriteContract();
 *   const receipt = useInvalidateOnTxSuccess({ hash, addresses: [vault, token] });
 */
export function useInvalidateOnTxSuccess({
  hash,
  addresses,
  chainId,
}: UseInvalidateOnTxSuccessParameters) {
  const receipt = useWaitForTransactionReceipt({ hash, chainId });
  const invalidate = useInvalidateContractReads();
  const handled = useRef<Hash | undefined>(undefined);
  const addressKey = addresses.join(',');

  useEffect(() => {
    if (!hash || handled.current === hash) return;
    if (!receipt.isSuccess || receipt.data?.status !== 'success') return;
    handled.current = hash;
    void invalidate(addressKey ? (addressKey.split(',') as Address[]) : [], { chainId });
  }, [hash, receipt.isSuccess, receipt.data?.status, addressKey, chainId, invalidate]);

  return receipt;
}
