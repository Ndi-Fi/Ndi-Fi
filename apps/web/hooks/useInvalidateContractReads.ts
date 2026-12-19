'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import type { Address } from 'viem';
import { invalidateContractReads, type InvalidateContractReadsOptions } from '@/lib/query-cache';

/**
 * Returns a function that marks every cached read of the given contracts as
 * stale and refetches the ones on screen. Use it after a transaction succeeds
 * or when the user asks to refresh.
 *
 *   const invalidate = useInvalidateContractReads();
 *   await invalidate([vaultAddress, tokenAddress]);
 */
export function useInvalidateContractReads() {
  const queryClient = useQueryClient();
  return useCallback(
    (addresses: Address | readonly Address[], options?: InvalidateContractReadsOptions) =>
      invalidateContractReads(queryClient, addresses, options),
    [queryClient],
  );
}
