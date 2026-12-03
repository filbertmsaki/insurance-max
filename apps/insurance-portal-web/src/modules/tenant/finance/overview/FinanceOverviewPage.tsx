import { useState } from 'react';
import Decimal from 'decimal.js';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CYCLE_ACTIONS,
  CYCLE_PATHS,
  cycleArea,
  type CycleKind,
} from '@insurance-max/contracts';
import { apiClient } from '@/modules/shared/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { FinancePortalBook, DataTable, formatMoney } from './FinancePortalBook';
import {
  Input,
  Select,
  Grid,
  Panel,
} from '../financial-reporting/report-fields';
import type { FoundationScope } from '../foundation/api';
import { MetricCard } from '../components';
import { financeReportLink } from '../use-finance-view';
import { ReceivableAgingChart } from '../receivables/ReceivableAgingChart';

const Amount = Decimal.clone({ precision: 80 });

type Item = {
  id: string;
  reference: string;
  label: string;
  kind: string;
  route: string;
  day: string;
  amount: string;
  currency: string;
  status: string;
  overdue: boolean;
  owner?: string;
  customer?: string;
  age?: number | null;
};
type Figure = {
  key: string;
  label: string;
  amount: string;
  accounts?: string[];
};
type Line = {
  journal: string;
  reference: string;
  day: string;
  account: string;
  debit: string;
  credit: string;
};
type CashProjection = {
  currency: string;
  opening: string;
  expectedInflow: string;
  expectedOutflow: string;
  actualInflow: string;
  actualOutflow: string;
  closing: string;
};
type Response = {
  from: string;
  to: string;
  generatedAt: string;
  bookRole: string;
  scope: string;
  schedule?: {
    id: string;
    reference: string;
    dueDate: string;
    currency: string;
    available: string;
  }[];
  forecast?: {
    totals: CashProjection[];
    periods: (CashProjection & { month: string })[];
    items: {
      currency: string;
      due: string;
      source: string;
      reference: string;
      amount: string;
    }[];
  };
  branches: { value: string; label: string }[];
  currencies: string[];
  functionalCurrency: string;
  budgetCurrency: string;
  profit: Figure[] | null;
  lines: Line[];
  ar: Item[];
  ap: Item[];
  assets: (Item & {
    location: string;
    cost: string;
    accumulated: string;
    impairment: string;
  })[];
  arTotals: Item[];
  apTotals: Item[];
  assetTotals: Item[];
  cash: {
    code: string;
    name: string;
    currency: string;
    available: string;
    balance: string;
    low_balance: boolean;
  }[];
  budget: {
    unbudgeted?: boolean;
    label: string;
    allocated: string;
    actual: string;
    committed: string;
    available: string;
    warning: string;
  }[];
  attention: {
    approvals: Item[];
    alerts: Item[];
    companyQueuesAvailable: boolean;
  };
};
const views = [
  ['executive', 'Executive overview'],
  ['manager', 'Finance manager'],
  ['receivables', 'Receivables'],
  ['payables', 'Payables'],
  ['treasury', 'Cash and treasury'],
  ['budget', 'Budget'],
  ['assets', 'Fixed assets'],
  ['insurance', 'Insurance performance'],
  ['compliance', 'Compliance'],
  ['approvals', 'Pending approvals'],
  ['alerts', 'Financial alerts'],
  ['kpis', 'Financial KPIs'],
];
const money = (value: string, currency: string) =>
  currency + ' ' + formatMoney(value);
