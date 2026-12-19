import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import {
  READ_STALE_TIMES,
  invalidateContractReads,
  queryKeyTouchesContract,
  readQueryOptions,
} from './query-cache';
import { createQueryClient } from './wagmi';

const VAULT = '0x1111111111111111111111111111111111111111' as Address;
const TOKEN = '0x2222222222222222222222222222222222222222' as Address;
const USER = '0x3333333333333333333333333333333333333333' as Address;

const readKey = (address: Address, functionName: string, chainId = 1) =>
  ['readContract', { address, functionName, args: [USER], chainId }] as const;

describe('readQueryOptions', () => {
  it('uses the stale time for each kind', () => {
    expect(readQueryOptions('balance').staleTime).toBe(READ_STALE_TIMES.balance);
    expect(readQueryOptions('allowance').staleTime).toBe(READ_STALE_TIMES.allowance);
    expect(readQueryOptions().staleTime).toBe(READ_STALE_TIMES.protocol);
  });

  it('never expires static reads', () => {
    expect(readQueryOptions('static')).toEqual({
      staleTime: Number.POSITIVE_INFINITY,
      gcTime: Number.POSITIVE_INFINITY,
    });
  });
});

describe('createQueryClient', () => {
  it('deduplicates identical in-flight reads', async () => {
    const client = createQueryClient();
    const queryFn = vi.fn(
      () => new Promise<bigint>((resolve) => setTimeout(() => resolve(42n), 10)),
    );
    const key = readKey(TOKEN, 'balanceOf');

    const results = await Promise.all([
      client.fetchQuery({ queryKey: key, queryFn }),
      client.fetchQuery({ queryKey: key, queryFn }),
      client.fetchQuery({ queryKey: key, queryFn }),
    ]);

    expect(results).toEqual([42n, 42n, 42n]);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });

  it('serves cached reads while fresh', async () => {
    const client = createQueryClient();
    const queryFn = vi.fn(async () => 1n);
    const key = readKey(TOKEN, 'balanceOf');

    await client.fetchQuery({ queryKey: key, queryFn, ...readQueryOptions('balance') });
    await client.fetchQuery({ queryKey: key, queryFn, ...readQueryOptions('balance') });

    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});

describe('queryKeyTouchesContract', () => {
  it('matches readContract keys by address, ignoring case', () => {
    const key = readKey(VAULT, 'totalAssets');
    expect(queryKeyTouchesContract(key, [VAULT])).toBe(true);
    expect(queryKeyTouchesContract(key, [VAULT.toUpperCase() as Address])).toBe(true);
    expect(queryKeyTouchesContract(key, [TOKEN])).toBe(false);
  });

  it('filters by chain when given', () => {
    const key = readKey(VAULT, 'totalAssets', 11155111);
    expect(queryKeyTouchesContract(key, [VAULT], 11155111)).toBe(true);
    expect(queryKeyTouchesContract(key, [VAULT], 1)).toBe(false);
  });

  it('matches batched readContracts when any contract matches', () => {
    const key = [
      'readContracts',
      {
        contracts: [
          { address: TOKEN, functionName: 'decimals' },
          { address: VAULT, functionName: 'asset' },
        ],
        chainId: 1,
      },
    ];
    expect(queryKeyTouchesContract(key, [VAULT])).toBe(true);
    expect(queryKeyTouchesContract(key, [USER])).toBe(false);
  });

  it('matches balance keys and ignores unrelated keys', () => {
    expect(queryKeyTouchesContract(['balance', { address: USER, chainId: 1 }], [USER])).toBe(true);
    expect(queryKeyTouchesContract(['blockNumber', { chainId: 1 }], [USER])).toBe(false);
    expect(queryKeyTouchesContract(['todos'], [USER])).toBe(false);
  });
});

describe('invalidateContractReads', () => {
  function seed(client: QueryClient) {
    client.setQueryData(readKey(VAULT, 'totalAssets'), 1n);
    client.setQueryData(readKey(TOKEN, 'balanceOf'), 2n);
    client.setQueryData(readKey(TOKEN, 'balanceOf', 11155111), 3n);
  }
  const isStale = (client: QueryClient, key: readonly unknown[]) =>
    client.getQueryState(key)?.isInvalidated ?? false;

  it('invalidates only the given contract', async () => {
    const client = new QueryClient();
    seed(client);

    await invalidateContractReads(client, TOKEN);

    expect(isStale(client, readKey(TOKEN, 'balanceOf'))).toBe(true);
    expect(isStale(client, readKey(TOKEN, 'balanceOf', 11155111))).toBe(true);
    expect(isStale(client, readKey(VAULT, 'totalAssets'))).toBe(false);
  });

  it('limits invalidation to one chain', async () => {
    const client = new QueryClient();
    seed(client);

    await invalidateContractReads(client, [TOKEN], { chainId: 1 });

    expect(isStale(client, readKey(TOKEN, 'balanceOf'))).toBe(true);
    expect(isStale(client, readKey(TOKEN, 'balanceOf', 11155111))).toBe(false);
  });

  it('does nothing for an empty address list', async () => {
    const client = new QueryClient();
    seed(client);

    await invalidateContractReads(client, []);

    expect(isStale(client, readKey(TOKEN, 'balanceOf'))).toBe(false);
  });
});
