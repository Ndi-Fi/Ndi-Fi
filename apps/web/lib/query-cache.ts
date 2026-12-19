import type { Query, QueryClient, QueryKey } from '@tanstack/react-query';
import type { Address } from 'viem';

/**
 * Caching policy for on-chain reads.
 *
 * wagmi stores every read in TanStack Query under a key built from the call
 * (`['readContract', { address, functionName, args, chainId }]`). Identical
 * reads made at the same time, from any number of components, share one key,
 * so TanStack Query sends one RPC request and every caller gets its result.
 * The stale times below decide how long a cached result is served before a
 * new request is made.
 */

/** How quickly a kind of on-chain data goes out of date. */
export type ReadKind = 'balance' | 'allowance' | 'position' | 'protocol' | 'static';

/** Milliseconds a cached read of each kind is served before it is refetched. */
export const READ_STALE_TIMES: Readonly<Record<ReadKind, number>> = Object.freeze({
  /** Token balances change with every transfer: about one block on mainnet. */
  balance: 12_000,
  /** Allowances change only on approve/spend; refetched after those txs anyway. */
  allowance: 60_000,
  /** User positions (collateral, debt, stake, health factor). */
  position: 12_000,
  /** Protocol-wide values (rates, totals, prices). */
  protocol: 30_000,
  /** Values that never change after deployment (decimals, symbol, name). */
  static: Number.POSITIVE_INFINITY,
});

/** Default stale time for reads that do not name a kind. */
export const DEFAULT_STALE_TIME = READ_STALE_TIMES.protocol;

/** How long unused results stay in memory. */
export const DEFAULT_GC_TIME = 5 * 60_000;

/** TanStack Query options for a read of the given kind. */
export function readQueryOptions(kind: ReadKind = 'protocol') {
  return {
    staleTime: READ_STALE_TIMES[kind],
    gcTime: kind === 'static' ? Number.POSITIVE_INFINITY : DEFAULT_GC_TIME,
  } as const;
}

/** wagmi query key prefixes whose parameters carry a contract or account address. */
const ADDRESS_KEYED_QUERIES = new Set(['readContract', 'balance', 'token']);

function sameAddress(a: unknown, b: string): boolean {
  return typeof a === 'string' && a.toLowerCase() === b.toLowerCase();
}

function matchesChain(params: Record<string, unknown>, chainId?: number): boolean {
  return chainId === undefined || params.chainId === undefined || params.chainId === chainId;
}

/**
 * True when a wagmi query key reads from one of `addresses`.
 * Handles `readContract`, batched `readContracts` (any contract in the batch)
 * and address-keyed reads such as `balance`.
 */
export function queryKeyTouchesContract(
  queryKey: QueryKey,
  addresses: readonly Address[],
  chainId?: number,
): boolean {
  const [scope, params] = queryKey;
  if (typeof scope !== 'string' || !params || typeof params !== 'object') return false;
  const p = params as Record<string, unknown>;

  if (scope === 'readContracts') {
    const contracts = Array.isArray(p.contracts) ? p.contracts : [];
    return contracts.some((c: Record<string, unknown>) => {
      const cChain = (c?.chainId as number | undefined) ?? (p.chainId as number | undefined);
      return (
        (chainId === undefined || cChain === undefined || cChain === chainId) &&
        addresses.some((a) => sameAddress(c?.address, a))
      );
    });
  }

  if (!ADDRESS_KEYED_QUERIES.has(scope)) return false;
  return matchesChain(p, chainId) && addresses.some((a) => sameAddress(p.address, a));
}

export interface InvalidateContractReadsOptions {
  /** Only invalidate reads on this chain. */
  chainId?: number;
  /**
   * Which invalidated queries to refetch right away: 'active' (default) refetches
   * those on screen; 'none' only marks them stale.
   */
  refetchType?: 'active' | 'inactive' | 'all' | 'none';
}

/**
 * Mark every cached read of the given contracts as stale and refetch the ones
 * in use. Call it after a transaction to those contracts succeeds.
 */
export function invalidateContractReads(
  queryClient: QueryClient,
  addresses: Address | readonly Address[],
  { chainId, refetchType = 'active' }: InvalidateContractReadsOptions = {},
): Promise<void> {
  const list = (Array.isArray(addresses) ? addresses : [addresses]) as readonly Address[];
  if (list.length === 0) return Promise.resolve();
  return queryClient.invalidateQueries({
    predicate: (query: Query) => queryKeyTouchesContract(query.queryKey, list, chainId),
    refetchType,
  });
}
