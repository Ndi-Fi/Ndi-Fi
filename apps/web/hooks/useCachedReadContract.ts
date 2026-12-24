'use client';

import type { Abi, ContractFunctionArgs, ContractFunctionName } from 'viem';
import { useReadContract, type UseReadContractParameters } from 'wagmi';
import { readQueryOptions, type ReadKind } from '@/lib/query-cache';

export type UseCachedReadContractParameters<
  abi extends Abi | readonly unknown[],
  functionName extends ContractFunctionName<abi, 'pure' | 'view'>,
  args extends ContractFunctionArgs<abi, 'pure' | 'view', functionName>,
> = UseReadContractParameters<abi, functionName, args> & {
  /** How quickly the value goes out of date; sets staleTime/gcTime. Defaults to 'protocol'. */
  kind?: ReadKind;
};

/**
 * `useReadContract` with the stale time for its kind of data.
 *
 * Components that make the same read share one cache entry and one in-flight
 * request. Options passed in `query` override the defaults.
 *
 *   const { data, isLoading, error } = useCachedReadContract({
 *     address: token, abi: erc20Abi, functionName: 'balanceOf', args: [user], kind: 'balance',
 *   });
 */
export function useCachedReadContract<
  const abi extends Abi | readonly unknown[],
  functionName extends ContractFunctionName<abi, 'pure' | 'view'>,
  const args extends ContractFunctionArgs<abi, 'pure' | 'view', functionName>,
>(parameters: UseCachedReadContractParameters<abi, functionName, args>) {
  const { kind, query, ...rest } = parameters;
  return useReadContract({
    ...rest,
    query: { ...readQueryOptions(kind), ...query },
  } as UseReadContractParameters<abi, functionName, args>);
}
