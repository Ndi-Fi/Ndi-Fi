'use client';

import { useQuery } from '@tanstack/react-query';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState, primaryActionClass } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Link } from '@/i18n/routing';
import { formatTokenAmount } from '@/lib/format';
import { hasAnyMetric, STATS_REFRESH_SECONDS, type ProtocolStats } from '@/lib/stats';

async function fetchStats(): Promise<ProtocolStats> {
  const response = await fetch('/api/stats');
  if (!response.ok) throw new Error(`Stats request failed with status ${response.status}`);
  return response.json();
}

export interface StatsViewProps {
  /** Rendered on the server, then refreshed from /api/stats. */
  initialStats: ProtocolStats;
}

export function StatsView({ initialStats }: StatsViewProps) {
  const t = useTranslations('Stats');
  const locale = useLocale();
  const {
    data: stats,
    isError,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['protocol-stats'],
    queryFn: fetchStats,
    initialData: initialStats,
    initialDataUpdatedAt: initialStats.fetchedAt,
    staleTime: STATS_REFRESH_SECONDS * 1_000,
    refetchInterval: STATS_REFRESH_SECONDS * 1_000,
  });

  if (!stats.isConfigured) {
    return (
      <EmptyState
        title={t('emptyTitle')}
        description={t('emptyDescription', { network: stats.network })}
        action={
          <Link href="/" className={primaryActionClass}>
            {t('emptyAction')}
          </Link>
        }
      />
    );
  }

  const retry = () => void refetch();
  if (!hasAnyMetric(stats)) {
    return (
      <ErrorState
        title={t('unavailableTitle')}
        description={t('unavailableDescription')}
        onRetry={retry}
        isRetrying={isFetching}
      />
    );
  }

  const { token } = stats;
  const amount = (value: string | null) =>
    value === null || !token
      ? null
      : formatTokenAmount(value, token.decimals, {
          locale,
          symbol: token.symbol || undefined,
          compactThreshold: 1_000_000,
          maxFractionDigits: 2,
        });
  const percent = (bps: number | null) =>
    bps === null
      ? null
      : new Intl.NumberFormat(locale, {
          style: 'percent',
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }).format(bps / 10_000);

  const metrics = [
    { key: 'tvl', value: amount(stats.tvl) },
    { key: 'totalBorrowed', value: amount(stats.totalBorrowed) },
    { key: 'totalStaked', value: amount(stats.totalStaked) },
    { key: 'borrowApr', value: percent(stats.borrowAprBps) },
    { key: 'stakingApr', value: percent(stats.stakingAprBps) },
  ] as const;
  const isPartial = metrics.some(({ value }) => value === null);
  // A fixed time zone keeps the server and browser output identical.
  const updatedAt = new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'UTC',
  }).format(stats.fetchedAt);

  return (
    <div>
      {isError ? (
        <div className="mb-4">
          <ErrorState
            title={t('refreshFailedTitle')}
            description={t('refreshFailedDescription')}
            onRetry={retry}
            isRetrying={isFetching}
          />
        </div>
      ) : (
        isPartial && (
          <p
            role="status"
            className="mb-4 rounded-lg bg-yellow-50 px-4 py-3 text-sm text-yellow-900 dark:bg-yellow-950 dark:text-yellow-100"
          >
            {t('partial')}
          </p>
        )
      )}
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {metrics.map(({ key, value }) => (
          <div key={key} className="rounded-xl bg-gray-50 p-4 dark:bg-gray-800">
            <dt className="text-sm text-gray-600 dark:text-gray-300">{t(`metrics.${key}`)}</dt>
            <dd className="mt-1 text-2xl font-semibold">
              {value ?? <span className="text-base font-normal">{t('unavailable')}</span>}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm text-gray-600 dark:text-gray-400">
        {t('updated', { time: updatedAt, network: stats.network })}
      </p>
    </div>
  );
}
