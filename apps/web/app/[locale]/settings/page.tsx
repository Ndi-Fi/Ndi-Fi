import type { Metadata } from 'next';
import { useTranslations } from 'next-intl';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { SettingsForm } from '@/components/SettingsForm';
import { SiteHeader } from '@/components/SiteHeader';

interface PageProps {
  params: { locale: string };
}

export async function generateMetadata({ params: { locale } }: PageProps): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'Settings' });
  return { title: t('metaTitle'), description: t('subtitle') };
}

export default function SettingsPage({ params: { locale } }: PageProps) {
  setRequestLocale(locale);
  const t = useTranslations('Settings');

  return (
    <main className="mx-auto max-w-2xl px-4 py-6">
      <SiteHeader />
      <h1 className="text-2xl font-bold">{t('title')}</h1>
      <p className="mb-6 mt-1 text-gray-600 dark:text-gray-400">{t('subtitle')}</p>
      <SettingsForm />
    </main>
  );
}
