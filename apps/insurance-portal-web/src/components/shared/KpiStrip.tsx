import type { ReactNode } from 'react';

export interface KpiItem {
  label: string;
  value: ReactNode;
}

/** A row of key figures under a record's page header (two columns on phones). */
export function KpiStrip({ items }: { items: KpiItem[] }) {
  if (!items.length) return null;
  return (
    <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-slate-200 bg-slate-200 shadow-sm sm:grid-cols-3 lg:flex">
      {items.map((item) => (
        <div key={item.label} className="flex-1 bg-white px-4 py-3">
          <div className="text-xs font-medium text-slate-500">{item.label}</div>
          <div className="mt-0.5 text-[15px] font-semibold tabular-nums text-slate-900">
            {item.value}
          </div>
        </div>
      ))}
    </div>
  );
}
