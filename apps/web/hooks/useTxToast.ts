'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef } from 'react';
import type { Hash } from 'viem';
import { useAccount } from 'wagmi';
import { useToast } from '@/components/ui/Toast';

export interface UseTxToastParameters {
  /** What the transaction does, already translated, e.g. "Deposit". */
  action: string;
  hash?: Hash;
  /** Waiting for the user to sign. */
  isPending: boolean;
  /** Submitted and waiting for a receipt. */
  isConfirming: boolean;
  isSuccess: boolean;
  error: Error | null;
  describeError: (error: Error) => string | null;
}

export function isUserRejection(error: Error): boolean {
  return /user rejected/i.test(error.message);
}

/** Shows one toast per transaction and updates it from signature to receipt. */
export function useTxToast({
  action,
  hash,
  isPending,
  isConfirming,
  isSuccess,
  error,
  describeError,
}: UseTxToastParameters): void {
  const t = useTranslations('Tx');
  const { showToast, dismissToast } = useToast();
  const { chain } = useAccount();
  const id = useId();

  // A retry is pending while the previous attempt's error is still set.
  const status = isPending
    ? 'pending'
    : error
      ? 'error'
      : isSuccess
        ? 'success'
        : isConfirming
          ? 'confirming'
          : 'idle';

  const show = () => {
    const explorer = chain?.blockExplorers?.default.url;
    const link =
      hash && explorer ? { label: t('viewOnExplorer'), href: `${explorer}/tx/${hash}` } : undefined;

    if (status === 'pending') {
      showToast({ id, title: t('pending', { action }), duration: null });
    } else if (status === 'confirming') {
      showToast({ id, title: t('confirming', { action }), action: link, duration: null });
    } else if (status === 'success') {
      showToast({ id, type: 'success', title: t('success', { action }), action: link });
    } else if (status === 'error' && error) {
      if (isUserRejection(error)) {
        showToast({ id, type: 'warning', title: t('rejected', { action }) });
      } else {
        showToast({
          id,
          type: 'error',
          title: t('error', { action }),
          description: describeError(error) ?? undefined,
          action: link,
        });
      }
    }
  };

  // Only a change of transaction state may show a toast; other renders must not
  // bring back one the user dismissed.
  const latest = useRef({ show, status });
  useEffect(() => {
    latest.current = { show, status };
  });
  useEffect(() => {
    latest.current.show();
  }, [status, hash, error]);

  // Progress toasts never time out, so remove one that can no longer be updated.
  useEffect(
    () => () => {
      const { status: last } = latest.current;
      if (last === 'pending' || last === 'confirming') dismissToast(id);
    },
    [dismissToast, id],
  );
}
