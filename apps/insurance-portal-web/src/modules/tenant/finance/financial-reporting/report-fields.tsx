import { Checkbox } from '@/components/ui/checkbox';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { type ReportRow, FINANCIAL_REPORTS } from '@insurance-max/contracts';
import { formatAmount, type Choice } from './report-model';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Input as FormInput } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { SectionCard } from '@/components/shared/DetailSections';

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
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="max-h-36 overflow-y-auto">
        {choices.map((c) => (
          <label key={c.value} className="flex items-center gap-2 text-sm">
            <Checkbox
              className="finance-choice-control"
              checked={value.includes(c.value)}
              onCheckedChange={(checked) =>
                change(
                  checked === true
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
    <div className="grid min-w-0 items-end gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {children}
    </div>
  );
}
export function Panel({
  title,
  action,
  flush = false,
  children,
}: {
  title: string;
  action?: ReactNode;
  /** Let a table run to the card edges. */
  flush?: boolean;
  children: ReactNode;
}) {
  return (
    <SectionCard
      title={title}
      action={action}
      flush={flush}
      className="min-w-0"
      contentClassName={flush ? undefined : 'grid min-w-0 gap-4'}
    >
      {children}
    </SectionCard>
  );
}
/** Right-aligned row of form actions; the primary action goes last. */
export function Actions({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {children}
    </div>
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
      <dl className="space-y-1 border-l border-slate-200 pl-3">
        {Object.entries(data).map(([k, v]) => (
          <div key={k}>
            <dt className="text-xs font-medium text-slate-500">{k}</dt>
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
const amountFields = [
  'amount',
  'reportingAmount',
  'opening',
  'debit',
  'credit',
  'movement',
  'previous',
  'variance',
];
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
      flush
    >
      {rows.length ? (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                {fields.map((f) => (
                  <TableHead
                    key={f}
                    className={amountFields.includes(f) ? 'text-right' : ''}
                  >
                    {captions[f]}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.slice(shown * 50, shown * 50 + 50).map((r, i) => (
                <TableRow key={r.key + '-' + i}>
                  {fields.map((f) => (
                    <TableCell
                      key={f}
                      className={
                        'align-top tabular-nums' +
                        (amountFields.includes(f)
                          ? ' whitespace-nowrap text-right'
                          : '')
                      }
                    >
                      {f === 'label' &&
                      drill &&
                      (r.drillLines?.length ||
                        r.journals?.length ||
                        r.accounts?.length) ? (
                        <button
                          type="button"
                          className="rounded-sm text-left font-medium text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                          onClick={() =>
                            drill(
                              section === 'ledger'
                                ? {
                                    ...r,
                                    journals: r.reference ? [r.reference] : [],
                                  }
                                : r,
                            )
                          }
                        >
                          {r.label}
                        </button>
                      ) : amountFields.includes(f) ? (
                        formatAmount(String(r[f as keyof ReportRow] ?? '—'))
                      ) : (
                        String(r[f as keyof ReportRow] ?? '—')
                      )}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {last > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 px-4 py-2.5 text-[13px] text-slate-600">
              <Button
                variant="outline"
                size="sm"
                disabled={!shown}
                onClick={() => setPage(shown - 1)}
              >
                Previous
              </Button>
              Page {shown + 1} of {last + 1}
              <Button
                variant="outline"
                size="sm"
                disabled={shown === last}
                onClick={() => setPage(shown + 1)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="px-5 py-8 text-center text-[13px] text-slate-500">
          No entries for this period and selection.
        </p>
      )}
    </Panel>
  );
}
