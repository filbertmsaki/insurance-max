import type { ReactNode } from 'react';
import { useState } from 'react';
import { type ReportRow, FINANCIAL_REPORTS } from '@insurance-max/contracts';
import { formatAmount, type Choice } from './report-model';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Input as FormInput } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

export function Select({
  label,
  value,
  change,
  choices,
  empty = 'Select an option',
}: {
  label: string;
  value: string;
  change: (s: string) => void;
  choices: Choice[];
  empty?: string;
}) {
  return (
    <label className="finance-field">
      {label}
      <NativeSelect
        containerClassName="finance-select"
        aria-label={label}
        value={value}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{empty}</option>
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}
export function Input({
  label,
  value,
  change,
  type = 'text',
  placeholder,
}: {
  label: string;
  value: string;
  change: (s: string) => void;
  type?: string;
  placeholder?: string;
}) {
  return (
    <label className="finance-field">
      {label}
      <FormInput
        type={type}
        value={value}
        placeholder={placeholder}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
export function Memo({
  label,
  value,
  change,
}: {
  label: string;
  value: string;
  change: (s: string) => void;
}) {
  return (
    <label className="finance-field">
      {label}
      <Textarea
        rows={3}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  );
}
export function Multiple({
  label,
  value,
  change,
  choices,
}: {
  label: string;
  value: string[];
  change: (s: string[]) => void;
  choices: Choice[];
}) {
  return (
    <fieldset className="finance-form-item grid gap-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="max-h-36 overflow-y-auto">
        {choices.map((c) => (
          <label key={c.value} className="flex items-center gap-2 text-sm">
            <input
              className="finance-choice-control"
              type="checkbox"
              checked={value.includes(c.value)}
              onChange={(e) =>
                change(
                  e.target.checked
                    ? [...value, c.value]
                    : value.filter((x) => x !== c.value),
                )
              }
            />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
export function Grid({ children }: { children: ReactNode }) {
  return (
    <div className="grid min-w-0 items-end gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {children}
    </div>
  );
}
export function Panel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="finance-form-surface grid gap-4">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {children}
    </section>
  );
}
export function Evidence({ data }: { data: unknown }) {
  if (data == null) return <span>—</span>;
  if (Array.isArray(data))
    return (
      <ol className="space-y-1 pl-4">
        {data.map((v, i) => (
          <li key={i}>
            <Evidence data={v} />
          </li>
        ))}
      </ol>
    );
  if (typeof data === 'object')
    return (
      <dl className="space-y-1 border-l pl-3">
        {Object.entries(data).map(([k, v]) => (
          <div key={k}>
            <dt className="font-medium">{k}</dt>
            <dd className="break-words">
              <Evidence data={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return <span>{String(data)}</span>;
}
const captions: Record<string, string> = {
  label: 'Description',
  currency: 'Currency',
  reportingAmount: 'Reporting amount',
  reportingCurrency: 'Reporting currency',
  amount: 'Amount',
  opening: 'Opening',
  debit: 'Debit',
  credit: 'Credit',
  movement: 'Movement',
  previous: 'Comparative',
  variance: 'Variance',
  reference: 'Reference',
  detail: 'Detail',
};
export function Figures({
  section,
  rows,
  selectedColumns,
  drill,
}: {
  section: string;
  rows: ReportRow[];
  selectedColumns?: string[];
  drill?: (row: ReportRow) => void;
}) {
  const [page, setPage] = useState(0),
    last = Math.max(0, Math.ceil(rows.length / 50) - 1),
    shown = Math.min(page, last);
  const fields = Object.keys(captions).filter(
    (k) =>
      (k === 'label' ||
        rows.some((r) => r[k as keyof ReportRow] !== undefined)) &&
      (!selectedColumns ||
        !['amount', 'variance', 'previous'].includes(k) ||
        selectedColumns.includes(k)),
  );
  return (
    <Panel
      title={FINANCIAL_REPORTS.find((r) => r[2] === section)?.[1] ?? section}
    >
      {rows.length ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  {fields.map((f) => (
                    <th className="border-b p-2" key={f}>
                      {captions[f]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(shown * 50, shown * 50 + 50).map((r, i) => (
                  <tr key={r.key + '-' + i}>
                    {fields.map((f) => (
                      <td
                        key={f}
                        className="border-b p-2 align-top tabular-nums"
                      >
                        {f === 'label' &&
                        drill &&
                        (r.drillLines?.length ||
                          r.journals?.length ||
                          r.accounts?.length) ? (
                          <button
                            type="button"
                            className="text-left text-primary underline"
                            onClick={() =>
                              drill(
                                section === 'ledger'
                                  ? {
                                      ...r,
                                      journals: r.reference
                                        ? [r.reference]
                                        : [],
                                    }
                                  : r,
                              )
                            }
                          >
                            {r.label}
                          </button>
                        ) : [
                            'amount',
                            'reportingAmount',
                            'opening',
                            'debit',
                            'credit',
                            'movement',
                            'previous',
                            'variance',
                          ].includes(f) ? (
                          formatAmount(String(r[f as keyof ReportRow] ?? '—'))
                        ) : (
                          String(r[f as keyof ReportRow] ?? '—')
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {last > 0 && (
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                disabled={!shown}
                onClick={() => setPage(shown - 1)}
              >
                Previous
              </Button>
              Page {shown + 1} of {last + 1}
              <Button
                variant="outline"
                disabled={shown === last}
                onClick={() => setPage(shown + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      ) : (
        <p>No entries for this period and selection.</p>
      )}
    </Panel>
  );
}
