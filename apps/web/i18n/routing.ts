import { createNavigation } from 'next-intl/navigation';
import { defineRouting } from 'next-intl/routing';

/**
 * Supported locales. English is the default and the source catalog: every
 * other catalog in messages/ must have the same keys (checked in CI by
 * `npm run i18n:check`). To add a locale, add it here and add
 * messages/<locale>.json.
 */
export const routing = defineRouting({
  locales: ['en', 'fr'],
  defaultLocale: 'en',
  // The default locale has no prefix (/lend); others do (/fr/lend).
  localePrefix: 'as-needed',
});

export type Locale = (typeof routing.locales)[number];

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (routing.locales as readonly string[]).includes(value);
}

/** Locale-aware replacements for next/link and next/navigation. */
export const { Link, redirect, usePathname, useRouter, getPathname } = createNavigation(routing);
