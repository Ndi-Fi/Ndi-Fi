import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sepolia } from 'viem/chains';
import type { ProtocolConfig } from '@/config/protocol';
import { hasAnyMetric, readProtocolStats, type StatsClient } from './stats';

const config: ProtocolConfig = {
  chain: sepolia,
  rpcUrl: undefined,
  vault: '0x0000000000000000000000000000000000000001',
  lending: '0x0000000000000000000000000000000000000002',
  staking: '0x0000000000000000000000000000000000000003',
};
const token = '0x0000000000000000000000000000000000000004';
const values: Record<string, unknown> = {
  totalAssets: 5_000n,
  asset: token,
  totalBorrowed: 2_000n,
  getCurrentBorrowRate: 425n,
  lendingToken: token,
  totalStaked: 1_000n,
  apy: 12n,
  stakeToken: token,
  symbol: 'DAI',
  decimals: 18,
};

function clientFailing(...failing: string[]): StatsClient {
  return {
    readContract: async ({ functionName }: { functionName: string }) => {
      if (failing.includes(functionName)) throw new Error('reverted');
      return values[functionName];
    },
  } as unknown as StatsClient;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('readProtocolStats', () => {
  it('reads every metric into JSON-safe values', async () => {
    const stats = await readProtocolStats(clientFailing(), config);
    expect(stats).toMatchObject({
      isConfigured: true,
      token: { symbol: 'DAI', decimals: 18 },
      tvl: '5000',
      totalBorrowed: '2000',
      totalStaked: '1000',
      borrowAprBps: 425,
      stakingAprBps: 1_200,
    });
    expect(JSON.parse(JSON.stringify(stats))).toEqual(stats);
  });

  it('keeps the other metrics when one contract fails', async () => {
    const stats = await readProtocolStats(clientFailing('totalAssets', 'asset'), config);
    expect(stats.tvl).toBeNull();
    expect(stats.totalBorrowed).toBe('2000');
    expect(stats.token?.symbol).toBe('DAI');
  });

  it('skips contracts without an address', async () => {
    const stats = await readProtocolStats(clientFailing(), { ...config, staking: undefined });
    expect(stats.totalStaked).toBeNull();
    expect(stats.tvl).toBe('5000');
  });

  it('reports a total outage', async () => {
    const stats = await readProtocolStats(clientFailing(...Object.keys(values)), config);
    expect(hasAnyMetric(stats)).toBe(false);
  });

  it('counts a zero rate as a metric', async () => {
    const stats = await readProtocolStats(clientFailing(), config);
    const zero = { ...stats, token: null, borrowAprBps: 0, stakingAprBps: null };
    expect(hasAnyMetric(zero)).toBe(true);
  });
});
