import { Checkbox } from '@/components/ui/checkbox';
import { useSearchParams } from 'react-router-dom';
import { useFinanceReportFilters, useFinanceView } from '../use-finance-view';
import {
  FinanceBookEmpty,
  FinanceBookWorkspace,
} from '../FinanceBookNavigation';
import { useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { StaticTable, ViewTab, ViewTabs } from '../pages/workspace-ui';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import { Field, DocumentField } from '../journals/GlFields';
import type { Evidence } from '../journals/gl-form';
import { OperatingPostings } from '../setup/OperatingPostings';
import { ApEvidenceUpload } from '../payables/ApEvidenceUpload';
import { downloadCsv } from '../payables/ap-export';
import { ClassRevaluation } from './ClassRevaluation';
import { AssetForm } from './AssetForm';
import {
  carrying,
  format,
  operations,
  ownershipLabels,
  type Register,
  type Report,
  type Save,
  type Kind,
  type FaDocument,
} from './asset-model';
const url = '/tenant/finance/fixed-assets';
function Table({
  head,
  rows,
  title,
  action,
  bare = false,
}: {
  head: string[];
  rows: ReactNode[][];
  title?: string;
  action?: ReactNode;
  /** Render without a card, for tables inside an existing section. */
  bare?: boolean;
}) {
  const table = (
    <StaticTable columns={head} rows={rows} empty="No matching records." />
  );
  if (bare)
    return (
      <div className="overflow-hidden rounded-md border border-slate-200">
        {table}
      </div>
    );
  return title ? (
    <SectionCard title={title} action={action} flush>
      {table}
    </SectionCard>
  ) : (
    <Card className="overflow-hidden">{table}</Card>
  );
}
export function FixedAssetsPage() {
  const { user, authorizationContext: a } = useAuthStore();
  const active =
    !!user &&
    !!a &&
    a.userId === user.id &&
    a.companyId === user.companyId &&
    a.companyMembershipId === user.companyMembershipId &&
    a.scope === 'company' &&
    user.scope === 'company';
  const identity = [
    a?.sessionId,
    a?.companyId,
    a?.userId,
    a?.authorizationVersion,
  ].join('/');
  const books = useQuery({
    queryKey: ['fixed-asset-books', identity],
    enabled: active,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <main className="space-y-5">
      <PageHeader title="Fixed assets" />
      {books.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(books.error)}
        </p>
      )}
      {active && books.data?.length ? (
        <FinanceBookWorkspace books={books.data}>
          {(s) => (
            <Workspace
              key={identity + s.bookId}
              scope={s}
              identity={identity}
              permissions={a.permissions}
              user={user.id}
              company={user.companyId!}
            />
          )}
        </FinanceBookWorkspace>
      ) : books.isLoading ? (
        <Skeleton
          role="status"
          aria-label="Loading accounting books"
          className="h-64 w-full"
        />
      ) : active && !books.error ? (
        <FinanceBookEmpty />
      ) : null}
    </main>
  );
}
function Workspace({
  scope,
  identity,
  permissions,
  user,
  company,
}: {
  scope: FoundationScope;
  identity: string;
  permissions: string[];
  user: string;
  company: string;
}) {
  const qc = useQueryClient(),
    s = { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
    key = ['fixed-assets', identity, scope.bookId];
  const [params] = useSearchParams();
  const filters = useFinanceReportFilters();
  const isRegister =
    !params.has('view') || params.get('view') === 'asset-register';
  const asOf = isRegister ? filters.to : '',
    branch = isRegister ? filters.branch : '',
    currency = isRegister ? filters.currency : '';
  const query = useQuery({
    queryKey: [...key, asOf, branch, currency],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Register>(url, {
          params: {
            ...s,
            asOf: asOf || undefined,
            branch: branch || undefined,
            currency: currency || undefined,
          },
          signal,
        })
      ).data,
  });
  const [code, C] = useState(''),
    [search, S] = useState(''),
    [notice, N] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: key });
  const mutation = useMutation({
    mutationFn: async (v: { path: string; body: Record<string, unknown> }) =>
      (await apiClient.post(url + v.path, { ...v.body, scope: s })).data,
    onSuccess: async () => {
      await refresh();
      N('Saved.');
    },
  });
  const save: Save = (path, body) => {
    N('');
    return mutation.mutateAsync({ path, body });
  };
  const w = query.data,
    prepare = permissions.includes('finance-foundation:prepare'),
    review = permissions.includes('finance-foundation:review');
  const tabs = [
    'Asset register',
    'Setup',
    ...(prepare ? ['New document'] : []),
    'Review and history',
    'Depreciation',
    'Class revaluation',
    'Reports',
    'GL approvals',
  ];
  const { view: tab, openView: T, action } = useFinanceView(tabs);
  const form = Object.hasOwn(operations, action) ? (action as Kind) : 'ACQUIRE';
  if (!w)
    return query.error ? (
      <p role="alert" className="finance-form-error">
        {getApiErrorMessage(query.error)}
      </p>
    ) : (
      <Skeleton
        role="status"
        aria-label="Loading fixed assets"
        className="h-96 w-full"
      />
    );
  const fmt = (n: string | number) => format(n, w.scale),
    asset = w.assets.find((a) => a.code === code);
  const change = (tab: string, action?: Kind) => {
    T(tab, action);
    N('');
    mutation.reset();
  };
  return (
    <section className="space-y-5">
      <ViewTabs label="Fixed asset workspace">
        {tabs.map((t) => (
          <ViewTab key={t} active={t === tab} onClick={() => change(t)}>
            {t}
          </ViewTab>
        ))}
      </ViewTabs>
      {mutation.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(mutation.error)}
        </p>
      )}
      {notice && (
        <p role="status" className="finance-form-success">
          {notice}
        </p>
      )}
      {tab === 'Asset register' && (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            <Field
              label="Register as of"
              type="date"
              value={asOf || w.today}
              change={(v) => filters.change('to', v)}
            />
            <Field
              label="Branch"
              emptyOptionLabel="All branches"
              value={branch}
              options={
                w.dimensions?.find((d) => d.code === 'BRANCH')?.options ?? []
              }
              change={(v) => filters.change('branch', v)}
            />
            <Field
              label="Currency"
              emptyOptionLabel="All currencies"
              value={currency}
              options={(w.currencies ?? [w.currency]).map((value) => ({
                value,
                label: value,
              }))}
              change={(v) => filters.change('currency', v)}
            />
          </div>
          {[
            { title: 'Leases requiring review', rows: w.leaseReview },
            {
              title: 'Owned assets requiring an estimate review',
              rows: w.ownedAssetReview,
            },
          ].map(({ title, rows }) =>
            rows?.length ? (
              <section key={title} aria-label={title}>
                <Table
                  title={title}
                  head={['Asset', 'Finance review']}
                  rows={rows.map((x) => [
                    <button className="underline" onClick={() => C(x.code)}>
                      {x.code}
                    </button>,
                    x.reasons.join(' '),
                  ])}
                />
              </section>
            ) : null,
          )}
          <div className="max-w-sm">
            <Field label="Find an asset" value={search} change={S} />
          </div>
          <Table
            head={[
              'Asset',
              'Name',
              'Location',
              'Status',
              'Cost (' + w.currency + ')',
              'Depreciation',
              'Carrying amount',
            ]}
            rows={w.assets
              .filter((a) =>
                [a.code, a.name, a.serial, a.category, a.location].some((v) =>
                  v.toLowerCase().includes(search.toLowerCase()),
                ),
              )
              .map((a) => [
                <button className="underline" onClick={() => C(a.code)}>
                  {a.code}
                </button>,
                a.name,
                a.location,
                <StatusBadge status={a.status} />,
                fmt(a.status === 'ACQUIRED' ? a.sourceCost : a.cost),
                fmt(a.accumulated),
                fmt(carrying(a)),
              ])}
          />
          {asset && (
            <SectionCard title={asset.name} contentClassName="space-y-4">
              <KeyValueGrid
                columns={4}
                items={[
                  { label: 'Category', value: asset.category },
                  { label: 'Group', value: asset.group },
                  { label: 'Serial', value: asset.serial },
                  {
                    label: 'Custodian',
                    value: w.staff.find((s) => s.id === asset.custodian)?.label,
                  },
                  { label: 'Available for use', value: asset.inService },
                  { label: 'Depreciated through', value: asset.through },
                  { label: 'Maintenance due', value: asset.maintenance?.due },
                  {
                    label: 'Last verification',
                    value:
                      asset.verified &&
                      asset.verified.date + ' · ' + asset.verified.result,
                  },
                ]}
              />
              {w.documents.some(
                (d) =>
                  d.code === asset.code &&
                  d.kind === 'ASSIGN' &&
                  d.state === 'POSTED',
              ) && (
                <details className="text-sm">
                  <summary className="cursor-pointer font-medium text-slate-900">
                    Custody history
                  </summary>
                  <Table
                    bare
                    head={[
                      'Effective date',
                      'Reference',
                      'Assigned custodian',
                      'Evidence version',
                    ]}
                    rows={w.documents
                      .filter(
                        (d) =>
                          d.code === asset.code &&
                          d.kind === 'ASSIGN' &&
                          d.state === 'POSTED',
                      )
                      .map((d) => [
                        d.effective_date,
                        d.reference,
                        w.staff.find((s) => s.id === d.plan.asset?.custodian)
                          ?.label ?? d.plan.asset?.custodian,
                        d.input.evidence.id,
                      ])}
                  />
                </details>
              )}
              {asset.verified &&
                ['MISSING', 'DAMAGED'].includes(asset.verified.result) && (
                  <p
                    role="status"
                    className="rounded-lg border border-warning-border bg-warning-bg px-3 py-2 text-sm text-amber-800"
                  >
                    Verification follow-up required · {asset.verified.note}
                  </p>
                )}
              {asset.verified?.resolves && (
                <p>
                  Follow-up to {asset.verified.resolves} · {asset.verified.note}
                </p>
              )}
              {asset.exemption && (
                <p>
                  {asset.exemption.basis.replace('_', ' ')} lease through{' '}
                  {asset.exemption.end} · Recorded rent {w.currency}{' '}
                  {fmt(asset.exemption.expense)}
                </p>
              )}
              {asset.ownership && (
                <p>
                  Ownership recorded {asset.ownership.date} ·{' '}
                  {ownershipLabels[asset.ownership.basis]} · Depreciation ends{' '}
                  {asset.end ?? '—'}
                </p>
              )}
              {asset.lease && (
                <>
                  <p>
                    Depreciation basis ·{' '}
                    {
                      ownershipLabels[
                        asset.lease.ownershipBasis ?? 'UNCONFIRMED'
                      ]
                    }
                  </p>
                  <p>
                    Economic useful life ends {asset.lease.usefulLifeEnd ?? '—'}{' '}
                    · Depreciation ends {asset.end ?? '—'}
                  </p>
                  {asset.lease.ownershipBasis === 'UNCONFIRMED' && (
                    <p>
                      Confirm the agreement when posting depreciation or
                      revising the depreciation estimate.
                    </p>
                  )}
                  <h3 className="text-sm font-semibold text-slate-900">
                    Lease schedule · {w.currency} {fmt(asset.lease.liability)}{' '}
                    outstanding
                  </h3>
                  <Table
                    bare
                    head={[
                      'Due',
                      'Opening',
                      'Interest',
                      'Interest accrued',
                      'Through',
                      'Payment',
                      'Closing',
                      'Status',
                    ]}
                    rows={asset.lease.schedule.map((p, i) => [
                      p.date,
                      fmt(p.opening),
                      fmt(p.interest),
                      fmt(p.accrued ? p.interest : (p.accruedInterest ?? '0')),
                      p.accruedThrough ?? (p.accrued ? p.date : ''),
                      fmt(p.payment),
                      fmt(p.closing),
                      i < asset.lease!.index
                        ? 'Settled'
                        : p.accrued
                          ? 'Interest accrued'
                          : p.accruedThrough
                            ? 'Partly accrued'
                            : 'Scheduled',
                    ])}
                  />
                </>
              )}
              <Table
                bare
                head={['Date', 'Operation', 'Reference', 'Status']}
                rows={w.documents
                  .filter((d) => d.code === asset.code && !d.plan.master)
                  .map((d) => [
                    d.effective_date,
                    operations[d.kind],
                    d.reference,
                    <StatusBadge status={d.state} />,
                  ])}
              />
            </SectionCard>
          )}
        </>
      )}
      {tab === 'Setup' && (
        <Table
          title="Groups, locations and categories"
          action={
            prepare &&
            (['GROUP', 'LOCATION', 'CATEGORY'] as const).map((k) => (
              <Button
                size="sm"
                variant="outline"
                key={k}
                onClick={() => {
                  change('New document', k);
                }}
              >
                New {k.toLowerCase()}
              </Button>
            ))
          }
          head={[
            'Type',
            'Code',
            'Name',
            'Effective',
            'Status',
            'Policy or branch',
          ]}
          rows={w.documents
            .filter((d) => d.plan.master)
            .map((d) => [
              operations[d.kind],
              d.code,
              d.plan.master!.name,
              d.effective_date,
              <StatusBadge status={d.state} />,
              d.plan.master!.policy
                ? [
                    d.plan.master!.policy.method,
                    d.plan.master!.policy.life + ' months',
                    d.plan.master!.policy.model,
                  ].join(' · ')
                : d.plan.master!.branch,
            ])}
        />
      )}
      {tab === 'New document' && prepare && (
        <Card className="space-y-5 p-5">
          <AssetForm
            initial={form}
            onKindChange={(kind) => change('New document', kind)}
            scope={s}
            identity={identity}
            w={w}
            save={save}
            busy={mutation.isPending}
          />
          <div className="finance-form-section">
            <ApEvidenceUpload
              companyId={company}
              refresh={refresh}
              documentType="FIXED_ASSET_EVIDENCE"
            />
          </div>
        </Card>
      )}
      {tab === 'Review and history' && (
        <Review
          w={w}
          user={user}
          prepare={prepare}
          review={review}
          save={save}
          busy={mutation.isPending}
        />
      )}
      {tab === 'Depreciation' && (
        <Depreciation
          w={w}
          prepare={prepare}
          save={save}
          busy={mutation.isPending}
        />
      )}
      {tab === 'Class revaluation' && (
        <>
          <ValuationProgress valuations={w.valuations} />
          {prepare && (
            <SectionCard title="Class revaluation">
              <ClassRevaluation w={w} save={save} busy={mutation.isPending} />
            </SectionCard>
          )}
        </>
      )}
      {tab === 'Reports' && <Reports w={w} scope={s} identity={identity} />}
      {tab === 'GL approvals' && (
        <OperatingPostings
          scope={scope}
          canApprove={permissions.includes('finance-foundation:accept-journal')}
          onDecision={() => void refresh()}
        />
      )}
    </section>
  );
}
function Review({
  w,
  user,
  prepare,
  review,
  save,
  busy,
}: {
  w: Register;
  user: string;
  prepare: boolean;
  review: boolean;
  save: Save;
  busy: boolean;
}) {
  const [recordParams] = useSearchParams();
  const [selected, set] = useState(recordParams.get('record') ?? ''),
    [reason, R] = useState('');
  const d = w.documents.find((x) => x.id === selected);
  const act = (r: FaDocument, decision: string) =>
    void save(
      '/' + r.id + '/' + decision,
      decision === 'post' ? {} : { reason },
    ).catch(() => {});
  return (
    <div className="space-y-5">
      <Table
        head={[
          'Document',
          'Asset or setup',
          'Operation',
          'Effective',
          'Status',
        ]}
        rows={w.documents.map((r) => [
          <button
            className="underline"
            onClick={() => {
              set(r.id);
              R('');
            }}
          >
            {'FA-' + r.sequence + ' · ' + r.reference}
          </button>,
          r.code,
          operations[r.kind],
          r.effective_date,
          <StatusBadge status={r.state} />,
        ])}
      />
      {d && (
        <SectionCard
          title={operations[d.kind] + ' · ' + d.code}
          action={<StatusBadge status={d.state} />}
          contentClassName="space-y-3 text-sm text-slate-700"
        >
          <p>
            {d.reference} · {w.currency} {format(d.plan.amount, w.scale)} ·{' '}
            {d.state}
          </p>
          <p>
            Evidence ·{' '}
            {w.evidence.find((e) => e.id === d.input.evidence.id)?.title ??
              d.input.evidence.id}
          </p>
          {d.input.note && <p>{d.input.note}</p>}
          {d.reason && <p>Decision · {d.reason}</p>}
          {d.journal_id && <p>Posted journal · {d.journal_id}</p>}
          <dl className="grid gap-4 text-sm sm:grid-cols-2 xl:grid-cols-3">
            {Object.entries(d.input)
              .filter(
                ([k, v]) =>
                  ![
                    'code',
                    'kind',
                    'requestKey',
                    'evidence',
                    'reference',
                    'date',
                    'note',
                  ].includes(k) &&
                  v != null &&
                  v !== '',
              )
              .map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs font-medium text-slate-500">
                    {k.replace(/([a-z])([A-Z])/g, '$1 $2')}
                  </dt>
                  <dd className="mt-0.5 break-words text-slate-900">
                    {typeof v === 'object'
                      ? Object.entries(v)
                          .map(([key, x]) => key + ' = ' + x)
                          .join(', ')
                      : String(v)}
                  </dd>
                </div>
              ))}
          </dl>
          {d.plan.lines.length > 0 && (
            <Table
              bare
              head={['Posting role', 'Debit', 'Credit', 'Branch']}
              rows={d.plan.lines.map((l) => [
                l.role,
                format(l.debit, w.scale),
                format(l.credit, w.scale),
                l.dimensions.BRANCH,
              ])}
            />
          )}
          {(d.state === 'PENDING' || d.state === 'APPROVED') && (
            <div className="finance-form-section flex flex-wrap items-end gap-2">
              <Field label="Decision reason" value={reason} change={R} />
              {review &&
                d.state === 'PENDING' &&
                d.maker_id !== user &&
                ['approve', 'reject'].map((action) => (
                  <Button
                    key={action}
                    disabled={busy || !reason.trim()}
                    onClick={() => act(d, action)}
                  >
                    {action === 'approve' ? 'Approve' : 'Reject'}
                  </Button>
                ))}
              {prepare && d.maker_id === user && (
                <>
                  <Button
                    variant="outline"
                    disabled={busy || !reason.trim()}
                    onClick={() => act(d, 'cancel')}
                  >
                    Withdraw
                  </Button>
                  {d.state === 'APPROVED' && !d.candidate_id && (
                    <Button disabled={busy} onClick={() => act(d, 'post')}>
                      Submit to GL approvals
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
function ValuationProgress({
  valuations = [],
}: {
  valuations?: Register['valuations'];
}) {
  return (
    <Table
      title="Class valuation completion"
      head={[
        'Reference',
        'Class',
        'Effective date',
        'State',
        'Posted / total',
        'Outstanding assets',
      ]}
      rows={valuations.map((v) => [
        v.reference,
        v.category,
        v.effective_date,
        <StatusBadge status={v.state} />,
        v.posted + ' / ' + v.total,
        v.outstanding.join(', '),
      ])}
    />
  );
}
function Depreciation({
  w,
  prepare,
  save,
  busy,
}: {
  w: Register;
  prepare: boolean;
  save: Save;
  busy: boolean;
}) {
  const [cost, C] = useState('1200000'),
    [residual, R] = useState('0'),
    [life, L] = useState('4'),
    [ref, F] = useState(''),
    [date, D] = useState(w.today),
    [codes, S] = useState<string[]>([]),
    [ev, E] = useState<Evidence>(),
    [key, K] = useState(() => crypto.randomUUID());
  const annual = (Number(cost) - Number(residual)) / Number(life),
    eligible = w.depreciation.filter((x) => x.date === date);
  const execute = async () => {
    try {
      await save('/depreciation-run', {
        input: { date, reference: ref, requestKey: key, codes, evidence: ev },
      });
      S([]);
      K(crypto.randomUUID());
    } catch {
      /* Server error is shown in the workspace. */
    }
  };
  return (
    <div className="space-y-5">
      <SectionCard
        title="Straight-line depreciation calculator"
        contentClassName="space-y-3"
      >
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Acquisition cost" value={cost} change={C} />
          <Field label="Residual value" value={residual} change={R} />
          <Field label="Useful life in years" value={life} change={L} />
        </div>
        {Number(cost) >= 0 &&
          Number(residual) >= 0 &&
          Number(life) > 0 &&
          annual >= 0 &&
          Number.isFinite(annual) && (
            <p className="text-sm text-slate-700">
              Annual depreciation {w.currency} {format(annual, w.scale)} ·
              Monthly depreciation {w.currency} {format(annual / 12, w.scale)}
            </p>
          )}
      </SectionCard>
      <Table
        title="Next charges"
        head={['Asset', 'Through', 'Depreciation (' + w.currency + ')']}
        rows={w.depreciation.map((d) => [
          d.code,
          d.date,
          format(d.amount, w.scale),
        ])}
      />
      {prepare && (
        <SectionCard title="Depreciation run" contentClassName="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Depreciation run date"
              type="date"
              value={date}
              change={(v) => {
                D(v);
                S([]);
                K(crypto.randomUUID());
              }}
            />
            <Field label="Run reference" value={ref} change={F} />
          </div>
          {eligible.length > 0 && (
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {eligible.map((x) => (
                <label key={x.code} className="inline-flex gap-2">
                  <Checkbox
                    className="finance-choice-control"
                    checked={codes.includes(x.code)}
                    onCheckedChange={(checked) =>
                      S(
                        checked === true
                          ? [...codes, x.code]
                          : codes.filter((c) => c !== x.code),
                      )
                    }
                  />
                  {x.code}
                </label>
              ))}
            </div>
          )}
          <DocumentField w={{ documents: w.evidence }} value={ev} change={E} />
          <div className="flex justify-end">
            <Button
              disabled={busy || !ev || !ref.trim() || !codes.length}
              onClick={() => void execute()}
            >
              Prepare selected charges
            </Button>
          </div>
        </SectionCard>
      )}
    </div>
  );
}
function Reports({
  w,
  scope,
  identity,
}: {
  w: Register;
  scope: { bookId: string; legalEntityId: string };
  identity: string;
}) {
  const [from, F] = useState(w.today.slice(0, 7) + '-01'),
    [to, T] = useState(w.today);
  const report = useQuery({
    queryKey: ['fixed-assets', identity, scope.bookId, 'report', from, to],
    enabled: !!from && !!to && from <= to,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Report>(url + '/reports', {
          params: { ...scope, from, to },
          signal,
        })
      ).data,
  });
  const r = report.data,
    columns = [
      'Asset',
      'Name',
      'Group',
      'Location',
      'Status',
      'Cost',
      'Accumulated depreciation',
      'Impairment',
      'Carrying amount',
    ],
    rows =
      r?.assets.map((a) => [
        a.code,
        a.name,
        a.group,
        a.location,
        a.status,
        a.cost,
        a.accumulated,
        a.impairment,
        carrying(a),
      ]) ?? [];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-4">
        <Field label="From" type="date" value={from} change={F} />
        <Field label="Through" type="date" value={to} change={T} />
        {r && (
          <Button
            variant="outline"
            onClick={() =>
              downloadCsv('asset-register-' + to, [columns, ...rows])
            }
          >
            Export register
          </Button>
        )}
      </div>
      {from > to && (
        <p role="alert" className="finance-form-error">
          Choose an end date on or after the start.
        </p>
      )}
      {report.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(report.error)}
        </p>
      )}
      {r && (
        <>
          <Table
            head={[
              'Currency',
              'Opening carrying amount',
              'Movement',
              'Closing carrying amount',
              'Lease liability',
            ]}
            rows={[
              [
                r.currency,
                ...[r.opening, r.change, r.closing, r.leaseLiability].map((v) =>
                  format(v, w.scale),
                ),
              ],
            ]}
          />
          <Table title="Asset register" head={columns} rows={rows} />
          <ValuationProgress valuations={r.valuations} />
          <Table
            title="Period movements"
            head={[
              'Date',
              'Asset',
              'Operation',
              'Reference',
              'Carrying change',
              'Journal',
            ]}
            rows={r.activity.map((x) => [
              x.effective_date,
              x.code,
              operations[x.kind],
              x.reference,
              x.carrying_change,
              x.journal_id,
            ])}
          />
          <Table
            title="General ledger reconciliation"
            head={['Control account', 'Register', 'Ledger', 'Difference']}
            rows={r.reconciliation.map((x) => [
              x.account,
              x.register,
              x.ledger,
              x.difference,
            ])}
          />
        </>
      )}
    </div>
  );
}
