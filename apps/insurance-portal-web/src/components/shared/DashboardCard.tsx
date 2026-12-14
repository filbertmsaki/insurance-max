import type { ComponentType, ReactNode } from 'react';
import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';

type Trend = { value: string; direction?: 'up' | 'down' | 'neutral' };

export type DashboardCardTone =
  | 'primary'
  | 'success'
  | 'info'
  | 'warning'
  | 'danger'
  | 'secondary';

const TONE_CLASSES: Record<DashboardCardTone, string> = {
  primary: 'bg-primary-50 text-primary-600',
  success: 'bg-success-bg text-success',
  info: 'bg-sky-50 text-sky-700',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-danger',
  secondary: 'bg-slate-100 text-slate-600',
};

interface DashboardCardProps {
  title: string;
  value?: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  description?: ReactNode;
  trend?: Trend;
  status?: ReactNode;
  action?: ReactNode;
  loading?: boolean;
  className?: string;
  tone?: DashboardCardTone;
}

/** Standard KPI tile: label, value, optional trend and a round tone icon. */
export function DashboardCard({
  title,
  value,
  icon: Icon,
  description,
  trend,
  status,
  action,
  loading,
  className,
  tone = 'primary',
}: DashboardCardProps) {
  return (
    <Card className={cn('flex h-full flex-col p-4', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="min-w-0 truncate text-[13px] font-medium text-slate-600">
          {title}
        </p>
        {!loading && trend ? (
          <span
            className={cn(
              'flex shrink-0 items-center gap-0.5 text-[13px] font-medium',
              trend.direction === 'up'
                ? 'text-success'
                : trend.direction === 'down'
                  ? 'text-danger'
                  : 'text-slate-500',
            )}
          >
            {trend.direction === 'up' ? (
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            ) : trend.direction === 'down' ? (
              <ArrowDownRight className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Minus className="h-4 w-4" aria-hidden="true" />
            )}
            {trend.value}
          </span>
        ) : null}
        {action}
      </div>

      <div className="mt-2 flex flex-1 items-end justify-between gap-3">
        <div className="min-w-0 space-y-2">
          {loading ? (
            <Skeleton className="h-8 w-28" />
          ) : (
            <div className="flex flex-wrap items-baseline gap-2">
              <p className="text-[22px] font-semibold leading-tight tabular-nums text-slate-900">
                {value ?? '—'}
              </p>
              {status}
            </div>
          )}
          {loading ? (
            <Skeleton className="h-3.5 w-36" />
          ) : description ? (
            <div className="text-xs leading-5 text-slate-500">
              {description}
            </div>
          ) : null}
        </div>
        {Icon && (
          <span
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-full',
              TONE_CLASSES[tone],
            )}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
        )}
      </div>
    </Card>
  );
}

export const StatisticCard = DashboardCard;
export const SummaryCard = DashboardCard;
export const FinancialCard = DashboardCard;
export const StatusCard = DashboardCard;
export const ProgressCard = DashboardCard;
