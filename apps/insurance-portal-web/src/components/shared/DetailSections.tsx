import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

/**
 * The standard content section: a card with a title row (title, optional
 * help text and actions) and a body. Use one level only; do not nest cards.
 */
export function SectionCard({
  title,
  description,
  action,
  children,
  className,
  contentClassName,
  flush = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Let the body (a table or list) run to the card edges. */
  flush?: boolean;
}) {
  return (
    <Card className={className}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold leading-6 text-slate-900">
            {title}
          </h2>
          {description ? (
            <p className="text-[13px] leading-5 text-slate-500">
              {description}
            </p>
          ) : null}
        </div>
        {action ? (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {action}
          </div>
        ) : null}
      </div>
      <div className={cn(flush ? '' : 'p-5', contentClassName)}>{children}</div>
    </Card>
  );
}

/** Label/value pairs for record details, in a responsive grid. */
export function KeyValueGrid({
  items,
  columns = 3,
}: {
  items: Array<{ label: string; value: ReactNode; meta?: string }>;
  columns?: 2 | 3 | 4;
}) {
  return (
    <dl
      className={cn(
        'grid gap-x-6 gap-y-4 sm:grid-cols-2',
        columns >= 3 && 'xl:grid-cols-3',
        columns === 4 && '2xl:grid-cols-4',
      )}
    >
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">{item.label}</dt>
          <dd className="mt-0.5 break-words text-sm font-medium text-slate-900">
            {item.value ?? '—'}
          </dd>
          {item.meta ? (
            <dd className="mt-0.5 text-xs text-slate-500">{item.meta}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

export function EmptyState({ text = 'No data available' }: { text?: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-[13px] text-slate-500">
      {text}
    </div>
  );
}
