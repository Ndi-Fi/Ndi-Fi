/** Protocol-wide statistics read from the contracts. Safe to import from client code. */

import { parseAbi, type Address, type PublicClient } from 'viem';
import type { ProtocolConfig } from '@/config/protocol';

/** How long stats are cached on the server and between client refreshes. */
export const STATS_REFRESH_SECONDS = 60;

/** JSON-safe: amounts are base units as strings. A null value could not be read. */
export interface ProtocolStats {
  network: string;
  /** False when no contract address is set for the network. */
  isConfigured: boolean;
  fetchedAt: number;
  token: { symbol: string; decimals: number } | null;
  /** Assets held by the vault. Includes staked tokens, which staking deposits there. */
  tvl: string | null;
  totalBorrowed: string | null;
  totalStaked: string | null;
  borrowAprBps: number | null;
  stakingAprBps: number | null;
}

const VAULT_ABI = parseAbi([
  'function totalAssets() view returns (uint256)',
  'function asset() view returns (address)',
]);
const LENDING_ABI = parseAbi([
  'function totalBorrowed() view returns (uint256)',
  'function getCurrentBorrowRate() view returns (uint256)',
  'function lendingToken() view returns (address)',
]);
const STAKING_ABI = parseAbi([
  'function totalStaked() view returns (uint256)',
  'function apy() view returns (uint256)',
  'function stakeToken() view returns (address)',
]);
const TOKEN_ABI = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
]);

export type StatsClient = Pick<PublicClient, 'readContract'>;

/** Null when the contract is not configured or the read fails. */
async function attempt<T>(
  address: Address | undefined,
  read: (address: Address) => Promise<T>,
): Promise<T | null> {
  if (!address) return null;
  try {
    return await read(address);
  } catch (error) {
    console.warn('Protocol stats: read failed', error);
    return null;
  }
}

export function emptyStats(config: ProtocolConfig): ProtocolStats {
  return {
    network: config.chain.name,
    isConfigured: Boolean(config.vault || config.lending || config.staking),
    fetchedAt: Date.now(),
    token: null,
    tvl: null,
    totalBorrowed: null,
    totalStaked: null,
    borrowAprBps: null,
    stakingAprBps: null,
  };
}

/** Reads every metric independently, so one failing contract leaves the others intact. */
export async function readProtocolStats(
  client: StatsClient,
  config: ProtocolConfig,
): Promise<ProtocolStats> {
  const { vault, lending, staking } = config;
  const [tvl, asset, borrowed, borrowRate, lendingToken, staked, apy, stakeToken] =
    await Promise.all([
      attempt(vault, (address) =>
        client.readContract({ address, abi: VAULT_ABI, functionName: 'totalAssets' }),
      ),
      attempt(vault, (address) =>
        client.readContract({ address, abi: VAULT_ABI, functionName: 'asset' }),
      ),
      attempt(lending, (address) =>
        client.readContract({ address, abi: LENDING_ABI, functionName: 'totalBorrowed' }),
      ),
      attempt(lending, (address) =>
        client.readContract({ address, abi: LENDING_ABI, functionName: 'getCurrentBorrowRate' }),
      ),
      attempt(lending, (address) =>
        client.readContract({ address, abi: LENDING_ABI, functionName: 'lendingToken' }),
      ),
      attempt(staking, (address) =>
        client.readContract({ address, abi: STAKING_ABI, functionName: 'totalStaked' }),
      ),
      attempt(staking, (address) =>
        client.readContract({ address, abi: STAKING_ABI, functionName: 'apy' }),
      ),
      attempt(staking, (address) =>
        client.readContract({ address, abi: STAKING_ABI, functionName: 'stakeToken' }),
      ),
    ]);

  // All three contracts use the vault's asset, so any of them can name the token.
  const tokenAddress = asset ?? lendingToken ?? stakeToken ?? undefined;
  const [symbol, decimals] = await Promise.all([
    attempt(tokenAddress, (address) =>
      client.readContract({ address, abi: TOKEN_ABI, functionName: 'symbol' }),
    ),
    attempt(tokenAddress, (address) =>
      client.readContract({ address, abi: TOKEN_ABI, functionName: 'decimals' }),
    ),
  ]);

  return {
    ...emptyStats(config),
    // Without decimals an amount cannot be shown correctly.
    token: decimals === null ? null : { symbol: symbol ?? '', decimals },
    tvl: tvl?.toString() ?? null,
    totalBorrowed: borrowed?.toString() ?? null,
    totalStaked: staked?.toString() ?? null,
    borrowAprBps: borrowRate === null ? null : Number(borrowRate),
    // The staking contract stores a whole percentage.
    stakingAprBps: apy === null ? null : Number(apy) * 100,
  };
}

export function hasAnyMetric(stats: ProtocolStats): boolean {
  return [
    stats.token && stats.tvl,
    stats.token && stats.totalBorrowed,
    stats.token && stats.totalStaked,
    stats.borrowAprBps,
    stats.stakingAprBps,
  ].some((value) => value !== null);
}
