import { useState } from 'react';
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
type Response = {
  from: string;
  to: string;
  generatedAt: string;
  bookRole: string;
  branches: { value: string; label: string }[];
  currencies: string[];
  functionalCurrency: string;
  budgetCurrency: string;
  profit: Figure[] | null;
  lines: Line[];
  ar: Item[];
  ap: Item[];
  assets: Item[];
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
  const now = new Date().toLocaleDateString('en-CA'),
    from = params.get('from') ?? now.slice(0, 7) + '-01',
    to = params.get('to') ?? now,
    branch = params.get('branch') ?? '',
    currency = params.get('currency') ?? '';
  const change = (k: string, v: string) =>
    setParams((old) => {
      const p = new URLSearchParams(old);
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
    '/apps/finance/' +
    path +
    (path.includes('?') ? '&' : '?') +
    'book=' +
    scope.bookId;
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
        <p role="alert">Enter an end date on or after the start.</p>
      )}
      {q.isLoading && <p role="status">Loading financial figures…</p>}
      {q.error && (
        <p role="alert">
          {getApiErrorMessage(q.error)}{' '}
          <Button size="sm" onClick={() => q.refetch()}>
            Retry
          </Button>
        </p>
      )}
      {d && (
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
                    to={link(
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
                to={link('cash-bank?view=treasury-and-forecasts')}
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
