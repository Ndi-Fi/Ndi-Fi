import { NextResponse } from 'next/server';
import { getProtocolStats } from '@/lib/stats-server';

// Rendered per request; getProtocolStats caches the RPC reads.
export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(await getProtocolStats(), {
    headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=60' },
  });
}
