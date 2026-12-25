'use client';

import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useSettings } from '@/hooks/useSettings';

export type ToastType = 'info' | 'success' | 'warning' | 'error';

export type ToastAction = { label: string } & ({ href: string } | { onClick: () => void });

export interface ToastOptions {
  /** Reuse an id to replace a toast, e.g. as a transaction progresses. */
  id?: string;
  type?: ToastType;
  title: string;
  description?: string;
  action?: ToastAction;
  /** Milliseconds before auto-dismiss; null keeps it open. Errors stay open by default. */
  duration?: number | null;
}

interface ToastRecord extends ToastOptions {
  id: string;
  type: ToastType;
  duration: number | null;
  /** Changes when a toast is replaced, which restarts its timer. */
  revision: number;
}

export interface ToastContextValue {
  showToast: (options: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

export const DEFAULT_TOAST_DURATION = 6_000;
/** The oldest toast is dropped when more than this many are open. */
export const MAX_TOASTS = 5;

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside <ToastProvider>');
  return context;
}

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const t = useTranslations('Toast');
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const counter = useRef(0);

  const dismissToast = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback((options: ToastOptions) => {
    const revision = ++counter.current;
    const type = options.type ?? 'info';
    const record: ToastRecord = {
      ...options,
      id: options.id ?? `toast-${revision}`,
      type,
      duration:
        options.duration === undefined
          ? type === 'error'
            ? null
            : DEFAULT_TOAST_DURATION
          : options.duration,
      revision,
    };
    setToasts((current) =>
      current.some((toast) => toast.id === record.id)
        ? current.map((toast) => (toast.id === record.id ? record : toast))
        : [...current, record].slice(-MAX_TOASTS),
    );
    return record.id;
  }, []);

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);
  const renderToast = (toast: ToastRecord) => (
    <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* Both lists are always mounted: screen readers only announce changes to
          live regions that already exist. */}
      <section
        aria-label={t('region')}
        className="pointer-events-none fixed inset-x-4 bottom-4 z-50 flex flex-col gap-2 sm:left-auto sm:w-96"
      >
        <ol aria-live="assertive" aria-relevant="additions text" className="flex flex-col gap-2">
          {toasts.filter((toast) => toast.type === 'error').map(renderToast)}
        </ol>
        <ol aria-live="polite" aria-relevant="additions text" className="flex flex-col gap-2">
          {toasts.filter((toast) => toast.type !== 'error').map(renderToast)}
        </ol>
      </section>
    </ToastContext.Provider>
  );
}

const TYPE_STYLES: Record<ToastType, { icon: string; className: string }> = {
  info: { icon: 'ℹ', className: 'border-blue-600' },
  success: { icon: '✓', className: 'border-green-600' },
  warning: { icon: '⚠', className: 'border-yellow-500' },
  error: { icon: '✕', className: 'border-red-600' },
};

function ToastItem({ toast, onDismiss }: { toast: ToastRecord; onDismiss: (id: string) => void }) {
  const t = useTranslations('Toast');
  const { settings } = useSettings();
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const { id, type, title, description, action, duration, revision } = toast;
  // Hold the toast open while someone is reading or using it.
  const isHeld = isHovered || isFocused || !settings.autoDismissToasts;

  useEffect(() => {
    if (duration === null || isHeld) return;
    const timer = setTimeout(() => onDismiss(id), duration);
    return () => clearTimeout(timer);
  }, [id, duration, isHeld, revision, onDismiss]);

  const { icon, className } = TYPE_STYLES[type];
  const actionClass =
    'mt-2 inline-block font-medium text-indigo-700 underline dark:text-indigo-300';

  return (
    <li
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
      className={`pointer-events-auto flex items-start gap-3 rounded-lg border-l-4 bg-white p-4 text-sm text-gray-900 shadow-lg ring-1 ring-black/10 dark:bg-gray-800 dark:text-gray-100 ${className}`}
    >
      <span aria-hidden="true">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          <span className="sr-only">{t(`types.${type}`)}: </span>
          {title}
        </p>
        {description && <p className="mt-1 break-words">{description}</p>}
        {action &&
          ('href' in action ? (
            <a href={action.href} target="_blank" rel="noopener noreferrer" className={actionClass}>
              {action.label}
            </a>
          ) : (
            <button type="button" onClick={action.onClick} className={actionClass}>
              {action.label}
            </button>
          ))}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label={t('dismiss', { title })}
        className="rounded px-1 text-lg leading-none text-gray-600 hover:text-gray-900 dark:text-gray-300 dark:hover:text-white"
      >
        ×
      </button>
    </li>
  );
}
