/* eslint-disable react-refresh/only-export-components */

import type { ReactNode } from 'react';
import { DashboardCard } from '@/components/shared/DashboardCard';
import { SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { createBrowserSafeId } from '@/lib/ids';
import { formatMoney as formatConfiguredMoney } from '@/modules/shared/formatting/number-format';

export function createIdempotencyKey(prefix: string) {
  return `${prefix}:${createBrowserSafeId()}`;
}

export function formatMoney(
  amount: string | number | null | undefined,
  currency?: string | null,
) {
  return formatConfiguredMoney(amount ?? 0, currency);
}

export function formatDate(value?: string | null) {
  if (!value) return ' - ';

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleString();
}

export function partyName(
  party?: {
    company_name?: string | null;
    first_name?: string | null;
    last_name?: string | null;
    customer_no?: string | null;
    name?: string | null;
  } | null,
) {
  if (!party) return ' - ';

  return (
    party.company_name ||
    party.name ||
    [party.first_name, party.last_name].filter(Boolean).join(' ') ||
    party.customer_no ||
    ' - '
  );
}

export function FinanceStatusBadge({ status }: { status?: string | null }) {
  return <StatusBadge status={String(status ?? 'UNKNOWN')} />;
}

export function DetailRow({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 py-2 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="max-w-[70%] text-right text-slate-900">{value}</span>
    </div>
  );
}

export function MetricCard({
  title,
  value,
  hint,
}: {
  title: string;
  value: ReactNode;
  hint?: ReactNode;
}) {
  return <DashboardCard title={title} value={value} description={hint} />;
}

export function JsonCard({ title, value }: { title: string; value: unknown }) {
  return (
    <SectionCard title={title}>
      <pre className="overflow-auto rounded-md bg-slate-950 p-4 text-xs text-slate-100">
        {JSON.stringify(value, null, 2)}
      </pre>
    </SectionCard>
  );
}