function linkFor(item: Item, book: string) {
  let path = item.route;
  if (path === 'cycles')
    path =
      item.kind in CYCLE_ACTIONS
        ? CYCLE_PATHS[cycleArea(item.kind as CycleKind)]
        : 'insurance-accounting';
  const [pathname, query] = path.split('?'),
    params = new URLSearchParams(query);
  params.set('book', book);
  params.set('record', item.id);
  if (pathname === 'assurance') {
    if (item.kind === 'ACCESS_REVIEW') params.set('view', 'access');
    else params.set('case', item.id);
  }
  if (pathname === 'payables') params.set('voucher', item.id);
  return (
    (pathname.startsWith('/') ? pathname : '/apps/finance/' + pathname) +
    '?' +
    params
  );
}
function Overview({
  scope,
  identity,
}: {
  scope: FoundationScope;
  identity: string;
}) {
  const [params, setParams] = useSearchParams();
  const view = views.find(([v]) => v === params.get('view'))?.[0] ?? 'manager';
  const detail =
    params.get('detail') === view &&
    ['receivables', 'payables', 'assets', 'treasury'].includes(view)
      ? view
      : '';
  const now = new Date().toLocaleDateString('en-CA'),
    from = params.get('from') ?? now.slice(0, 7) + '-01',
    to = params.get('to') ?? now,
    branch = params.get('branch') ?? '',
    currency = params.get('currency') ?? '';
  const change = (k: string, v: string) =>
    setParams((old) => {
      const p = new URLSearchParams(old);
      if (k === 'view') p.delete('detail');
      if (v) p.set(k, v);
      else p.delete(k);
      return p;
    });
  const [metric, selectMetric] = useState('PROFIT');
  const q = useQuery({
    queryKey: [
      'finance-overview',
      identity,
      scope.bookId,
      from,
      to,
      branch,
      currency,
      detail,
    ],
    enabled: !!from && !!to && from <= to,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Response>(
          '/tenant/finance/financial-reporting/dashboard',
          {
            params: {
              ...scope,
              from,
              to,
              branch: branch || undefined,
              currency: currency || undefined,
              detail: detail || undefined,
            },
            signal,
          },
        )
      ).data,
  });
  const d = q.data,
    summary = view === 'manager' || view === 'executive',
    show = (v: string) =>
      view === 'manager' ||
      v === view ||
      (view === 'executive' &&
        ['insurance', 'treasury', 'alerts', 'approvals'].includes(v));
  const link = (path: string) =>
    financeReportLink(path, scope.bookId, { from, to, branch, currency });
  const detailLink = (area: string, path: string) =>
    link(
      d?.scope === 'COMPANY' && d.bookRole === 'PRIMARY'
        ? path
        : 'dashboard?view=' + area + '&detail=' + area,
    );
  const unit = d?.functionalCurrency ?? '';
  const items = (title: string, rows: Item[], dated = false) => (
    <Panel title={title}>
      <DataTable
        headers={
          dated
            ? ['Reference', 'Type', 'Status', 'Due or event date', 'Owner']
            : ['Reference', 'Type', 'Status']
        }
        rows={rows.map((r) => [
          <Link className="underline" to={linkFor(r, scope.bookId)}>
            {r.reference || r.label}
          </Link>,
          r.kind,
          r.status || 'Awaiting review',
          ...(dated ? [r.day, r.owner ?? 'Unassigned'] : []),
        ])}
      />
    </Panel>
  );
  return (
    <div className="space-y-5">
      <Grid>
        <Select
          label="Dashboard"
          value={view}
          choices={views.map(([value, label]) => ({ value, label }))}
          change={(v) => change('view', v)}
        />
        <Input
          label="From"
          type="date"
          value={from}
          change={(v) => change('from', v)}
        />
        <Input
          label="Through"
          type="date"
          value={to}
          change={(v) => change('to', v)}
        />
        <Select
          label="Branch"
          empty="All permitted branches"
          value={branch}
          choices={
            d?.branches ?? (branch ? [{ value: branch, label: branch }] : [])
          }
          change={(v) => change('branch', v)}
        />
        <Select
          label="Transaction currency"
          empty="All currencies"
          value={currency}
          choices={(d?.currencies ?? (currency ? [currency] : [])).map(
            (value) => ({ value, label: value }),
          )}
          change={(v) => change('currency', v)}
        />
      </Grid>
      {from > to && (
        <p role="alert" className="finance-form-error">Enter an end date on or after the start.</p>
      )}
      {q.isLoading && <p role="status">Loading financial figures…</p>}
      {q.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(q.error)}{' '}
          <Button size="sm" onClick={() => q.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {d && detail && (
        <>
          <ScopedDetails area={detail} report={d} through={to} />
          <Link className="underline" to={link('dashboard?view=' + view)}>
            Back to dashboard
          </Link>
        </>
      )}
      {d && !detail && (
        <>
          {(show('insurance') || view === 'kpis') && (
            <Panel title="Financial performance">
              <p className="text-sm">
                Posted movements for {from} through {to} in {unit}.
              </p>
              {!d.profit ? (
                <p>
                  An approved statement mapping covering these entries is
                  required.{' '}
                  <Link to={link('financial-reporting')} className="underline">
                    Financial Reporting
                  </Link>
                </p>
              ) : (
                <>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {d.profit
                      .filter((r) =>
                        [
                          'INSURANCE_REVENUE',
                          'SERVICE_RESULT',
                          'BEFORE_TAX',
                          'PROFIT',
                        ].includes(r.key),
                      )
                      .map((r) => (
                        <button
                          className="text-left"
                          key={r.key}
                          onClick={() => selectMetric(r.key)}
                        >
                          <MetricCard
                            title={r.label}
                            value={money(r.amount, unit)}
                          />
                        </button>
                      ))}
                  </div>
                  {(view === 'insurance' || view === 'kpis') && (
                    <DataTable
                      headers={['Statement line', 'Amount']}
                      rows={d.profit.map((r) => [
                        <button
                          className="underline"
                          onClick={() => selectMetric(r.key)}
                        >
                          {r.label}
                        </button>,
                        money(r.amount, unit),
                      ])}
                    />
                  )}
                  <details key={metric}>
                    <summary className="cursor-pointer py-2">
                      Journal lines for{' '}
                      {d.profit.find((r) => r.key === metric)?.label}
                    </summary>
                    <DataTable
                      headers={[
                        'Journal',
                        'Date',
                        'Account',
                        'Debit',
                        'Credit',
                      ]}
                      rows={d.lines
                        .filter((l) =>
                          d.profit
                            ?.find((r) => r.key === metric)
                            ?.accounts?.includes(l.account),
                        )
                        .map((l) => [
                          l.reference,
                          l.day,
                          l.account,
                          formatMoney(l.debit),
                          formatMoney(l.credit),
                        ])}
                    />
                  </details>
                </>
              )}
            </Panel>
          )}
          {(['receivables', 'payables', 'assets'] as const)
            .filter((v) => show(v) || view === 'kpis')
            .map((v) => {
              const rows =
                  v === 'receivables'
                    ? d.ar
                    : v === 'payables'
                      ? d.ap
                      : d.assets,
                totals =
                  v === 'receivables'
                    ? d.arTotals
                    : v === 'payables'
                      ? d.apTotals
                      : d.assetTotals;
              return (
                <Panel
                  title={
                    v === 'receivables'
                      ? 'Customer balances'
                      : v === 'payables'
                        ? 'Supplier balances'
                        : 'Asset carrying values'
                  }
                  key={v}
                >
                  <div className="flex gap-4">
                    {totals.map((r) => (
                      <strong key={r.currency}>
                        {money(r.amount, r.currency)}
                      </strong>
                    ))}
                  </div>
                  {v === 'receivables' && d.bookRole !== 'PRIMARY' ? (
                    <p>
                      Operational receivables are available in the primary book.
                    </p>
                  ) : (
                    <details open={!summary && view !== 'kpis'}>
                      <summary className="cursor-pointer py-2">
                        Details at {to}
                      </summary>
                      <DataTable
                        headers={[
                          'Reference',
                          v === 'assets' ? 'Asset' : 'Due date',
                          'Balance',
                          'Status',
                        ]}
                        rows={rows.map((r) => [
                          r.reference,
                          r.label ?? r.day,
                          money(r.amount, r.currency),
                          v === 'assets'
                            ? 'Active'
                            : r.overdue
                              ? 'Overdue'
                              : 'Open',
                        ])}
                      />
                    </details>
                  )}
                  <Link
                    className="underline"
                    to={detailLink(
                      v,
                      v === 'assets'
                        ? 'fixed-assets?view=asset-register'
                        : v === 'payables'
                          ? 'payables?view=payment-schedule'
                          : 'receivables?view=statements-and-aging',
                    )}
                  >
                    Open{' '}
                    {v === 'payables'
                      ? 'supplier payment schedule'
                      : v === 'assets'
                        ? 'asset register'
                        : 'customer aging'}
                  </Link>
                </Panel>
              );
            })}
          {(show('treasury') || view === 'kpis') && (
            <Panel title="Cash and treasury">
              <DataTable
                headers={['Account', 'Book balance', 'Available', 'Alert']}
                rows={d.cash.map((x) => [
                  x.name,
                  money(x.balance, x.currency),
                  money(x.available, x.currency),
                  x.low_balance ? 'Below minimum' : '—',
                ])}
              />
              <Link
                className="underline"
                to={detailLink(
                  'treasury',
                  'cash-bank?view=treasury-and-forecasts',
                )}
              >
                Cash flow forecasts
              </Link>
            </Panel>
          )}
          {(show('budget') || view === 'kpis') && (
            <Panel
              title={
                'Budget performance · ' +
                to.slice(0, 7) +
                ' · ' +
                (d.budgetCurrency ?? unit)
              }
            >
              <DataTable
                headers={[
                  'Budget line',
                  'Approved',
                  'Actual',
                  'Committed',
                  'Available',
                ]}
                rows={d.budget.map((x) => [
                  x.unbudgeted ? x.label + ' (unbudgeted)' : x.label,
                  formatMoney(x.allocated),
                  formatMoney(x.actual),
                  formatMoney(x.committed),
                  formatMoney(x.available),
                ])}
              />
              <Link className="underline" to={link('budgeting?view=actuals')}>
                Budget versus actual
              </Link>
            </Panel>
          )}
          {(show('approvals') || view === 'payables') &&
            items(
              'Pending approvals now',
              view === 'payables'
                ? d.attention.approvals.filter((r) =>
                    r.route.startsWith('payables'),
                  )
                : d.attention.approvals,
            )}
          {(show('alerts') || view === 'compliance') && (
            <>
              {items(
                view === 'compliance'
                  ? 'Compliance actions now'
                  : 'Items requiring attention now',
                view === 'compliance'
                  ? d.attention.alerts.filter(
                      (r) =>
                        r.route === 'assurance' ||
                        r.route.includes('regulatory'),
                    )
                  : d.attention.alerts,
                true,
              )}
              {view !== 'compliance' && (
                <Panel title={'Balance alerts at ' + to}>
                  <DataTable
                    headers={['Item', 'Alert', 'Amount']}
                    rows={[
                      ...d.ar
                        .filter((r) => r.overdue)
                        .map((r) => [
                          r.reference,
                          'Overdue receivable',
                          money(r.amount, r.currency),
                        ]),
                      ...d.ap
                        .filter((r) => r.overdue)
                        .map((r) => [
                          r.reference,
                          'Overdue payable',
                          money(r.amount, r.currency),
                        ]),
                      ...d.cash
                        .filter((r) => r.low_balance)
                        .map((r) => [
                          r.name,
                          'Low cash',
                          money(r.available, r.currency),
                        ]),
                      ...d.budget
                        .filter((r) =>
                          ['WARNING', 'CRITICAL', 'OVER'].includes(r.warning),
                        )
                        .map((r) => [
                          r.label,
                          r.warning,
                          money(r.available, d.budgetCurrency ?? unit),
                        ]),
                    ]}
                  />
                </Panel>
              )}
            </>
          )}
          {!d.attention.companyQueuesAvailable &&
            [
              'manager',
              'executive',
              'compliance',
              'alerts',
              'approvals',
            ].includes(view) && (
              <p>
                Showing work assigned to the selected branches and departments.
              </p>
            )}
          {view === 'kpis' && (
            <p>
              Profit uses the approved financial statement mapping. Receivables,
              payables and carrying values use dated balances. Cash shows
              cleared and reserved funds in each account currency. Figures
              refreshed {new Date(d.generatedAt).toLocaleString()}.
            </p>
          )}
        </>
      )}
    </div>
  );
}
function ScopedDetails({
  area,
  report,
  through,
}: {
  area: string;
  report: Response;
  through: string;
}) {
  if (area === 'receivables') {
    const byCurrency = new Map<string, Record<string, string>>();
    for (const item of report.ar) {
      const totals = byCurrency.get(item.currency) ?? {};
      const age = item.age;
      const bucket =
        age == null
          ? 'undated'
          : age <= 0
            ? 'current'
            : age <= 30
              ? 'days_1_30'
              : age <= 60
                ? 'days_31_60'
                : age <= 90
                  ? 'days_61_90'
                  : 'over_90';
      totals[bucket] = new Amount(totals[bucket] ?? 0)
        .plus(item.amount)
        .toFixed();
      byCurrency.set(item.currency, totals);
    }
    return (
      <Panel title={'Customer aging at ' + through}>
        {Array.from(byCurrency, ([currency, totals]) => (
          <ReceivableAgingChart
            key={currency}
            currency={currency}
            date={through}
            totals={totals}
          />
        ))}
        {report.bookRole !== 'PRIMARY' ? (
          <p>Customer invoices are held in the primary book.</p>
        ) : (
          <DataTable
            headers={['Customer', 'Invoice', 'Due date', 'Age', 'Outstanding']}
            rows={report.ar.map((x) => [
              x.customer,
              x.reference,
              x.day,
              x.age == null
                ? 'Undated'
                : x.age <= 0
                  ? 'Current'
                  : x.age + ' days overdue',
              money(x.amount, x.currency),
            ])}
          />
        )}
      </Panel>
    );
  }
  if (area === 'payables')
    return (
      <Panel title={'Supplier payment schedule through ' + through}>
        <DataTable
          headers={['Reference', 'Due date', 'Available for payment']}
          rows={(report.schedule ?? []).map((x) => [
            x.reference,
            x.dueDate,
            money(x.available, x.currency),
          ])}
        />
        <h3 className="font-medium">Outstanding supplier balances</h3>
        <DataTable
          headers={['Reference', 'Due date', 'Balance']}
          rows={report.ap.map((x) => [
            x.reference,
            x.day,
            money(x.amount, x.currency),
          ])}
        />
      </Panel>
    );
  if (area === 'assets')
    return (
      <Panel title={'Active asset register at ' + through}>
        <DataTable
          headers={[
            'Asset',
            'Name',
            'Location',
            'Cost',
            'Accumulated depreciation',
            'Impairment',
            'Carrying amount',
          ]}
          rows={report.assets.map((x) => [
            x.reference,
            x.label,
            x.location,
            formatMoney(x.cost),
            formatMoney(x.accumulated),
            formatMoney(x.impairment),
            money(x.amount, x.currency),
          ])}
        />
      </Panel>
    );
  return (
    <Panel title="Cash flow forecast">
      {report.forecast ? (
        <>
          <DataTable
            headers={[
              'Currency',
              'Opening',
              'Expected inflow',
              'Expected outflow',
              'Actual inflow',
              'Actual outflow',
              'Projected closing',
            ]}
            rows={report.forecast.totals.map((x) => [
              x.currency,
              ...[
                x.opening,
                x.expectedInflow,
                x.expectedOutflow,
                x.actualInflow,
                x.actualOutflow,
                x.closing,
              ].map(formatMoney),
            ])}
          />
          {report.from.slice(0, 7) !== through.slice(0, 7) && (
            <DataTable
              headers={[
                'Month',
                'Currency',
                'Expected inflow',
                'Expected outflow',
                'Projected closing',
              ]}
              rows={report.forecast.periods.map((x) => [
                x.month,
                x.currency,
                formatMoney(x.expectedInflow),
                formatMoney(x.expectedOutflow),
                formatMoney(x.closing),
              ])}
            />
          )}
          <DataTable
            headers={['Due', 'Source', 'Reference', 'Amount']}
            rows={report.forecast.items.map((x) => [
              x.due,
              x.source,
              x.reference,
              money(x.amount, x.currency),
            ])}
          />
        </>
      ) : (
        <p>
          Treasury forecasts require a primary book with branch or company
          reporting access.
        </p>
      )}
    </Panel>
  );
}
export function FinanceOverviewPage() {
  return (
    <FinancePortalBook title="Finance dashboard">
      {(scope, identity) => (
        <Overview
          key={identity + scope.bookId}
          scope={scope}
          identity={identity}
        />
      )}
    </FinancePortalBook>
  );
}
