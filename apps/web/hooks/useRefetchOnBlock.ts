'use client';

import { useEffect, useRef } from 'react';
import type { Address } from 'viem';
import { useBlockNumber } from 'wagmi';
import { useInvalidateContractReads } from './useInvalidateContractReads';

export interface UseRefetchOnBlockParameters {
  /** Contracts whose cached reads should refresh on each new block. */
  addresses: readonly Address[];
  chainId?: number;
  /** Turn block watching off, e.g. when the view is hidden. Defaults to true. */
  enabled?: boolean;
}

/**
 * Refreshes the reads of the given contracts on every new block. Use it only
 * where values must track the chain closely (e.g. a health factor during a
 * borrow flow); elsewhere the stale times in `lib/query-cache` are enough.
 */
export function useRefetchOnBlock({
  addresses,
  chainId,
  enabled = true,
}: UseRefetchOnBlockParameters) {
  const { data: blockNumber } = useBlockNumber({ chainId, watch: enabled, query: { enabled } });
  const invalidate = useInvalidateContractReads();
  const lastBlock = useRef<bigint | undefined>(undefined);
  const addressKey = addresses.join(',');

  useEffect(() => {
    if (!enabled || blockNumber === undefined || !addressKey) return;
    const previous = lastBlock.current;
    lastBlock.current = blockNumber;
    // The first block seen is the one the reads were just fetched at.
    if (previous === undefined || blockNumber <= previous) return;
    void invalidate(addressKey.split(',') as Address[], { chainId });
  }, [blockNumber, enabled, addressKey, chainId, invalidate]);

  return blockNumber;
}
