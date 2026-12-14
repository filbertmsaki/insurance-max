import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { FINANCIAL_REPORTS, type ReportRow } from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { ViewTab, ViewTabs } from '../pages/workspace-ui';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage } from '@/lib/api-error';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import {
  FinanceBookEmpty,
  FinanceBookWorkspace,
} from '../FinanceBookNavigation';
import {
  Actions,
  Figures,
  Grid,
  Input,
  Select,
  Panel,
  Evidence,
} from './report-fields';
import {
  formatAmount,
  versions,
  type ReportingWorkspace,
  type ReportView,
  type Save,
  type LoadVersion,
  type Version,
  type SaveResult,
} from './report-model';
import { MappingForm, PrepareForm } from './statement-forms';
import { Builder, GroupForm, Schedules } from './advanced-reports';
const path = '/tenant/finance/financial-reporting';
export function FinancialReportingPage() {
  const { user, authorizationContext: a } = useAuthStore();
  const active =
    !!user &&
    a?.scope === 'company' &&
    user.scope === 'company' &&
    a.companyId === user.companyId &&
    a.userId === user.id &&
    a.companyMembershipId === user.companyMembershipId;
  const identity = [
    a?.sessionId,
    a?.companyId,
    a?.userId,
    a?.authorizationVersion,
  ].join('/');
  const books = useQuery({
    queryKey: ['financial-report-books', identity],
    enabled: active,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <main className="space-y-5">
      <PageHeader
        title="Financial reporting"
        description="Statements, disclosures and supporting reports from the posted ledger."
      />
      {books.error && <p role="alert" className="finance-form-error">{getApiErrorMessage(books.error)}</p>}
      {books.isLoading && (
        <div role="status" aria-label="Loading authorized books">
          <Skeleton className="h-64 w-full" />
        </div>
      )}
      {active &&
        books.data &&
        (books.data.length ? (
          <FinanceBookWorkspace books={books.data}>
            {(s) => (
              <Workspace
                key={identity + s.bookId}
                scope={s}
                identity={identity}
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
function FinancialPerformance({
  rows,
  currency,
}: {
  rows: ReportRow[];
  currency: string;
}) {
  const totals = ['INSURANCE_REVENUE', 'SERVICE_RESULT', 'BEFORE_TAX', 'PROFIT']
    .map((k) => rows.find((r) => r.key === k))
    .filter((r): r is ReportRow => !!r);
  const largest = Math.max(...totals.map((r) => Math.abs(Number(r.amount))), 1);
  return (
    <Panel title={'Financial performance in ' + currency}>
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {totals.map((r) => (
          <div key={r.key}>
            <dt className="text-xs font-medium text-slate-500">{r.label}</dt>
            <dd className="mt-0.5 text-[22px] font-semibold leading-tight tabular-nums text-slate-900">
              {formatAmount(r.amount)}
            </dd>
            <div
              aria-hidden="true"
              className="mt-2 h-1.5 rounded-full bg-slate-100"
            >
              <div
                className={
                  'h-full rounded-full ' +
                  (Number(r.amount) < 0 ? 'bg-red-500' : 'bg-primary-600')
                }
                style={{
                  width: (Math.abs(Number(r.amount)) / largest) * 100 + '%',
                }}
              />
            </div>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
function Workspace({
  scope,
  identity,
  permissions,
}: {
  scope: FoundationScope;
  identity: string;
  permissions: string[];
}) {
  const qc = useQueryClient(),
    [search, setSearch] = useSearchParams(),
    requested = search.get('view'),
    doc = search.get('doc') ?? '',
    templateId = search.get('template') ?? '';
  const [reviewId, setReview] = useState(search.get('record') ?? ''),
    [reason, setReason] = useState(''),
    [notice, setNotice] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [dimension, setDimension] = useState(''),
    [value, setValue] = useState(''),
    [drill, setDrill] = useState<ReportRow | null>(null);
  const params = { legalEntityId: scope.legalEntityId, bookId: scope.bookId },
    qk = ['financial-reporting', identity, scope.bookId];
  const workspace = useQuery({
    queryKey: [...qk, 'workspace'],
    queryFn: async ({ signal }) =>
      (await apiClient.get<ReportingWorkspace>(path, { params, signal })).data,
  });
  const w = workspace.data,
    canPrepare =
      !w?.visibility && permissions.includes('finance-foundation:prepare'),
    canReview =
      !w?.visibility && permissions.includes('finance-foundation:review');
  const scoped = [
    'trial',
    'ledger',
    'profit',
    'position',
    'equity',
    'cash',
    'comparative',
    'branch',
    'department',
    'product',
    'costCentre',
    'tax',
    'insurance',
    'custom',
    'receivables',
    'payables',
    'assets',
  ];
  const section =
    w?.visibility && (!requested || !scoped.includes(requested))
      ? 'profit'
      : (requested ?? 'position');
  function go(changes: Record<string, string>) {
    const next = new URLSearchParams(search);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    setSearch(next);
    setDrill(null);
    setError('');
  }
  const snapshots =
    w?.documents.filter((v) =>
      section === 'group'
        ? v.kind === 'GROUP'
        : ['PACK', 'GROUP'].includes(v.kind),
    ) ?? [];
  const selected =
    doc && snapshots.some((v) => v.id === doc)
      ? doc
      : doc && section !== 'group'
        ? ''
        : snapshots.find(
            (v) =>
              v.state === 'APPROVED' &&
              (section === 'group' || v.kind === 'PACK'),
          )?.id ||
          snapshots[0]?.id ||
          '';
  const reportSection =
    (FINANCIAL_REPORTS.some((r) => r[2] === section) &&
      section !== 'schedules') ||
    section === 'all';
  const selectedVersion = snapshots.find((v) => v.id === selected);
  const showReport =
    reportSection &&
    !!selected &&
    !!selectedVersion &&
    (section !== 'custom' || !!templateId) &&
    (section !== 'group' || selectedVersion.kind === 'GROUP');
  const reportParams = {
    ...params,
    section,
    templateId: templateId || undefined,
    dimension: dimension && value ? dimension : undefined,
    value: value || undefined,
  };
  const report = useQuery({
    queryKey: [
      ...qk,
      'report',
      selected,
      section,
      templateId,
      dimension,
      value,
    ],
    enabled: showReport,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ReportView>(
          path + '/versions/' + selected + '/report',
          { params: reportParams, signal },
        )
      ).data,
  });
  const journal = useQuery({
    queryKey: [...qk, 'drill', selected, dimension, value],
    enabled: !!drill,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ReportView>(
          path + '/versions/' + selected + '/report',
          { params: { ...reportParams, section: 'ledger' }, signal },
        )
      ).data,
  });
  const evidence = useQuery({
    queryKey: [...qk, 'review', reviewId],
    enabled: section === 'review' && !!reviewId,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Version & { payload: unknown }>(
          path + '/versions/' + reviewId,
          { params, signal },
        )
      ).data,
  });
  const save: Save = async (action, input) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const { data } = await apiClient.post<SaveResult>(path + '/' + action, {
        scope: params,
        input,
      });
      await qc.invalidateQueries({ queryKey: qk });
      setNotice(
        data.state === 'APPROVED'
          ? 'Version approved.'
          : data.state === 'REJECTED'
            ? 'Version rejected.'
            : data.version
              ? 'Version ' + data.version + ' saved for review.'
              : 'Saved.',
      );
      if (data.version && data.state === 'PENDING') {
        setReview(data.id);
        if (data.kind === 'PACK' || data.kind === 'GROUP')
          go({
            doc: data.id,
            view: data.kind === 'GROUP' ? 'group' : 'position',
          });
        else go({ view: 'review' });
      }
      return data;
    } catch (e) {
      setError(getApiErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  const load: LoadVersion = async <T,>(id: string) => {
    try {
      return (
        await apiClient.get<Version & { payload: T }>(
          path + '/versions/' + id,
          { params },
        )
      ).data;
    } catch (e) {
      setError(getApiErrorMessage(e));
    }
  };
  async function download(format: string) {
    setError('');
    try {
      const res = await apiClient.get(
        path + '/versions/' + selected + '/export',
        { params: { ...reportParams, format }, responseType: 'blob' },
      );
      const url = URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download =
        section +
        '-' +
        selectedVersion?.ends +
        '-v' +
        selectedVersion?.version +
        '.' +
        format.toLowerCase();
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(getApiErrorMessage(e));
    }
  }
  if (workspace.error)
    return <p role="alert" className="finance-form-error">{getApiErrorMessage(workspace.error)}</p>;
  if (!w)
    return (
      <div role="status" aria-label="Loading financial reporting">
        <Skeleton className="h-64 w-full" />
      </div>
    );
  const templates = versions(
    w.documents.filter((v) => v.kind === 'TEMPLATE' && v.state === 'APPROVED'),
  );
  const allowed = FINANCIAL_REPORTS.filter(
    (r) => !w.visibility || scoped.includes(r[2]),
  );
  const activeView =
    w.visibility && !scoped.includes(section) ? 'profit' : section;
  return (
    <div className="space-y-5">
      <ViewTabs label="Financial reporting tasks">
        {[
          ['Reports', w.visibility ? 'profit' : 'position'],
          ...(canPrepare
            ? [
                ['Account mappings', 'mapping'],
                ['Prepare statements', 'prepare'],
              ]
            : []),
          ...(!w.visibility ? [['Review and history', 'review']] : []),
          ['Custom reports', 'custom'],
          ...(!w.visibility
            ? [
                ['Consolidation', 'group'],
                ['Distribution', 'schedules'],
              ]
            : []),
        ].map(([label, v]) => (
          <ViewTab
            key={label}
            active={section === v}
            onClick={() => go({ view: v })}
          >
            {label}
          </ViewTab>
        ))}
      </ViewTabs>
      {error && (
        <p role="alert" className="finance-form-error">
          {error}
        </p>
      )}
      {notice && <p role="status" className="finance-form-success">{notice}</p>}
      <fieldset disabled={busy} className="min-w-0 space-y-5">
        {activeView === 'mapping' && canPrepare && (
          <MappingForm w={w} save={save} load={load} />
        )}
        {activeView === 'prepare' && canPrepare && (
          <PrepareForm w={w} save={save} load={load} />
        )}
        {activeView === 'review' && !w.visibility && (
          <Panel title="Review and version history">
            <Select
              label="Reporting version"
              value={reviewId}
              change={setReview}
              choices={versions(w.documents)}
            />
            {evidence.error && (
              <p role="alert" className="finance-form-error">{getApiErrorMessage(evidence.error)}</p>
            )}
            {evidence.data && (
              <>
                <p className="flex flex-wrap items-center gap-2 text-[13px] text-slate-600">
                  <StatusBadge status={evidence.data.state} />
                  <span>
                    Version {evidence.data.version} ·{' '}
                    <span className="break-all font-mono text-xs">
                      {evidence.data.subject_hash}
                    </span>
                  </span>
                </p>
                {['PACK', 'GROUP'].includes(evidence.data.kind) && (
                  <Button
                    variant="outline"
                    onClick={() => go({ view: 'all', doc: reviewId })}
                  >
                    Inspect all statement figures
                  </Button>
                )}
                <details
                  open
                  className="rounded-lg border border-slate-200 p-4 text-[13px]"
                >
                  <summary className="cursor-pointer text-sm font-semibold text-slate-900">
                    Submitted evidence
                  </summary>
                  <div className="mt-3">
                    <Evidence data={evidence.data.payload} />
                  </div>
                </details>
                {evidence.data.reason && (
                  <p className="text-[13px] text-slate-600">
                    Review decision · {evidence.data.reason}
                  </p>
                )}
                {canReview && evidence.data.state === 'PENDING' && (
                  <>
                    <Input
                      label="Review reason"
                      value={reason}
                      change={setReason}
                    />
                    <Actions>
                      {['REJECTED', 'APPROVED'].map((d) => (
                        <Button
                          key={d}
                          variant={d === 'APPROVED' ? 'default' : 'outline'}
                          disabled={!reason.trim()}
                          onClick={() =>
                            void save('versions/' + reviewId + '/review', {
                              hash: evidence.data.subject_hash,
                              decision: d,
                              reason,
                            })
                          }
                        >
                          {d === 'APPROVED'
                            ? 'Approve version'
                            : 'Reject version'}
                        </Button>
                      ))}
                    </Actions>
                  </>
                )}
              </>
            )}
          </Panel>
        )}
        {activeView === 'schedules' && !w.visibility && (
          <Schedules
            w={w}
            canPrepare={canPrepare}
            canReview={canReview}
            save={save}
          />
        )}
        {reportSection && (
          <Panel title="Read financial reports">
            <Grid>
              <Select
                label="Report section"
                value={activeView}
                choices={[
                  ...(!w.visibility
                    ? [{ value: 'all', label: 'Complete statement pack' }]
                    : []),
                  ...allowed
                    .filter((r) => r[2] !== 'schedules')
                    .map((r) => ({
                      value: r[2],
                      label: r[1],
                    })),
                ]}
                change={(v) => {
                  setDimension('');
                  setValue('');
                  go({ view: v });
                }}
              />
              <Select
                label="Statement pack"
                value={selected}
                choices={versions(snapshots)}
                change={(v) => go({ doc: v })}
              />
              {section === 'custom' && (
                <Select
                  label="Approved custom report"
                  value={templateId}
                  choices={templates}
                  change={(v) => go({ template: v })}
                />
              )}
            </Grid>
            {scoped.includes(section) && (
              <Grid>
                <Select
                  label="Filter by dimension"
                  empty="Whole authorized scope"
                  value={dimension}
                  choices={w.dimensions
                    .filter((d) =>
                      [
                        'BRANCH',
                        'DEPARTMENT',
                        'COST_CENTRE',
                        'PRODUCT',
                      ].includes(d.code),
                    )
                    .map((d) => ({ value: d.code, label: d.label }))}
                  change={(v) => {
                    setDimension(v);
                    setValue('');
                    setDrill(null);
                  }}
                />
                {dimension && (
                  <Select
                    label="Dimension value"
                    value={value}
                    choices={[
                      ...(w.dimensions.find((d) => d.code === dimension)
                        ?.options ?? []),
                      { value: 'Unassigned', label: 'Unassigned' },
                    ]}
                    change={setValue}
                  />
                )}
              </Grid>
            )}
            {!snapshots.length && (
              <p className="text-[13px] text-slate-600">
                {section === 'group'
                  ? 'Prepare a consolidated group from approved entity statements.'
                  : 'Generate the first statement pack after approving its account mapping.'}
              </p>
            )}
            {doc && !selected && (
              <p role="alert" className="finance-form-error">
                This statement version is unavailable in the selected book.
              </p>
            )}
            {report.error && showReport && (
              <p role="alert" className="finance-form-error">{getApiErrorMessage(report.error)}</p>
            )}
            {report.isFetching && (
              <p role="status" className="text-[13px] text-slate-500">
                Reading report…
              </p>
            )}
            {showReport && report.data && (
              <>
                <p className="text-[13px] text-slate-600">
                  {report.data.identity && (
                    <>
                      {report.data.identity.legalName} ·{' '}
                      {report.data.identity.bookCode} ·{' '}
                    </>
                  )}
                  {report.data.scopeLabel && <>{report.data.scopeLabel} · </>}
                  {report.data.status} · {report.data.basis} ·{' '}
                  {report.data.currency} · {report.data.from} to{' '}
                  {report.data.to} · Version {report.data.version}
                </p>
                {report.data.comparisonPeriod && (
                  <p className="text-[13px] text-slate-600">
                    Comparative period {report.data.comparisonPeriod.from} —{' '}
                    {report.data.comparisonPeriod.to}
                  </p>
                )}
                {report.data.positionComparisonPeriod && (
                  <p className="text-[13px] text-slate-600">
                    Comparative financial position at{' '}
                    {report.data.positionComparisonPeriod.to}
                  </p>
                )}
                {!!report.data.issues.length && (
                  <ul
                    className="finance-form-error list-disc pl-8"
                    role="alert"
                  >
                    {report.data.issues.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                )}
                {report.data.comparisonReason && (
                  <p className="text-[13px] text-slate-600">Comparative basis · {report.data.comparisonReason}</p>
                )}
                <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
                  {['PDF', 'XLSX', 'CSV'].map((f) => (
                    <Button
                      variant={
                        f === search.get('format') ? 'default' : 'outline'
                      }
                      key={f}
                      onClick={() => void download(f)}
                    >
                      Download {f}
                    </Button>
                  ))}
                  {!w.visibility && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        setReview(selected);
                        go({ view: 'review' });
                      }}
                    >
                      Review this version
                    </Button>
                  )}
                </div>
              </>
            )}
          </Panel>
        )}
        {showReport && section === 'profit' && report.data?.tables.profit && (
          <FinancialPerformance
            rows={report.data.tables.profit}
            currency={report.data.currency}
          />
        )}
        {showReport &&
          report.data &&
          Object.entries(report.data.tables).map(([k, rows]) => (
            <Figures
              key={selected + k}
              section={k}
              rows={rows}
              selectedColumns={report.data.columns}
              drill={setDrill}
            />
          ))}
        {drill && (
          <>
            <div className="flex justify-end">
              <Button variant="outline" onClick={() => setDrill(null)}>
                Close journal detail
              </Button>
            </div>
            {journal.error && (
              <p role="alert" className="finance-form-error">{getApiErrorMessage(journal.error)}</p>
            )}
            {journal.data && (
              <Figures
                section="ledger"
                rows={journal.data.tables.ledger.filter(
                  (r) =>
                    (drill.drillLines
                      ? !!r.drillLines?.some((k) =>
                          drill.drillLines!.includes(k),
                        )
                      : !drill.accounts?.length ||
                        r.accounts?.some((a) => drill.accounts?.includes(a))) &&
                    (!drill.journals ||
                      drill.journals.includes(r.reference ?? '')) &&
                    (!drill.periodOnly || !r.openingEvidence) &&
                    Object.entries(drill.dimensions ?? {}).every(
                      ([k, v]) =>
                        (r.dimensions?.[k as keyof typeof r.dimensions] ??
                          'Unassigned') === v,
                    ),
                )}
              />
            )}
          </>
        )}
        {activeView === 'custom' && canPrepare && (
          <Builder w={w} save={save} load={load} />
        )}
        {activeView === 'group' && canPrepare && (
          <GroupForm w={w} book={scope.bookId} save={save} />
        )}
      </fieldset>
    </div>
  );
}
