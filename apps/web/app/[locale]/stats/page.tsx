import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SiteHeader } from '@/components/SiteHeader';
import { StatsView } from '@/components/StatsView';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { getProtocolStats } from '@/lib/stats-server';

interface PageProps {
  params: { locale: string };
}

// Regenerated at most once a minute. Next needs a literal here; keep it equal
// to STATS_REFRESH_SECONDS.
export const revalidate = 60;

export async function generateMetadata({ params: { locale } }: PageProps): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'Stats' });
  const title = t('metaTitle');
  const description = t('subtitle');
  return { title, description, openGraph: { title, description, type: 'website' } };
}

export default async function StatsPage({ params: { locale } }: PageProps) {
  setRequestLocale(locale);
  const [t, stats] = await Promise.all([
    getTranslations({ locale, namespace: 'Stats' }),
    getProtocolStats(),
  ]);

  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <SiteHeader />
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="mb-6 mt-1 text-gray-600 dark:text-gray-400">{t('subtitle')}</p>
      <ErrorBoundary>
        <StatsView initialStats={stats} />
      </ErrorBoundary>
    </main>
  );
}
