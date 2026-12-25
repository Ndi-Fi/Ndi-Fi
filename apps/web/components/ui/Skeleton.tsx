export interface SkeletonProps {
  className?: string;
}

/** Decorative placeholder block. Wrap groups in an element that announces loading. */
export function Skeleton({ className = 'h-4 w-full' }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={`block rounded bg-gray-200 motion-safe:animate-pulse dark:bg-gray-700 ${className}`}
    />
  );
}

export interface SkeletonCardsProps {
  /** Announced to screen readers, e.g. "Loading position". */
  label: string;
  count?: number;
  className?: string;
}

/** Placeholder for a grid of stat cards. */
export function SkeletonCards({
  label,
  count = 2,
  className = 'grid grid-cols-2 gap-3',
}: SkeletonCardsProps) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, i) => (
        <div
          key={i}
          data-testid="skeleton-card"
          className="rounded-lg bg-gray-50 px-3 py-2 dark:bg-gray-800"
        >
          <Skeleton className="h-3 w-1/2" />
          <Skeleton className="mt-2 h-4 w-3/4" />
        </div>
      ))}
    </div>
  );
}

export interface SkeletonTableProps {
  label: string;
  rows?: number;
  columns?: number;
}

/** Placeholder for a data table. */
export function SkeletonTable({ label, rows = 5, columns = 4 }: SkeletonTableProps) {
  return (
    <div role="status">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="divide-y divide-gray-200 dark:divide-gray-700">
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} data-testid="skeleton-row" className="flex gap-4 py-3">
            {Array.from({ length: columns }, (_, column) => (
              <Skeleton key={column} className="h-4 flex-1" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
