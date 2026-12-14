import type { ReactNode } from 'react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export function EmptyState({
  title = 'No records found',
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div
      role="status"
      className="flex flex-col items-center justify-center gap-1 px-4 py-12 text-center"
    >
      <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Inbox className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && (
        <p className="max-w-sm text-[13px] leading-5 text-slate-500">
          {description}
        </p>
      )}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function ErrorState({
  title = 'Unable to load data',
  description,
  onRetry,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-1 px-4 py-12 text-center"
    >
      <span className="mb-2 flex h-12 w-12 items-center justify-center rounded-full bg-danger-bg text-danger">
        <AlertCircle className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {description && (
        <p className="max-w-sm text-[13px] leading-5 text-slate-500">
          {description}
        </p>
      )}
      {onRetry && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={onRetry}
          className="mt-3"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Retry
        </Button>
      )}
    </div>
  );
}

export function TableSkeleton({
  rows = 5,
  columns = 5,
  bare = false,
}: {
  rows?: number;
  columns?: number;
  /** Render without the card, for use inside an existing table card. */
  bare?: boolean;
}) {
  return (
    <div
      role="status"
      aria-label="Loading table"
      className={
        bare
          ? 'divide-y divide-slate-200'
          : 'divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm'
      }
    >
      {Array.from({ length: rows }).map((_, row) => (
        <div
          key={row}
          className="grid gap-4 px-4 py-3.5"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: columns }).map((__, column) => (
            <Skeleton key={column} className="h-4 w-full" />
          ))}
        </div>
      ))}
    </div>
  );
}
