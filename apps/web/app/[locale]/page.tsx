import { useTranslations } from 'next-intl';
import { setRequestLocale } from 'next-intl/server';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { Link } from '@/i18n/routing';

export default function HomePage({ params: { locale } }: { params: { locale: string } }) {
  setRequestLocale(locale);
  const t = useTranslations();

  return (
    <main>
      <header>
        <nav aria-label={t('Nav.label')}>
          <Link href="/">{t('Nav.home')}</Link>
        </nav>
        <LanguageSwitcher />
      </header>
      <h1>{t('Home.title')}</h1>
      <p>{t('Home.subtitle')}</p>
      <button type="button">{t('Home.connectWallet')}</button>
    </main>
  );
}
