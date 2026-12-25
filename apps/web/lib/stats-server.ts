/** Server-side cache in front of the protocol stats. Do not import from client code. */

import { unstable_cache } from 'next/cache';
import { createPublicClient, http } from 'viem';
import { getProtocolConfig } from '@/config/protocol';
import {
  emptyStats,
  hasAnyMetric,
  readProtocolStats,
  STATS_REFRESH_SECONDS,
  type ProtocolStats,
} from './stats';

const readCachedStats = unstable_cache(
  async (): Promise<ProtocolStats> => {
    const config = getProtocolConfig();
    const client = createPublicClient({
      chain: config.chain,
      transport: http(config.rpcUrl, { timeout: 5_000, retryCount: 1 }),
    });
    const stats = await readProtocolStats(client, config);
    // Throwing keeps a total outage out of the cache, so the last good result is served.
    if (!hasAnyMetric(stats)) throw new Error('No protocol metric could be read');
    return stats;
  },
  ['protocol-stats'],
  { revalidate: STATS_REFRESH_SECONDS },
);

/** Cached stats; every metric is null when nothing can be read. Never throws. */
export async function getProtocolStats(): Promise<ProtocolStats> {
  const fallback = emptyStats(getProtocolConfig());
  if (!fallback.isConfigured) return fallback;
  try {
    return await readCachedStats();
  } catch (error) {
    console.error('Protocol stats are unavailable', error);
    return fallback;
  }
}
