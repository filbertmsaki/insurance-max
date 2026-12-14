import type { ReactNode } from 'react';
import Decimal from 'decimal.js';
import { SectionCard } from '@/components/shared/DetailSections';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatMoney } from '../components';
import type { FinanceInvoice } from '../types';
import { invoiceTaxBreakdown } from '../utils/invoice-tax-breakdown';

function Amounts({
  rows,
}: {
  rows: Array<{ label: string; value: ReactNode; strong?: boolean }>;
}) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:max-w-md sm:grid-cols-[1fr_auto]">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-slate-600">{row.label}</dt>
          <dd
            className={
              row.strong
                ? 'font-semibold tabular-nums text-slate-900 sm:text-right'
                : 'tabular-nums text-slate-900 sm:text-right'
            }
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function InvoiceTaxBreakdown({ invoice }: { invoice: FinanceInvoice }) {
  const b = invoiceTaxBreakdown(invoice),
    currency = invoice.currency ?? invoice.currency_code ?? '';
  if (!['QUOTATION', 'ENDORSEMENT'].includes(invoice.source_type ?? ''))
    return null;
  return (
    <SectionCard title="Premium and tax breakdown" contentClassName="space-y-4">
      {!b ? (
        <Alert variant="warning">
          <AlertDescription>
            Tax breakdown requires reconciliation with the original pricing. A
            zero in the old invoice tax column does not establish a tax
            exemption. New issue, posting and payment instructions are blocked
            until the evidence is resolved.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          <Amounts
            rows={[
              {
                label: 'Premium before discount',
                value: formatMoney(b.gross, currency),
              },
              { label: 'Discount', value: formatMoney(b.discount, currency) },
              { label: 'Net premium', value: formatMoney(b.net, currency) },
            ]}
          />
          <div className="overflow-hidden rounded-md border border-slate-200">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Component</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Basis</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {b.lines.flatMap((l) =>
                  l.charges.map((c) => (
                    <TableRow key={`${l.key}:${c.code}`}>
                      <TableCell>
                        {c.name} ({c.code})
                        {l.direction
                          ? ` — ${l.direction === 'SOURCE' ? 'Original reversal' : 'Revised premium'}`
                          : ''}
                        {c.exempt
                          ? ` — Exempt: ${c.exemptionReference ?? ''}`
                          : ''}
                      </TableCell>
                      <TableCell>{c.category}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(c.baseAmount, currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {new Decimal(c.rate)
                          .mul(100)
                          .toFixed(8)
                          .replace(/\.?0+$/, '')}
                        %
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatMoney(c.amount, currency)}
                      </TableCell>
                    </TableRow>
                  )),
                )}
              </TableBody>
            </Table>
          </div>
          {b.rounding && new Decimal(b.rounding).isZero() === false ? (
            <p className="text-sm text-slate-600">
              Pricing rounding adjustment included in net premium:{' '}
              {formatMoney(b.rounding, currency)}
            </p>
          ) : null}
          <Amounts
            rows={[
              { label: 'Taxes', value: formatMoney(b.tax, currency) },
              {
                label: 'Levies / stamp duty',
                value: formatMoney(b.levies, currency),
              },
              { label: 'Fees', value: formatMoney(b.fees, currency) },
              {
                label: 'Total payable',
                value: formatMoney(b.total, currency),
                strong: true,
              },
            ]}
          />
        </>
      )}
    </SectionCard>
  );
}
