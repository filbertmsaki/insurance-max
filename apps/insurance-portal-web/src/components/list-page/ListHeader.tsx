import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import type { Chip } from './types';

/**
 * The standard PageHeader with the register's actions.
 */
export function ListHeader({
  title,
  description,
  breadcrumb,
  primaryAction,
  extras,
}: {
  title: string;
  description?: string;
  breadcrumb: Array<{ label: string; href?: string }>;
  primaryAction?: { label: string; onClick: () => void };
  extras?: ReactNode;
}) {
  const trail = breadcrumb.map((crumb, index) => ({
    label: crumb.label,
    to: index < breadcrumb.length - 1 ? crumb.href : undefined,
  }));
  return (
    <PageHeader
      title={title}
      description={description}
      breadcrumbs={trail}
      action={
        extras || primaryAction ? (
          <>
            {extras}
            {primaryAction ? (
              <Button type="button" onClick={primaryAction.onClick}>
                <Plus className="h-4 w-4" aria-hidden />
                {primaryAction.label}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    />
  );
}

/** All / Active / Expiring soon / TIRA failed / Drafts, each with a live count. */
export function SummaryChips({
  chips,
  counts,
  value,
  onChange,
  label,
}: {
  chips: Chip[];
  counts?: Record<string, number>;
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {chips.map((chip) => {
        const id = chip.id === 'all' ? '' : chip.id;
        const selected = value === id;
        const count = counts?.[chip.id];
        return (
          <Button
            key={chip.id}
            type="button"
            size="sm"
            variant={selected ? 'primary' : 'outline'}
            aria-pressed={selected}
            onClick={() => onChange(id)}
            className="shrink-0"
          >
            {chip.label}
            {count !== undefined ? (
              <span
                className={cn(
                  'min-w-6 rounded-full px-1.5 text-xs tabular-nums',
                  selected
                    ? 'bg-white/20 text-white'
                    : 'bg-slate-100 text-slate-700',
                )}
              >
                {count}
              </span>
            ) : null}
          </Button>
        );
      })}
    </div>
  );
}
