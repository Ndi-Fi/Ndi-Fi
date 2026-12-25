import { useTranslations } from 'next-intl';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { Link } from '@/i18n/routing';

export function SiteHeader() {
  const t = useTranslations('Nav');
  return (
    <header className="mb-8 flex flex-wrap items-center justify-between gap-4 text-sm">
      <nav aria-label={t('label')} className="flex gap-4">
        <Link href="/">{t('home')}</Link>
        <Link href="/stats">{t('stats')}</Link>
        <Link href="/settings">{t('settings')}</Link>
      </nav>
      <LanguageSwitcher />
    </header>
  );
}
