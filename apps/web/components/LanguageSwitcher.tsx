'use client';

import { useParams } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition, type ChangeEvent } from 'react';
import { routing, usePathname, useRouter, type Locale } from '@/i18n/routing';

export interface LanguageSwitcherProps {
  className?: string;
}

/** Select that switches the UI locale and keeps the current page. */
export function LanguageSwitcher({ className }: LanguageSwitcherProps) {
  const t = useTranslations('LanguageSwitcher');
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams();
  const [isPending, startTransition] = useTransition();

  function onChange(event: ChangeEvent<HTMLSelectElement>) {
    const next = event.target.value as Locale;
    startTransition(() => {
      // @ts-expect-error -- params always match the current pathname.
      router.replace({ pathname, params }, { locale: next });
    });
  }

  return (
    <label className={className}>
      <span>{t('label')}</span>{' '}
      <select value={locale} onChange={onChange} disabled={isPending} aria-label={t('label')}>
        {routing.locales.map((l) => (
          <option key={l} value={l} lang={l}>
            {t('locale', { locale: l })}
          </option>
        ))}
      </select>
    </label>
  );
}

export default LanguageSwitcher;
