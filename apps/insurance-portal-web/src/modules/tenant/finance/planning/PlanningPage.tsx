import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import Decimal from 'decimal.js';
import { PLANNING_VIEWS, ASSURANCE_VIEWS } from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage } from '@/lib/api-error';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import { useFinanceReportFilters } from '../use-finance-view';
import {
  FinanceBookEmpty,
  FinanceBookWorkspace,
} from '../FinanceBookNavigation';
import {
  Grid,
  Panel,
  Select,
  Input,
  Evidence,
} from '../financial-reporting/report-fields';
import {
  caseKind,
  dateToday,
  formKind,
  titleOf,
  type Workspace,
  type BudgetPosition,
  type Save,
} from './model';
import { PlanForm } from './PlanForm';
import { AssuranceRegister } from './AssuranceRegister';
const api = '/tenant/finance/planning';
const Amount = Decimal.clone({ precision: 48 });
export function PlanningPage({ assurance = false }: { assurance?: boolean }) {
  const { user, authorizationContext: a } = useAuthStore();
  const active =
    !!user &&
    user.scope === 'company' &&
    a?.scope === 'company' &&
    a.companyId === user.companyId &&
    a.userId === user.id &&
    a.companyMembershipId === user.companyMembershipId;
  const identity = [
    a?.companyId,
    a?.userId,
    a?.authorizationVersion,
    a?.sessionId,
  ].join('/');
  const books = useQuery({
    queryKey: ['planning-books', identity],
    enabled: active,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <main className="space-y-4">
      <PageHeader
        title={assurance ? 'Compliance and audit' : 'Budgeting and forecasting'}
        description={
          assurance
            ? 'Financial controls, audit engagements and compliance evidence'
            : 'Approved allocations, commitments, actual expenditure and forecasts'
        }
      />
      {books.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(books.error)}
        </p>
      )}
      {books.isLoading && <p role="status">Loading accounting books…</p>}
      {active &&
        books.data &&
        (books.data.length ? (
          <FinanceBookWorkspace books={books.data}>
            {(scope) => (
              <Book
                key={identity + scope.bookId + assurance}
                scope={scope}
                identity={identity}
                assurance={assurance}
                permissions={a!.permissions}
              />
            )}
          </FinanceBookWorkspace>
        ) : (
          <FinanceBookEmpty />
        ))}
    </main>
  );
}
export function AssignedAuditsPage() {
  const { user, authorizationContext: a } = useAuthStore();
  const ready =
    !!user &&
    user.scope === 'company' &&
    a?.companyId === user.companyId &&
    a?.userId === user.id;
  const data = useQuery({
    queryKey: [
      'assigned-financial-audits',
      user?.id,
      user?.companyId,
      a?.sessionId,
      a?.authorizationVersion,
    ],
    enabled: ready,
    queryFn: async ({ signal }) =>
      (await apiClient.get(api + '/engagements', { signal })).data as Record<
        string,
        unknown
      >[],
  });
  return (
    <main className="space-y-4">
      <PageHeader
        title="Assigned audit engagements"
        description="Engagement scope, findings and approved evidence shared with you"
      />
      {data.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(data.error)}
        </p>
      )}
      {data.isLoading && <p role="status">Loading engagements…</p>}
      {data.data?.length
        ? data.data.map((r) => (
            <Panel
              key={String(r.id)}
              title={String(r.reference) + ' / ' + r.title}
            >
              <Evidence data={r} />
            </Panel>
          ))
        : data.data && <p>No engagements are assigned to you.</p>}
    </main>
  );
}
function Book({
  scope,
  identity,
  assurance,
  permissions,
}: {
  scope: FoundationScope;
  identity: string;
  assurance: boolean;
  permissions: string[];
}) {
  const qc = useQueryClient(),
    [params, setParams] = useSearchParams(),
    views = assurance ? ASSURANCE_VIEWS : PLANNING_VIEWS;
  const view =
      views.find(([k]) => k === params.get('view'))?.[0] ??
      (assurance ? 'exceptions' : 'actuals'),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState(''),
    [error, setError] = useState('');
  const query = ['finance-planning', identity, scope.bookId],
    selection = { bookId: scope.bookId, legalEntityId: scope.legalEntityId };
  const focusedCase = assurance ? params.get('case') : null;
  const actuals = !assurance && view === 'actuals';
  const asOf = actuals ? params.get('to') || undefined : undefined;
  const branch = actuals ? params.get('branch') || undefined : undefined;
  const currency = actuals ? params.get('currency') || undefined : undefined;
  const work = useQuery({
    queryKey: [...query, assurance, focusedCase, asOf, branch, currency],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Workspace>(
          focusedCase ? api + '/cases/' + encodeURIComponent(focusedCase) : api,
          {
            params: {
              ...selection,
              area: assurance ? 'assurance' : 'budget',
              asOf,
              branch,
              currency,
            },
            signal,
          },
        )
      ).data,
  });
  const save: Save = async (path, input) => {
    if (busy) return false;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const { data } = await apiClient.post(api + '/' + path, {
        scope: selection,
        input,
      });
      await qc.invalidateQueries({ queryKey: query });
      setNotice(
        data?.remaining
          ? 'Approval recorded. Remaining levels: ' + data.remaining
          : data?.state
            ? 'Saved · ' + titleOf(data.state)
            : path === 'monitor'
              ? 'New monitoring cases: ' + data.created
              : 'Saved.',
      );
      return true;
    } catch (err) {
      setError(getApiErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const prepare = permissions.includes('finance-foundation:prepare'),
    review = permissions.includes('finance-foundation:review'),
    w = work.data;
  if (focusedCase) {
    const kind = w?.cases?.[0]?.kind;
    const caseView =
      Object.keys(caseKind).find((key) => caseKind[key] === kind) ?? 'risks';
    return (
      <>
        {work.error && (
          <p role="alert" className="finance-form-error">
            {getApiErrorMessage(work.error)}
          </p>
        )}
        {work.isLoading && <p role="status">Loading case…</p>}
        {notice && (
          <p role="status" className="finance-form-success">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="finance-form-error">
            {error}
          </p>
        )}
        {w && (
          <fieldset disabled={busy}>
            <AssuranceRegister
              key={focusedCase}
              initialCase={focusedCase}
              w={w}
              view={caseView}
              prepare={prepare}
              review={review}
              save={save}
            />
          </fieldset>
        )}
      </>
    );
  }
  return (
    <>
      <Select
        label="Finance task"
        value={view}
        change={(v) => {
          const next = new URLSearchParams(params);
          next.set('view', v);
          setParams(next);
          setNotice('');
          setError('');
        }}
        choices={views.map(([value, label]) => ({ value, label }))}
      />
      {work.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(work.error)}
        </p>
      )}
      {work.isLoading && <p role="status">Loading workspace…</p>}
      {error && (
        <p role="alert" className="finance-form-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="finance-form-success">
          {notice}
        </p>
      )}
      {w && (
        <fieldset key={view} disabled={busy} className="grid min-w-0 gap-4">
          {!assurance && view === 'scenarios' && (
            <ScenarioComparison w={w} scope={selection} identity={identity} />
          )}
          {!assurance && (
            <BudgetReport
              key={[view, asOf, branch, currency].join('/')}
              w={w}
              scope={selection}
              view={view}
              identity={identity}
            />
          )}
          {assurance && caseKind[view] && (
            <AssuranceRegister
              w={w}
              view={view}
              prepare={prepare}
              review={review}
              save={save}
            />
          )}
          {assurance &&
            (view === 'roles' ||
              view === 'policies' ||
              view === 'calendar' ||
              view === 'returns') && (
              <Panel title={views.find((v) => v[0] === view)![1]}>
                <Link
                  className="underline"
                  to={
                    view === 'roles'
                      ? '/apps/roles'
                      : view === 'policies'
                        ? '/apps/finance/setup?view=configuration&book=' +
                          scope.bookId
                        : '/apps/regulatory'
                  }
                >
                  {view === 'roles'
                    ? 'Open roles and permissions'
                    : view === 'policies'
                      ? 'Open accounting policy approvals'
                      : 'Open regulatory calendar and returns'}
                </Link>
              </Panel>
            )}
          {assurance && view === 'approvals' && (
            <JournalReview
              w={w}
              save={save}
              review={review}
              book={scope.bookId}
            />
          )}
          {assurance &&
            ['access', 'anomalies'].includes(view) &&
            !!w.schedules?.length && (
              <Panel title="Scheduled control runs">
                <Evidence data={w.schedules} />
              </Panel>
            )}
          {assurance && ['transactions', 'configuration'].includes(view) && (
            <History w={w} configuration={view === 'configuration'} />
          )}
          {assurance && view === 'retention' && (
            <Panel title="Retention policies and legal holds">
              <Evidence data={{ policies: w.policies, holds: w.holds }} />
              {review && (
                <RetentionArchive w={w} scope={selection} identity={identity} />
              )}
            </Panel>
          )}
          {prepare && formKind[view] && !(assurance && view === 'calendar') && (
            <PlanForm w={w} kind={formKind[view]} view={view} save={save} />
          )}
          {(!assurance ||
            [
              'approvals',
              'duties',
              'limits',
              'roles',
              'obligations',
              'retention',
              'access',
              'anomalies',
            ].includes(view)) && (
            <Decisions
              w={w}
              review={review}
              prepare={prepare}
              save={save}
              view={view}
              assurance={assurance}
              scope={selection}
              identity={identity}
            />
          )}
        </fieldset>
      )}
    </>
  );
}
type Selection = { bookId: string; legalEntityId: string };
function BudgetReport({
  w,
  view,
  scope,
  identity,
}: {
  w: Workspace;
  view: string;
  scope: Selection;
  identity: string;
}) {
  const reportFilters = useFinanceReportFilters();
  const [cycle, setCycle] = useState(w.cycles[0]?.id ?? ''),
    [filter, setFilter] = useState(''),
    [line, setLine] = useState(''),
    [proposed, setProposed] = useState(''),
    [requestBranch, setRequestBranch] = useState(''),
    [requestDate, setRequestDate] = useState(dateToday());
  const dimension = (
    {
      control: 'DEPARTMENT',
      department: 'DEPARTMENT',
      branch: 'BRANCH',
      product: 'PRODUCT',
    } as Record<string, string>
  )[view];
  const category = (
    {
      capital: 'CAPITAL',
      operating: 'OPERATING',
      revenue: 'REVENUE',
    } as Record<string, string>
  )[view];
  const ds = w.dimensions.find((d) => d.code === dimension);
  const reporting = [
    'actuals',
    'consolidation',
    'branch',
    'department',
    'product',
    'revenue',
    'operating',
    'capital',
  ].includes(view);
  const positions: BudgetPosition[] = reporting
    ? [...(w.budgets ?? []), ...(w.unbudgetedActuals ?? [])]
    : (w.budgets ?? []);
  const rows = positions.filter(
    (r) =>
      (!cycle || r.cycle === cycle) &&
      (view !== 'actuals' ||
        !reportFilters.branch ||
        r.dimensions.BRANCH === reportFilters.branch) &&
      (view !== 'actuals' ||
        !reportFilters.currency ||
        (w.cycles.find((c) => c.id === r.cycle)?.currency ?? w.currency) ===
          reportFilters.currency) &&
      (!dimension || !filter || r.dimensions[dimension] === filter) &&
      (!category || r.category === category),
  );
  const selectedLine = rows.find(
    (r) => r.id === line && r.category !== 'REVENUE',
  );
  const preview = useQuery({
    queryKey: [
      'budget-control-preview',
      identity,
      scope.bookId,
      line,
      requestDate,
      requestBranch,
      proposed,
      selectedLine?.actual,
      selectedLine?.committed,
      selectedLine?.allocated,
      w.cycles.find((c) => c.id === selectedLine?.cycle)?.control,
      w.documents.length,
      w.budgets?.length,
    ],
    enabled:
      view === 'control' &&
      !!selectedLine &&
      !!requestDate &&
      /^\d+(\.\d+)?$/.test(proposed) &&
      new Amount(proposed).gt(0),
    retry: false,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<{
          available: string;
          balanceAfter: string;
          shortfall: string;
          decision: string;
          period: string;
          uncoveredYear?: string | null;
        }>(api + '/lines/' + line + '/preview', {
          params: {
            ...scope,
            date: requestDate,
            amount: proposed,
            branch:
              selectedLine?.dimensions.BRANCH || requestBranch || undefined,
          },
          signal,
        })
      ).data,
  });
  const hasRevenue = rows.some((r) => r.category === 'REVENUE');
  const detail = useQuery({
    queryKey: [
      'budget-movements',
      identity,
      scope.bookId,
      line,
      w.asOf,
      w.documents.length,
      w.commitments?.length,
    ],
    enabled: !!line && view !== 'control',
    queryFn: async ({ signal }) =>
      (
        await apiClient.get(api + '/lines/' + line, {
          params: { ...scope, asOf: w.asOf },
          signal,
        })
      ).data,
  });
  if (
    ![
      'actuals',
      'consolidation',
      'branch',
      'department',
      'product',
      'revenue',
      'operating',
      'capital',
      'allocation',
      'commitments',
      'control',
    ].includes(view)
  )
    return null;
  return (
    <Panel title="Budget position">
      <Grid>
        {view === 'actuals' && (
          <>
            <Input
              label="Month to date through"
              type="date"
              value={reportFilters.to}
              change={(v) => reportFilters.change('to', v)}
            />
            <Select
              label="Branch"
              empty="All branches"
              value={reportFilters.branch}
              choices={
                w.dimensions.find((d) => d.code === 'BRANCH')?.options ?? []
              }
              change={(v) => reportFilters.change('branch', v)}
            />
            <Select
              label="Currency"
              empty="All currencies"
              value={reportFilters.currency}
              choices={w.currencies.map((value) => ({ value, label: value }))}
              change={(v) => reportFilters.change('currency', v)}
            />
          </>
        )}
        <Select
          label="Financial year"
          value={cycle}
          change={(v) => {
            setCycle(v);
            setLine('');
          }}
          choices={w.cycles.map((c) => ({
            value: c.id,
            label: c.starts + ' to ' + c.ends,
          }))}
        />
        {ds && (
          <Select
            label={ds.label}
            value={filter}
            change={(v) => {
              setFilter(v);
              setLine('');
            }}
            choices={ds.options ?? []}
            empty="All values"
          />
        )}
      </Grid>
      {rows.length ? (
        <div className="overflow-x-auto">
          <Table className="w-full text-left text-sm">
            <TableHeader>
              <TableRow>
                {[
                  'Allocation',
                  'Original',
                  'Approved',
                  'Actual',
                  hasRevenue
                    ? 'Favourable / adverse variance'
                    : 'Budget less actual',
                  'Committed',
                  hasRevenue
                    ? 'Spending available / income still to earn'
                    : 'Available',
                  hasRevenue ? 'Budget used / target achieved' : 'Used',
                  'Threshold',
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    {l.unbudgeted ? (
                      <>
                        <span>
                          {l.account} {l.label} (Unbudgeted)
                        </span>
                        <div className="text-xs">
                          {Object.entries(l.dimensions)
                            .map(
                              ([key, value]) =>
                                w.dimensions
                                  .find((d) => d.code === key)
                                  ?.options?.find((o) => o.value === value)
                                  ?.label ?? value,
                            )
                            .join(' / ')}
                        </div>
                      </>
                    ) : (
                      <Button variant="link" onClick={() => setLine(l.id)}>
                        {l.label}
                        {l.budget_type ? ' ? ' + l.budget_type : ''}
                      </Button>
                    )}
                  </TableCell>
                  <TableCell>
                    {fmt(
                      w.asOf
                        ? (l.periodOriginal ?? '0')
                        : l.original
                            .reduce((a, n) => a.plus(n), new Amount(0))
                            .toString(),
                    )}
                  </TableCell>
                  <TableCell>{fmt(l.allocated)}</TableCell>
                  <TableCell>{fmt(l.actual)}</TableCell>
                  <TableCell>
                    {fmt(
                      l.variance ??
                        (l.category === 'REVENUE'
                          ? new Amount(l.actual).minus(l.allocated)
                          : new Amount(l.allocated).minus(l.actual)
                        ).toFixed(),
                    )}
                  </TableCell>
                  <TableCell>{fmt(l.committed)}</TableCell>
                  <TableCell>{fmt(l.available)}</TableCell>
                  <TableCell>
                    {l.utilization === null ? '—' : l.utilization + '%'}
                  </TableCell>
                  <TableCell>{titleOf(l.warning)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {['Spending', 'Revenue'].map((group) => {
            const subset = rows.filter((l) =>
              group === 'Revenue'
                ? l.category === 'REVENUE'
                : l.category !== 'REVENUE',
            );
            return (
              subset.length > 0 && (
                <p key={group} className="mt-2">
                  {group} · {w.currency} ·{' '}
                  {(['allocated', 'actual', 'committed', 'available'] as const)
                    .map(
                      (k) =>
                        (group === 'Revenue' && k === 'available'
                          ? 'Still to earn'
                          : titleOf(k)) +
                        ' ' +
                        fmt(
                          subset
                            .reduce((a, l) => a.plus(l[k]), new Amount(0))
                            .toString(),
                        ),
                    )
                    .join(' / ')}
                </p>
              )
            );
          })}
        </div>
      ) : (
        <p>
          {reporting
            ? 'No budget or posted activity for this selection.'
            : 'No approved allocations for this selection.'}
        </p>
      )}
      {view === 'consolidation' && rows.length > 0 && (
        <Consolidation w={w} rows={rows} />
      )}
      {view === 'control' && (
        <div className="grid gap-2 rounded border p-3">
          <Select
            label="Spending allocation"
            value={selectedLine?.id ?? ''}
            change={setLine}
            choices={rows
              .filter((r) => r.category !== 'REVENUE')
              .map((r) => ({
                value: r.id,
                label: r.label + ' / ' + r.account,
              }))}
          />
          <Input
            label="Purchase request date"
            type="date"
            value={requestDate}
            change={setRequestDate}
          />
          {selectedLine && !selectedLine.dimensions.BRANCH && (
            <Select
              label="Purchase branch"
              value={requestBranch}
              change={setRequestBranch}
              choices={
                w.dimensions.find((d) => d.code === 'BRANCH')?.options ?? []
              }
            />
          )}
          <Input
            label={'New purchase request in ' + w.currency}
            value={proposed}
            change={setProposed}
          />
          {preview.error && (
            <p role="alert" className="finance-form-error">
              {getApiErrorMessage(preview.error)}
            </p>
          )}
          {preview.data && (
            <div role="status">
              <p>
                {selectedLine?.label} / {preview.data.period}
              </p>
              <p>
                Available {w.currency} {fmt(preview.data.available)} / Balance
                after request {w.currency} {fmt(preview.data.balanceAfter)}
              </p>
              <p>
                {preview.data.decision === 'ALLOCATION_REQUIRED'
                  ? 'Approve a matching allocation for the budget year starting ' +
                    preview.data.uncoveredYear
                  : preview.data.decision === 'OVERRIDE_REQUIRED'
                    ? 'Approval requires an override'
                    : preview.data.decision === 'MONITOR'
                      ? 'Monitor only'
                      : 'Within budget'}
                {new Amount(preview.data.shortfall).gt(0) &&
                  ' / Shortfall ' +
                    w.currency +
                    ' ' +
                    fmt(preview.data.shortfall)}
              </p>
            </div>
          )}
        </div>
      )}
      {view === 'commitments' && (
        <details open>
          <summary>Reserved purchase requests and orders</summary>
          <Evidence
            data={w.commitments?.filter((c) =>
              rows.some((r) => r.id === c.line_id),
            )}
          />
        </details>
      )}
      {line && view !== 'control' && (
        <details open>
          <summary>Monthly amounts and posted journals</summary>
          {detail.error ? (
            <p role="alert" className="finance-form-error">
              {getApiErrorMessage(detail.error)}
            </p>
          ) : (
            <Evidence data={detail.data} />
          )}
        </details>
      )}
    </Panel>
  );
}
function Consolidation({ w, rows }: { w: Workspace; rows: BudgetPosition[] }) {
  const [key, setKey] = useState('DEPARTMENT');
  const dims = w.dimensions.filter((d) =>
    ['DEPARTMENT', 'BRANCH', 'PRODUCT', 'COST_CENTRE'].includes(d.code),
  );
  const groups = new Map<
    string,
    {
      group: string;
      kind: string;
      allocation: Decimal;
      actual: Decimal;
      committed: Decimal;
    }
  >();
  for (const row of rows) {
    const value = row.dimensions[key] ?? '',
      kind = row.category === 'REVENUE' ? 'Revenue' : 'Expenditure',
      id = value + ' / ' + kind;
    const group = groups.get(id) ?? {
      group:
        dims
          .find((d) => d.code === key)
          ?.options?.find((o) => o.value === value)?.label ??
        (value || 'Company-wide'),
      kind,
      allocation: new Amount(0),
      actual: new Amount(0),
      committed: new Amount(0),
    };
    group.allocation = group.allocation.plus(row.allocated);
    group.actual = group.actual.plus(row.actual);
    group.committed = group.committed.plus(row.committed);
    groups.set(id, group);
  }
  return (
    <div className="grid gap-2">
      <Select
        label="Consolidate by"
        value={key}
        change={setKey}
        choices={dims.map((d) => ({ value: d.code, label: d.label }))}
      />
      <Table className="w-full text-left text-sm">
        <TableHeader>
          <TableRow>
            {[
              'Group',
              'Class',
              'Allocation',
              'Actual',
              'Committed',
              'Available',
            ].map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...groups.entries()].map(([id, g]) => (
            <TableRow key={id}>
              <TableCell>{g.group}</TableCell>
              <TableCell>{g.kind}</TableCell>
              {[
                g.allocation,
                g.actual,
                g.committed,
                g.kind === 'Revenue'
                  ? Amount.max(0, g.allocation.minus(g.actual))
                  : g.allocation.minus(g.actual).minus(g.committed),
              ].map((n, i) => (
                <TableCell key={i}>{fmt(n.toFixed())}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
const fmt = (n: string) =>
  new Amount(n).toFixed().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
type ForecastRow = {
  month: string;
  account: string;
  basis: string;
  amount: string | null;
  line: string;
  priorAllocation?: string;
  missingScopes?: Record<string, string[]>[];
};
function ForecastCoverage({ rows, w }: { rows: ForecastRow[]; w: Workspace }) {
  const missing = rows.filter((r) => r.basis === 'AWAITING_PLAN');
  if (!missing.length) return null;
  return (
    <div role="status">
      <p>
        Company forecast incomplete. The following allocations still need a
        plan.
      </p>
      <ul>
        {missing.map((r, i) => (
          <li key={i}>
            {r.month.slice(0, 7)} / {r.account} {r.line} / Prior allocation{' '}
            {w.currency} {fmt(r.priorAllocation!)}
            <ul>
              {r.missingScopes?.map((scope, index) => (
                <li key={index}>
                  {Object.entries(scope)
                    .map(([code, values]) => {
                      const field = w.dimensions.find((d) => d.code === code);
                      return (
                        (field?.label ?? titleOf(code)) +
                        ' ' +
                        values
                          .map((v) =>
                            v
                              ? (field?.options?.find((o) => o.value === v)
                                  ?.label ?? v)
                              : 'Unassigned',
                          )
                          .join(', ')
                      );
                    })
                    .join(' / ')}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}
function ScenarioComparison({
  w,
  scope,
  identity,
}: {
  w: Workspace;
  scope: Selection;
  identity: string;
}) {
  const options = w.documents.filter(
    (d) => ['FORECAST', 'SCENARIO'].includes(d.kind) && d.state === 'APPROVED',
  );
  const [left, setLeft] = useState(''),
    [right, setRight] = useState(''),
    [asOf, setAsOf] = useState('');
  const scenarios = useQuery({
    queryKey: [
      'finance-planning',
      identity,
      scope.bookId,
      'scenarios',
      left,
      right,
      asOf,
    ],
    enabled: !!left && !!right && left !== right,
    queryFn: async ({ signal }) => {
      const data = await Promise.all(
        [left, right].map(
          async (id) =>
            (
              await apiClient.get(api + '/forecasts/' + id, {
                params: { ...scope, asOf: asOf || undefined },
                signal,
              })
            ).data.rolling as ForecastRow[],
        ),
      );
      const months = new Map<string, [Decimal | null, Decimal | null]>();
      for (const [i, rows] of data.entries())
        for (const r of rows) {
          const k = r.month + ' / ' + r.account;
          const v = months.get(k) ?? [new Amount(0), new Amount(0)];
          const total = v[i];
          v[i] =
            total !== null && r.amount !== null ? total.plus(r.amount) : null;
          months.set(k, v);
        }
      return {
        rows: [...months].sort(([a], [b]) => a.localeCompare(b)),
        projections: data,
        hasPriorBudget: data.some((rows) =>
          rows.some((r) => r.basis === 'PRIOR_BUDGET'),
        ),
      };
    },
  });
  const opts = options.map((d) => ({
    value: d.id,
    label: d.title + ' / ' + (d.body.scenario ?? 'BASE'),
  }));
  return (
    <Panel title="Compare approved scenarios">
      <Grid>
        <Select label="Baseline" value={left} change={setLeft} choices={opts} />
        <Select
          label="Comparison"
          value={right}
          change={setRight}
          choices={opts.filter((o) => o.value !== left)}
        />
        <Input
          type="date"
          label="Rolling horizon begins"
          value={asOf}
          change={setAsOf}
        />
      </Grid>
      {scenarios.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(scenarios.error)}
        </p>
      )}
      {scenarios.data?.hasPriorBudget && (
        <p>
          Months awaiting an allocation use the corresponding month of the
          approved base budget.
        </p>
      )}
      {scenarios.data?.projections.map(
        (rows, i) =>
          rows.some((r) => r.basis === 'AWAITING_PLAN') && (
            <section key={i}>
              <strong>{i ? 'Comparison' : 'Baseline'}</strong>
              <ForecastCoverage rows={rows} w={w} />
            </section>
          ),
      )}
      {scenarios.data && (
        <Table className="w-full text-sm">
          <TableHeader>
            <TableRow>
              {['Month / account', 'Baseline', 'Comparison', 'Change'].map(
                (k) => (
                  <TableHead key={k}>{k}</TableHead>
                ),
              )}
            </TableRow>
          </TableHeader>
          <TableBody>
            {scenarios.data.rows.map(([key, [a, b]]) => (
              <TableRow key={key}>
                <TableCell>{key}</TableCell>
                <TableCell>
                  {a === null ? 'Incomplete' : fmt(a.toFixed())}
                </TableCell>
                <TableCell>
                  {b === null ? 'Incomplete' : fmt(b.toFixed())}
                </TableCell>
                <TableCell>
                  {a === null || b === null
                    ? 'Awaiting plan'
                    : fmt(b.minus(a).toFixed())}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
function Decisions({
  w,
  save,
  review,
  prepare,
  view,
  assurance,
  scope,
  identity,
}: {
  w: Workspace;
  save: Save;
  review: boolean;
  prepare: boolean;
  view: string;
  assurance: boolean;
  scope: Selection;
  identity: string;
}) {
  const [recordParams] = useSearchParams();
  const [selected, setSelected] = useState(recordParams.get('record') ?? ''),
    [reason, setReason] = useState(''),
    [route, setRoute] = useState('');
  const rows = w.documents.filter((d) =>
    view === 'approvals'
      ? assurance ||
        !['HOLD', 'RETENTION', 'OBLIGATION', 'MATRIX'].includes(d.kind)
      : assurance && view === 'retention'
        ? ['HOLD', 'RETENTION'].includes(d.kind)
        : view === 'calendar' && !assurance
          ? ['CYCLE', 'CONTROL'].includes(d.kind)
          : d.kind === formKind[view],
  );
  const doc = rows.find((d) => d.id === selected);
  const availableRoutes =
    doc?.approvalRoutes?.filter((r) => r.remaining > 0) ?? [];
  const currentRoute =
    availableRoutes.find((r) => r.key === route)?.key ??
    availableRoutes[0]?.key;
  const project = useQuery({
    queryKey: [
      'finance-planning',
      identity,
      scope.bookId,
      'projection',
      doc?.id,
    ],
    enabled: !!doc && ['FORECAST', 'SCENARIO'].includes(doc.kind),
    queryFn: async ({ signal }) =>
      (
        await apiClient.get(api + '/forecasts/' + doc!.id, {
          params: scope,
          signal,
        })
      ).data,
  });
  if (!rows.length && view !== 'approvals') return null;
  return (
    <Panel title="Versions and decisions">
      {rows.length ? (
        <Select
          label="Document"
          value={selected}
          change={setSelected}
          choices={rows.map((d) => ({
            value: d.id,
            label: d.title + ' / ' + titleOf(d.state) + ' / ' + d.day,
          }))}
        />
      ) : (
        <p>No documents awaiting review.</p>
      )}
      {doc && (
        <>
          <p>
            {doc.currency} {fmt(doc.amount)} · {titleOf(doc.state)} · {doc.id}
          </p>
          <details>
            <summary>Review submitted details</summary>
            <Evidence data={doc.body} />
          </details>
          {project.data && (
            <details open>
              <summary>Current rolling projection</summary>
              {project.data.rolling.some(
                (row: { basis: string }) => row.basis === 'PRIOR_BUDGET',
              ) && (
                <p>
                  Months awaiting an allocation use the corresponding month of
                  the approved base budget.
                </p>
              )}
              <ForecastCoverage rows={project.data.rolling} w={w} />
              <Evidence data={project.data.rolling} />
              <details>
                <summary>Closed periods and original forecast horizon</summary>
                <Evidence data={project.data.current} />
              </details>
            </details>
          )}
          {project.error && (
            <p role="alert" className="finance-form-error">
              {getApiErrorMessage(project.error)}
            </p>
          )}
          {prepare && doc.maker === w.actor && doc.state === 'DRAFT' && (
            <details>
              <summary>Edit draft details</summary>
              <PlanForm
                key={doc.id + doc.digest}
                w={w}
                kind={doc.kind}
                view={view}
                save={save}
                draft={doc}
              />
            </details>
          )}
          {prepare && doc.maker === w.actor && doc.state === 'DRAFT' && (
            <Button onClick={() => save('documents/' + doc.id + '/submit', {})}>
              Submit for approval
            </Button>
          )}
          {prepare &&
            doc.maker === w.actor &&
            (['DRAFT', 'PENDING'].includes(doc.state) ||
              (doc.kind === 'REQUEST' && doc.state === 'APPROVED')) && (
              <Button
                variant="outline"
                onClick={() => save('documents/' + doc.id + '/withdraw', {})}
              >
                Withdraw
              </Button>
            )}
          {review &&
            doc.canReviewScope !== false &&
            doc.maker !== w.actor &&
            doc.state === 'PENDING' && (
              <>
                {availableRoutes.length > 0 && (
                  <Select
                    label="Approval scope"
                    value={currentRoute ?? ''}
                    change={setRoute}
                    choices={availableRoutes.map((r) => ({
                      value: r.key,
                      label:
                        (r.key === 'COMPANY'
                          ? 'Company total'
                          : (w.dimensions
                              .find((d) => d.code === 'BRANCH')
                              ?.options?.find((b) => b.value === r.key)
                              ?.label ?? r.key)) +
                        ' / ' +
                        w.currency +
                        ' ' +
                        fmt(r.amount) +
                        ' / ' +
                        r.remaining +
                        ' remaining',
                    }))}
                  />
                )}
                <Input
                  label="Decision reason"
                  value={reason}
                  change={setReason}
                />
                <div className="flex gap-2">
                  {['APPROVED', 'REJECTED'].map((d) => (
                    <Button
                      key={d}
                      variant={d === 'APPROVED' ? 'default' : 'outline'}
                      disabled={!reason.trim()}
                      onClick={() =>
                        save('documents/' + doc.id + '/review', {
                          decision: d,
                          hash: doc.digest,
                          reason,
                          ...(currentRoute
                            ? { approvalScope: currentRoute }
                            : {}),
                        })
                      }
                    >
                      {d === 'APPROVED' ? 'Approve' : 'Reject'}
                    </Button>
                  ))}
                </div>
              </>
            )}
        </>
      )}
    </Panel>
  );
}
function JournalReview({
  w,
  save,
  review,
  book,
}: {
  w: Workspace;
  save: Save;
  review: boolean;
  book: string;
}) {
  const [id, setId] = useState(''),
    [reason, setReason] = useState('');
  const selected = w.journals?.find((j) => j.id === id);
  return (
    <Panel title="Journal approval matrix">
      <Select
        label="Unposted journal"
        value={id}
        change={setId}
        choices={(w.journals ?? []).map((j) => ({
          value: j.id,
          label: j.reference + ' / ' + j.currency + ' / ' + j.accounting_date,
        }))}
      />
      {review && selected && (
        <>
          <Input
            label="Journal review reason"
            value={reason}
            change={setReason}
          />
          <Button
            disabled={!reason.trim()}
            onClick={() =>
              save('journals/' + id + '/review', {
                hash: selected.subject_hash,
                reason,
              })
            }
          >
            Record journal approval
          </Button>
        </>
      )}
      <Link
        className="underline"
        to={'/apps/finance/general-ledger?view=approvals&book=' + book}
      >
        Open ledger approval and posting
      </Link>
    </Panel>
  );
}
function RetentionArchive({
  w,
  scope,
  identity,
}: {
  w: Workspace;
  scope: Selection;
  identity: string;
}) {
  const [id, setId] = useState('');
  const archive = useQuery({
    queryKey: ['finance-retained-record', identity, scope.bookId, id],
    enabled: !!id,
    retry: false,
    queryFn: async ({ signal }) =>
      (await apiClient.get(api + '/archives/' + id, { params: scope, signal }))
        .data,
  });
  return (
    <>
      <Select
        label="Archived record"
        value={id}
        change={setId}
        choices={(w.archives ?? []).map((r) => ({
          value: r.id,
          label: r.resource + ' / ' + r.record_id + ' / ' + r.archived_at,
        }))}
      />
      {archive.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(archive.error)}
        </p>
      )}
      {archive.data && (
        <>
          <Evidence data={archive.data.contents} />
          <Button
            variant="outline"
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([JSON.stringify(archive.data, null, 2)], {
                  type: 'application/json',
                }),
              );
              const a = document.createElement('a');
              a.href = url;
              a.download = 'retained-' + archive.data.record_id + '.json';
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 0);
            }}
          >
            Download archived record
          </Button>
        </>
      )}
    </>
  );
}
function History({
  w,
  configuration,
}: {
  w: Workspace;
  configuration: boolean;
}) {
  const [filter, setFilter] = useState('');
  const rows = w.events?.filter(
    (e) =>
      configuration ===
        ([
          'MATRIX',
          'OBLIGATION',
          'CYCLE',
          'RETENTION',
          'HOLD',
          'CONTROL',
          'SCHEDULE',
          'MANDATE',
          'TYPE',
          'TEMPLATE',
          'AP_SETTINGS',
          'AP_CATEGORY',
          'AP_BANK',
          'AP_SUPPLIER',
          'AR_POLICY',
          'AR_CATEGORY',
          'AR_PROFILE',
          'AR_PAYER_MANDATE',
          'ASSET_CATEGORY',
          'ASSET_GROUP',
          'ASSET_LOCATION',
          'CASH_BANK',
          'CASH_ACCOUNT',
          'CASH_OFFICE',
          'REPORT_MAPPING',
          'REPORT_TEMPLATE',
          'REPORT_SCHEDULE_INPUT',
        ].includes(e.kind) || e.kind.startsWith('CONFIG_')) &&
      (!filter ||
        [
          e.event_id,
          e.source,
          e.reference,
          e.actor,
          e.actor_name,
          e.role_code,
          e.kind,
          e.reason,
          e.action,
        ]
          .join(' ')
          .toLowerCase()
          .includes(filter.toLowerCase())),
  );
  return (
    <Panel title="Audit history">
      <Input
        label="Search by reference, staff member, ID, action or reason"
        value={filter}
        change={setFilter}
      />
      <Link to="/apps/audit-logs" className="underline">
        Open company audit logs
      </Link>
      {rows?.length ? (
        <div className="overflow-x-auto">
          <Table className="w-full text-left text-sm">
            <TableHeader>
              <TableRow>
                {[
                  'Event ID',
                  'Time',
                  'Record',
                  'Action',
                  'Previous',
                  'New',
                  'Actor / role',
                  'Amount',
                  'Remarks',
                ].map((h) => (
                  <TableHead key={h}>{h}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.event_id}>
                  <TableCell>{r.event_id}</TableCell>
                  <TableCell>
                    {new Date(r.created_at).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    {r.kind} / {r.reference || r.source}
                    {r.reference && (
                      <small className="block text-muted-foreground">
                        {r.source}
                      </small>
                    )}
                  </TableCell>
                  <TableCell>{r.action}</TableCell>
                  <TableCell>{r.previous}</TableCell>
                  <TableCell>{r.next_state}</TableCell>
                  <TableCell>
                    {r.actor_name || r.actor} / {r.role_code}
                    {r.actor_name && r.actor && (
                      <small className="block text-muted-foreground">
                        {r.actor}
                      </small>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.currency} {r.amount && fmt(r.amount)}
                  </TableCell>
                  <TableCell>{r.reason}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : (
        <p>No matching events.</p>
      )}
    </Panel>
  );
}
