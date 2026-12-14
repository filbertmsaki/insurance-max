import { useFinanceView, useFinanceReportFilters } from '../use-finance-view';
import {
  FinanceBookEmpty,
  FinanceBookWorkspace,
} from '../FinanceBookNavigation';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { apiClient } from '@/modules/shared/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import { Field } from '../journals/GlFields';
import { OperatingPostings } from '../setup/OperatingPostings';
import { amountLabel, downloadCsv } from '../payables/ap-export';
import { ApEvidenceUpload } from '../payables/ApEvidenceUpload';
import { CashForm, DocumentForm } from './customer-account-forms';
import { ReceivableAgingChart } from './ReceivableAgingChart';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert } from '@/components/ui/alert';
import { SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { StaticTable, ViewTab, ViewTabs } from '../pages/workspace-ui';
import {
  choices,
  collectionPercent,
  options,
  names,
  openingColumns,
  type Register,
  type Info,
  type Payload,
  type Send,
  type ArReport,
} from './customer-account-model';

const endpoint = '/tenant/finance/customer-accounts';
const label = (s: string) =>
  s.replace(/([a-z])([A-Z])/g, '$1 $2').replaceAll('_', ' ');
function Table({
  head,
  rows,
  caption,
}: {
  head: string[];
  rows: ReactNode[][];
  caption?: string;
}) {
  return (
    <StaticTable
      caption={caption}
      columns={head}
      rows={rows}
      empty="No matching records."
    />
  );
}
export function AccountsReceivablePage() {
  const { user, authorizationContext: a } = useAuthStore();
  const ready =
    !!user &&
    a?.userId === user.id &&
    a?.companyId === user.companyId &&
    a?.companyMembershipId === user.companyMembershipId &&
    user.scope === 'company' &&
    a.scope === 'company';
  const identity = [
    a?.sessionId,
    a?.companyId,
    a?.userId,
    a?.authorizationVersion,
  ].join('/');
  const books = useQuery({
    queryKey: ['ar-books', identity],
    enabled: ready,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <div className="space-y-5">
      <PageHeader title="Accounts receivable" />
      {books.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(books.error)}
        </p>
      )}
      {ready && books.data?.length ? (
        <FinanceBookWorkspace books={books.data}>
          {(s) => (
            <Workspace
              key={identity + s.bookId}
              scope={s}
              identity={identity}
              permissions={a!.permissions}
              user={user!.id}
              company={user!.companyId!}
            />
          )}
        </FinanceBookWorkspace>
      ) : books.isLoading ? (
        <Skeleton
          className="h-40 w-full"
          aria-label="Loading accounting books"
        />
      ) : ready && !books.error ? (
        <FinanceBookEmpty />
      ) : null}
    </div>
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
    selection = { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
    key = ['customer-accounts', identity, scope.bookId];
  const reg = useQuery({
    queryKey: key,
    queryFn: async ({ signal }) =>
      (await apiClient.get<Register>(endpoint, { params: selection, signal }))
        .data,
  });
  const [recordParams] = useSearchParams();
  const [reason, N] = useState(''),
    [selected, S] = useState(recordParams.get('record') ?? ''),
    [obs, O] = useState<Record<string, string>>({});
  const [msg, M] = useState('');
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: key });
    await qc.invalidateQueries({ queryKey: ['ar-report', identity] });
  };
  const mutation = useMutation({
    mutationFn: async (v: { path: string; body: Payload; native?: boolean }) =>
      (
        await apiClient.post(
          v.native ? '/tenant/finance' + v.path : endpoint + v.path,
          v.native ? v.body : { ...v.body, scope: selection },
        )
      ).data,
    onSuccess: async (result) => {
      await refresh();
      M(
        result?.delivered !== undefined
          ? result.delivered + ' reminders delivered.'
          : 'Saved.',
      );
    },
  });
  const send: Send = async (path, body, native) => {
    M('');
    await mutation.mutateAsync({ path, body, native });
  };
  const act = (path: string, body: Payload = {}) =>
    void send(path, body).catch(() => {});
  const w = reg.data,
    canPrepare = permissions.includes('finance-foundation:prepare'),
    canReview = permissions.includes('finance-foundation:review');
  const tabs = [
    'Customer balances',
    'Credit profiles',
    'Documents',
    ...(canPrepare ? ['New document'] : []),
    'Receipts and refunds',
    'Collections',
    'Statements and aging',
    'GL approvals',
  ];
  const { view: tab, openView: T, action: formAction } = useFinanceView(tabs);
  const formKind = Object.hasOwn(names, formAction) ? formAction : 'CATEGORY';
  if (!w)
    return reg.error ? (
      <p role="alert" className="finance-form-error">
        {getApiErrorMessage(reg.error)}
      </p>
    ) : (
      <Skeleton
        className="h-64 w-full"
        role="status"
        aria-label="Loading customer accounts"
      />
    );
  const doc = w.documents.find((d) => d.id === selected),
    busy = mutation.isPending;
  const customer = (id: string) =>
    w.customers.find((c) => c.id === id)?.label ?? '';

  return (
    <section className="space-y-5">
      <ViewTabs label="Accounts receivable">
        {tabs.map((t) => (
          <ViewTab
            key={t}
            active={t === tab}
            onClick={() => {
              T(t);
              M('');
              mutation.reset();
            }}
          >
            {t}
          </ViewTab>
        ))}
      </ViewTabs>
      {mutation.isError && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(mutation.error)}
        </p>
      )}
      {msg && (
        <p role="status" className="finance-form-success">
          {msg}
        </p>
      )}
      {tab === 'Customer balances' && (
        <>
          {w.currencies
            .filter(
              (ccy) =>
                !w.documents.some(
                  (d) =>
                    d.kind === 'POLICY' &&
                    d.currency === ccy &&
                    d.state === 'APPROVED' &&
                    d.effective_date <= w.today,
                ),
            )
            .map((ccy) => (
              <Alert key={ccy} variant="warning" role="status">
                Approve a receivables policy before issuing invoices on credit
                in {ccy}.
              </Alert>
            ))}
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm font-medium text-primary-700 [&_a:hover]:underline">
            {permissions.includes('invoices:read') && (
              <Link to="/apps/finance/invoices">
                Customer invoices and premium billing
              </Link>
            )}
            {permissions.includes('invoices:create-manual') && (
              <Link to="/apps/finance/invoices/new">New manual invoice</Link>
            )}
            {permissions.includes('receipts:read') && (
              <Link to="/apps/finance/receipts">Receipt vouchers</Link>
            )}
          </div>
          <SectionCard title="Customer invoices" flush>
            <Table
              head={[
                'Invoice',
                'Customer',
                'Type',
                'Due date',
                'Currency',
                'Billed',
                'Paid',
                'Collected %',
                'Outstanding',
                'Outstanding %',
                'Status',
              ]}
              rows={w.invoices.map((i) => [
                permissions.includes('invoices:read') ? (
                  <Link
                    className="font-medium text-primary-700 hover:underline"
                    to={'/apps/finance/invoices/' + i.id}
                  >
                    {i.label}
                  </Link>
                ) : (
                  i.label
                ),
                customer(i.customer_id),
                i.invoice_type,
                i.due_date,
                i.currency,
                amountLabel(i.total_amount),
                amountLabel(i.paid_amount),
                collectionPercent(i.paid_amount, i.total_amount),
                amountLabel(i.balance_amount),
                collectionPercent(i.balance_amount, i.total_amount),
                <StatusBadge key="status" status={i.status} />,
              ])}
            />
          </SectionCard>
        </>
      )}
      {tab === 'Credit profiles' && (
        <SectionCard title="Credit profiles" flush>
          <Table
            head={[
              'Customer',
              'Category',
              'Currency',
              'Effective date',
              'Payment terms',
              'Credit limit',
              'Outstanding',
              'Available credit',
            ]}
            rows={(w.profiles ?? []).map((p) => [
              customer(p.customer_id),
              p.category,
              p.currency,
              p.effective_date,
              p.term,
              p.credit_limit,
              p.outstanding,
              p.available,
            ])}
          />
        </SectionCard>
      )}
      {tab === 'New document' && canPrepare && (
        <>
          {(permissions.includes('documents:register') ||
            permissions.includes('documents:upload')) && (
            <ApEvidenceUpload companyId={company} refresh={refresh} />
          )}
          <DocumentForm
            initialKind={formKind}
            onKindChange={(kind) => T('New document', kind)}
            w={w}
            send={send}
            busy={busy}
          />
        </>
      )}
      {tab === 'Documents' && (
        <>
          <SectionCard title="Documents" flush>
            <Table
              head={[
                'Document',
                'Type',
                'Source',
                'Customer',
                'Currency',
                'Amount',
                'State',
              ]}
              rows={w.documents.map((d) => [
                <button
                  key="document"
                  type="button"
                  className="font-medium text-primary-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  onClick={() => {
                    S(d.id);
                    O({});
                    N('');
                  }}
                >
                  AR-{d.sequence}
                </button>,
                names[d.kind],
                d.reference,
                customer(d.customer_id),
                d.currency,
                d.amount,
                <StatusBadge
                  key="state"
                  status={
                    d.approval_state && d.state === 'APPROVED'
                      ? d.approval_state
                      : d.state
                  }
                />,
              ])}
            />
          </SectionCard>
          {doc && (
            <SectionCard
              title={'AR-' + doc.sequence + ' · ' + doc.reference}
              action={<StatusBadge status={doc.state} />}
              contentClassName="space-y-4 text-sm"
            >
              <p className="text-slate-600">
                {names[doc.kind]} · {doc.effective_date} · {doc.currency}{' '}
                {doc.amount} · {doc.state}
              </p>
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
                {Object.entries(doc.data)
                  .filter(
                    ([k, v]) =>
                      v != null &&
                      ![
                        'kind',
                        'date',
                        'currency',
                        'requestKey',
                        'reference',
                        'lines',
                        'openingItems',
                      ].includes(k),
                  )
                  .map(([k, v]) => (
                    <div key={k} className="min-w-0">
                      <dt className="text-xs font-medium text-slate-500">
                        {label(k)}
                      </dt>
                      <dd className="mt-0.5 break-words text-slate-900">
                        {v && typeof v === 'object'
                          ? Object.entries(v)
                              .map(([x, y]) =>
                                typeof y === 'object'
                                  ? Object.values(y as object).join(' · ')
                                  : x + ' ' + String(y),
                              )
                              .join(' / ')
                          : String(v)}
                      </dd>
                    </div>
                  ))}
              </dl>
              {doc.data.openingItems && (
                <section className="space-y-2">
                  <h3 className="font-semibold text-slate-900">
                    Opening invoices ({doc.data.openingItems.length})
                  </h3>
                  <div className="overflow-hidden rounded-lg border border-slate-200">
                    <Table
                      head={[
                        'Customer code',
                        'External reference',
                        'Invoice date',
                        'Due date',
                        'Outstanding',
                      ]}
                      rows={doc.data.openingItems
                        .slice(0, 25)
                        .map((row) => openingColumns.map((key) => row[key]))}
                    />
                  </div>
                  {doc.data.openingItems.length > 25 && (
                    <p className="text-slate-500">
                      Showing the first 25 invoices.
                    </p>
                  )}
                  <Button
                    variant="outline"
                    onClick={() =>
                      downloadCsv('opening-' + doc.sequence, [
                        openingColumns,
                        ...doc.data.openingItems!.map((row) =>
                          openingColumns.map((key) => row[key]),
                        ),
                      ])
                    }
                  >
                    Download reviewed invoice list
                  </Button>
                </section>
              )}
              {doc.data.lines?.length > 0 && (
                <div className="overflow-hidden rounded-lg border border-slate-200">
                  <Table
                    caption="Posting lines"
                    head={['Account role', 'Debit', 'Credit']}
                    rows={doc.data.lines.map((l: Info) => [
                      l.role,
                      l.debit,
                      l.credit,
                    ])}
                  />
                </div>
              )}
              {doc.memorandum_hash && (
                <p className="break-all">
                  Premium measurement memorandum · {doc.id} ·{' '}
                  {doc.memorandum_hash}
                </p>
              )}
              {doc.review_reason && (
                <p>Review decision · {doc.review_reason}</p>
              )}
              {doc.kind === 'CREDIT_REFUND' &&
                doc.state === 'APPROVED' &&
                !doc.candidate_id && (
                  <fieldset className="finance-form-section grid gap-4 md:grid-cols-3">
                    <legend>Signed bank settlement</legend>
                    {[
                      'issuer',
                      'keyId',
                      'reference',
                      'settledAt',
                      'signature',
                    ].map((k) => (
                      <Field
                        key={k}
                        label={label(k)}
                        value={obs[k] ?? ''}
                        change={(s) => O({ ...obs, [k]: s })}
                      />
                    ))}
                  </fieldset>
                )}
              <Field label="Decision reason" value={reason} change={N} />
              <div className="flex flex-wrap gap-2">
                {doc.state === 'PENDING' &&
                  canReview &&
                  doc.maker_id !== user &&
                  ['approve', 'reject'].map((d) => (
                    <Button
                      key={d}
                      disabled={busy || !reason.trim()}
                      onClick={() => act('/' + doc.id + '/' + d, { reason })}
                    >
                      {d === 'approve' ? 'Approve' : 'Reject'}
                    </Button>
                  ))}
                {canPrepare && doc.maker_id === user && (
                  <>
                    {(doc.state === 'PENDING' ||
                      (doc.state === 'APPROVED' &&
                        (!doc.candidate_id ||
                          doc.approval_state === 'REJECTED_INACTIVE') &&
                        ![
                          'CATEGORY',
                          'POLICY',
                          'PROFILE',
                          'PAYER_MANDATE',
                          'RECONCILIATION',
                        ].includes(doc.kind))) && (
                      <Button
                        variant="outline"
                        disabled={busy || !reason.trim()}
                        onClick={() =>
                          act('/' + doc.id + '/cancel', { reason })
                        }
                      >
                        Withdraw
                      </Button>
                    )}
                    {doc.state === 'APPROVED' &&
                      !doc.candidate_id &&
                      ![
                        'CATEGORY',
                        'POLICY',
                        'PROFILE',
                        'PAYER_MANDATE',
                        'RECONCILIATION',
                      ].includes(doc.kind) && (
                        <Button
                          disabled={busy}
                          onClick={() =>
                            act(
                              '/' + doc.id + '/post',
                              doc.kind === 'CREDIT_REFUND'
                                ? { observation: obs }
                                : {},
                            )
                          }
                        >
                          Submit for posting
                        </Button>
                      )}
                  </>
                )}
              </div>
            </SectionCard>
          )}
        </>
      )}
      {tab === 'Receipts and refunds' && (
        <>
          <SectionCard title="Unallocated receipts" flush>
            <Table
              head={[
                'Receipt',
                'Payer',
                'Currency',
                'Received',
                'Unallocated',
                'Available after reservations',
              ]}
              rows={w.receipts
                .filter(
                  (r) =>
                    Number(r.unallocated_amount) > 0 || Number(r.available) < 0,
                )
                .map((r) => [
                  permissions.includes('receipts:read') ? (
                    <Link
                      className="font-medium text-primary-700 hover:underline"
                      to={'/apps/finance/receipts/' + r.id}
                    >
                      {r.label}
                    </Link>
                  ) : (
                    r.label
                  ),
                  customer(r.customer_id),
                  r.currency,
                  amountLabel(r.amount),
                  amountLabel(r.unallocated_amount),
                  amountLabel(r.available),
                ])}
            />
          </SectionCard>
          {(permissions.includes('receipts:allocate') ||
            permissions.includes('refunds:request')) && (
            <SectionCard title="Allocate or refund cash">
              <CashForm
                w={w}
                send={send}
                busy={busy}
                canAllocate={permissions.includes('receipts:allocate')}
                canRefund={permissions.includes('refunds:request')}
              />
            </SectionCard>
          )}
          {!!w.cashExceptions?.length && (
            <SectionCard
              title="Existing refund reservations to reconcile"
              flush
            >
              <Table
                head={['Receipt', 'Invoice', 'Available after reservations']}
                rows={w.cashExceptions.map((r) => [
                  r.receipt_no,
                  r.invoice_id,
                  amountLabel(r.available),
                ])}
              />
            </SectionCard>
          )}
          <SectionCard title="Refund requests" flush>
            <Table
              head={['Refund', 'Customer', 'Currency', 'Amount', 'Status']}
              rows={w.refunds.map((r) => [
                permissions.includes('refunds:read') ? (
                  <Link
                    className="font-medium text-primary-700 hover:underline"
                    to={'/apps/finance/refunds/' + r.id}
                  >
                    {r.refund_no}
                  </Link>
                ) : (
                  r.refund_no
                ),
                customer(r.customer_id),
                r.currency_code,
                amountLabel(r.amount),
                <StatusBadge key="status" status={r.status} />,
              ])}
            />
          </SectionCard>
        </>
      )}
      {tab === 'Collections' && (
        <Collections w={w} send={send} busy={busy} prepare={canPrepare} />
      )}
      {tab === 'Statements and aging' && (
        <Reports w={w} selection={selection} identity={identity} />
      )}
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
function Collections({
  w,
  send,
  busy,
  prepare,
}: {
  w: Register;
  send: Send;
  busy: boolean;
  prepare: boolean;
}) {
  const [v, V] = useState<Info>({ kind: 'FOLLOW_UP' }),
    [key, K] = useState(() => crypto.randomUUID());
  const field = (
    k: string,
    l: string,
    o?: { value: string; label: string }[],
    type = 'text',
  ) => (
    <Field
      label={l}
      value={v[k] ?? ''}
      options={o}
      type={type}
      change={(s) => {
        V({ ...v, [k]: s });
        K(crypto.randomUUID());
      }}
    />
  );
  return (
    <section className="space-y-5">
      <SectionCard title="Outstanding invoices to follow up" flush>
        <Table
          head={[
            'Invoice',
            'Customer',
            'Due date',
            'Outstanding',
            'Collector',
            'Next follow-up',
            'Reminder delivery',
          ]}
          rows={w.invoices
            .filter((i) => Number(i.balance_amount) > 0)
            .map((i) => {
              const c = w.customers.find((c) => c.id === i.customer_id),
                latest = w.cases.find((e) => e.invoice_id === i.id);
              return [
                i.label,
                c?.label,
                i.due_date,
                i.currency + ' ' + i.balance_amount,
                w.staff.find((s) => s.id === latest?.owner_id)?.label ??
                  'Unassigned',
                latest?.follow_up,
                c?.portal_enabled
                  ? 'Customer portal'
                  : 'No active portal account',
              ];
            })}
        />
      </SectionCard>
      {prepare && (
        <SectionCard
          title="Record collection activity"
          action={
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => void send('/reminders', {}).catch(() => {})}
            >
              Deliver due portal reminders
            </Button>
          }
        >
          <form
            className="grid gap-4 md:grid-cols-3"
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await send('/collections', {
                  input: { ...v, requestKey: key },
                });
                V({ kind: 'FOLLOW_UP' });
                K(crypto.randomUUID());
              } catch {
                /* workspace displays the error */
              }
            }}
          >
            {field(
              'invoiceId',
              'Open invoice',
              choices(w.invoices.filter((i) => Number(i.balance_amount) > 0)),
            )}
            {field('ownerId', 'Assigned collector', choices(w.staff))}
            {field(
              'kind',
              'Collection action',
              options([
                'ASSIGN',
                'FOLLOW_UP',
                'PROMISE',
                'DISPUTE',
                'RESOLVE',
                'ESCALATE',
              ]),
            )}
            {field('followUp', 'Next follow-up', undefined, 'date')}
            {v.kind === 'PROMISE' && field('promiseAmount', 'Promised amount')}
            {field('note', 'Collection note')}
            <div className="flex justify-end md:col-span-3">
              <Button disabled={busy}>Record activity</Button>
            </div>
          </form>
        </SectionCard>
      )}
      <SectionCard title="Collection activity" flush>
        <Table
          head={[
            'Invoice',
            'Action',
            'Collector',
            'Follow-up',
            'Promise',
            'Note',
          ]}
          rows={w.cases.map((c) => [
            c.invoice_no,
            c.kind,
            w.staff.find((s) => s.id === c.owner_id)?.label,
            c.follow_up,
            c.promise_amount,
            c.note,
          ])}
        />
      </SectionCard>
      <SectionCard title="Delivered reminders" flush>
        <Table
          head={['Invoice', 'Days after due', 'Delivered']}
          rows={w.reminders.map((r) => [r.invoice_no, r.stage, r.sent_at])}
        />
      </SectionCard>
    </section>
  );
}
function Reports({
  w,
  selection,
  identity,
}: {
  w: Register;
  selection: { bookId: string; legalEntityId: string };
  identity: string;
}) {
  const [customer, C] = useState('');
  const filters = useFinanceReportFilters({
    currency: w.currencies[0],
    from: w.today.slice(0, 7) + '-01',
    to: w.today,
  });
  const { from, to, branch, currency } = filters;
  const dimensions = Array.isArray(w.dimensions)
    ? w.dimensions
    : w.dimensions?.fields;
  const branches = dimensions?.find((d) => d.code === 'BRANCH')?.options ?? [];
  return (
    <section className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field
          label="Customer"
          emptyOptionLabel="All customers"
          value={customer}
          options={choices(w.customers)}
          change={C}
        />
        <Field
          label="Currency"
          value={currency}
          emptyOptionLabel="All currencies"
          options={options(w.currencies)}
          change={(v) => filters.change('currency', v)}
        />
        <Field
          label="Branch"
          value={branch}
          options={branches}
          emptyOptionLabel="All branches"
          change={(v) => filters.change('branch', v)}
        />
        <Field
          label="From"
          value={from}
          type="date"
          change={(v) => filters.change('from', v)}
        />
        <Field
          label="As of"
          value={to}
          type="date"
          change={(v) => filters.change('to', v)}
        />
      </div>
      {(currency ? [currency] : w.currencies).map((unit) => (
        <CurrencyReport
          key={unit}
          w={w}
          selection={selection}
          identity={identity}
          customer={customer}
          currency={unit}
          from={from}
          to={to}
          branch={branch}
        />
      ))}
    </section>
  );
}
function CurrencyReport({
  w,
  selection,
  identity,
  customer,
  currency,
  from,
  to,
  branch,
}: {
  w: Register;
  selection: { bookId: string; legalEntityId: string };
  identity: string;
  customer: string;
  currency: string;
  from: string;
  to: string;
  branch: string;
}) {
  const q = useQuery({
    queryKey: [
      'ar-report',
      identity,
      selection.bookId,
      customer,
      branch,
      currency,
      from,
      to,
    ],
    enabled: !!from && !!to && from <= to,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ArReport>(endpoint + '/reports', {
          signal,
          params: {
            ...selection,
            customer: customer || undefined,
            branch: branch || undefined,
            currency,
            from,
            to,
          },
        })
      ).data,
  });
  const r = q.data,
    who = (id: string) => w.customers.find((c) => c.id === id)?.label ?? id;
  return (
    <section className="space-y-5">
      {q.error && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(q.error)}
        </p>
      )}
      {r && (
        <>
          <SectionCard title={'Receivable aging · ' + currency} flush>
            {r.agingTotals && (
              <div className="border-b border-slate-200 p-5">
                <ReceivableAgingChart
                  totals={r.agingTotals}
                  currency={currency}
                  date={to}
                />
              </div>
            )}
            <Table
              head={[
                'Customer',
                'Current',
                '1–30',
                '31–60',
                '61–90',
                'Over 90',
                'Undated',
                'Outstanding',
                'Unused credit',
              ]}
              rows={[
                ...r.aging,
                ...(r.agingTotals
                  ? [{ customer: 'Total', ...r.agingTotals }]
                  : []),
              ].map((a: Info) => [
                a.customer,
                a.current,
                a.days_1_30,
                a.days_31_60,
                a.days_61_90,
                a.over_90,
                a.undated,
                a.outstanding,
                a.available_credit,
              ])}
            />
          </SectionCard>
          <SectionCard title="Customer statements" flush>
            <Table
              head={['Customer', 'Opening', 'Movement', 'Closing']}
              rows={r.totals.map((s: Info) => [
                who(s.customer_id),
                s.opening,
                s.movement,
                s.closing,
              ])}
            />
            <Table
              head={[
                'Customer',
                'Date',
                'Reference',
                'Movement',
                'Net amount',
                'Running balance',
              ]}
              rows={r.lines.map((l: Info) => [
                who(l.customer_id),
                l.day,
                l.reference,
                label(l.kind),
                l.net,
                l.running,
              ])}
            />
          </SectionCard>
          <SectionCard
            title={'Company receivables control · ' + currency}
            action={<StatusBadge status={r.control.status} />}
            flush
          >
            {r.control.account ? (
              <Table
                head={[
                  'GL account',
                  'GL in transaction currency',
                  'FX revaluation excluded',
                  'Customer net',
                  'Premium memoranda',
                  'Advance liability',
                  'Difference',
                ]}
                rows={[
                  [
                    r.control.account,
                    amountLabel(r.control.ledger),
                    amountLabel(r.control.fx_revaluation ?? '—'),
                    amountLabel(r.control.customer_net),
                    amountLabel(r.control.premium_memorandum),
                    amountLabel(r.control.advance_liability),
                    amountLabel(r.control.difference),
                  ],
                ]}
              />
            ) : (
              <p className="px-5 py-4 text-sm text-slate-600">
                {r.control.status}
              </p>
            )}
          </SectionCard>
          {r.balanceExceptions.length > 0 && (
            <SectionCard
              title={'Balance exceptions as of ' + (r.to ?? to)}
              flush
            >
              <Table
                head={['Invoice', 'Native', 'Reconstructed']}
                rows={r.balanceExceptions.map((i: Info) => [
                  i.invoice_no,
                  i.native,
                  i.reconstructed,
                ])}
              />
            </SectionCard>
          )}
        </>
      )}
    </section>
  );
}
