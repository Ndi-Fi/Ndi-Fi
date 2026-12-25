'use client';

import { useTranslations } from 'next-intl';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  onRetry?: () => void;
  isRetrying?: boolean;
}

/** Message shown in place of data that failed to load. */
export function ErrorState({ title, description, onRetry, isRetrying = false }: ErrorStateProps) {
  const t = useTranslations('States');
  return (
    <div
      role="alert"
      className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950 dark:text-red-200"
    >
      <p className="font-semibold">{title ?? t('errorTitle')}</p>
      <p className="mt-1">{description ?? t('errorDescription')}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={isRetrying}
          className="mt-3 rounded-lg border border-current px-3 py-1.5 font-medium disabled:opacity-60"
        >
          {isRetrying ? t('retrying') : t('retry')}
        </button>
      )}
    </div>
  );
}
