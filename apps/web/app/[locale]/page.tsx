import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { SiteHeader } from '@/components/SiteHeader';

export default function HomePage({ params: { locale } }: { params: { locale: string } }) {
  setRequestLocale(locale);
  const t = useTranslations();

  return (
    <main className="mx-auto max-w-4xl px-4 py-6">
      <SiteHeader />
      <h1 className="text-2xl font-bold">{t('Home.title')}</h1>
      <p>{t('Home.subtitle')}</p>
      <button type="button">{t('Home.connectWallet')}</button>
    </main>
  );
}
