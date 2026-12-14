import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  CYCLE_MODULES,
  CYCLE_ACTIONS,
  CYCLE_ROLES,
  cycleArea,
  type CycleKind,
  type CycleArea,
} from '@insurance-max/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage } from '@/lib/api-error';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import {
  FinanceBookWorkspace,
  FinanceBookEmpty,
} from '../FinanceBookNavigation';
import {
  Input,
  Grid,
  Select,
  Multiple,
  Evidence,
} from '../financial-reporting/report-fields';
import { financeHref } from '../finance-navigation';
import { downloadCsv } from '../payables/ap-export';
import { fields, lists, title, workflows } from './cycle-forms';

type Row = Record<string, any>;
type Options = { value: string; label: string }[];
const path = '/tenant/finance/cycles';
const picks = (rows: Row[], key = 'id', label = 'label'): Options =>
  rows.map((r) => ({ value: r[key], label: r[label] ?? r[key] }));
const values = (items: readonly string[]): Options =>
  items.map((value) => ({ value, label: title(value) }));
const periodChoices = (rows: Row[]): Options =>
  rows.map((p) => ({
    value: p.id,
    label:
      p.label +
      ' · ' +
      (p.certification === 'CERTIFIED'
        ? 'Certified close'
        : p.certification === 'POSTING_HOLD'
          ? 'Posting hold'
          : 'Open'),
  }));
const actions = Object.keys(CYCLE_ACTIONS) as CycleKind[];
const localDay = () => new Date().toLocaleDateString('en-CA');

export function CyclePage({ area }: { area: CycleArea }) {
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
    a?.sessionId,
    a?.authorizationVersion,
  ].join('/');
  const books = useQuery({
    queryKey: ['cycle-books', identity],
    enabled: active,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={CYCLE_MODULES[area][0]} />
      {books.error && (
        <Alert variant="destructive">{getApiErrorMessage(books.error)}</Alert>
      )}
      {books.isLoading && (
        <div role="status" aria-label="Loading approved books">
          <Skeleton className="h-11 w-full max-w-sm" />
        </div>
      )}
      {active &&
        books.data &&
        (books.data.length ? (
          <FinanceBookWorkspace books={books.data}>
            {(scope) => (
              <Workspace
                key={identity + area + scope.bookId}
                {...{ area, scope, identity }}
                permissions={a!.permissions}
              />
            )}
          </FinanceBookWorkspace>
        ) : (
          <FinanceBookEmpty />
        ))}
    </div>
  );
}
function Workspace({
  area,
  scope,
  identity,
  permissions,
}: {
  area: CycleArea;
  scope: FoundationScope;
  identity: string;
  permissions: string[];
}) {
  const [params, setParams] = useSearchParams(),
    location = useLocation(),
    view = Number(params.get('view') ?? 0),
    entry = workflows[area][view - 1];
  const selected =
    entry?.actions ?? actions.filter((k) => cycleArea(k) === area);
  const [requested, setKind] = useState<CycleKind | undefined>(
    () => params.get('action') as CycleKind | undefined,
  );
  const kind = selected.find((k) => k === requested) ?? selected[0];
  const book = useQuery({
    queryKey: ['finance-cycles', scope.bookId, identity, area],
    queryFn: async ({ signal }) =>
      (await apiClient.get(path, { params: { ...scope, area }, signal }))
        .data as Row,
  });
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [detail, setDetail] = useState<Row>();
  const [reason, setReason] = useState(''),
    [filing, setFiling] = useState(''),
    [fileEvidence, setFileEvidence] = useState(''),
    [fileDay, setFileDay] = useState(localDay);
  const period = params.get('period') ?? '';
  const canCheckPeriod =
    area === 'closing' &&
    Array.isArray(book.data?.periods) &&
    book.data.periods.some((p: Row) => p.id === period);
  const closeChecks = useQuery({
    queryKey: ['finance-close-checks', identity, scope.bookId, period],
    enabled: canCheckPeriod,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<{
          checks: { area: string; name: string; issues: string[] }[];
        }>(path + '/periods/' + period + '/checks', { params: scope, signal })
      ).data,
  });
  const read = async (url: string) => {
    setError('');
    try {
      setDetail((await apiClient.get(path + url, { params: scope })).data);
    } catch (e) {
      setError(getApiErrorMessage(e));
    }
  };
  const send = async (url: string, input: Row = {}, note = reason) => {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { data } = await apiClient.post(path + '/documents' + url, {
        scope,
        input,
        reason: note,
      });
      await Promise.all([
        book.refetch(),
        ...(canCheckPeriod ? [closeChecks.refetch()] : []),
      ]);
      setMessage(data.state ?? data.code ?? 'Recorded');
      return true;
    } catch (e) {
      setError(getApiErrorMessage(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const href = (to: string) =>
    financeHref(to, location.pathname, location.search);
  const can = (name: string) =>
    permissions.includes('finance-foundation:' + name);
  if (book.isLoading)
    return (
      <div role="status" aria-label="Loading finance records" className="space-y-3">
        <Skeleton className="h-11 w-full max-w-sm" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  if (!book.data)
    return <Alert variant="destructive">{getApiErrorMessage(book.error)}</Alert>;
  const d = book.data;
  return (
    <div className="space-y-5">
      <Grid>
        <Select
          label="Submodule"
          value={String(view)}
          choices={[
            { value: '0', label: 'All activities' },
            ...CYCLE_MODULES[area]
              .slice(1)
              .map((label, i) => ({ value: String(i + 1), label })),
          ]}
          change={(s) => {
            const next = new URLSearchParams(params);
            next.set('view', s);
            setParams(next);
            setKind(undefined);
            setDetail(undefined);
          }}
        />
        {entry?.url && (
          <Link
            className="pb-3 text-sm font-medium text-primary-700 underline-offset-4 hover:underline"
            to={href(entry.url)}
          >
            Open {entry.url.split('?')[0].split('/').pop()?.replace(/-/g, ' ')}{' '}
            workspace
          </Link>
        )}
      </Grid>
      {area === 'closing' && (
        <SectionCard title="Period checklist" contentClassName="grid gap-4">
          <Grid>
            <Select
              label="Accounting period"
              value={period}
              change={(id) =>
                setParams((current) => {
                  const next = new URLSearchParams(current);
                  if (id) next.set('period', id);
                  else next.delete('period');
                  return next;
                })
              }
              choices={periodChoices(d.periods)}
            />
            <Button
              disabled={!canCheckPeriod || closeChecks.isFetching}
              onClick={() => closeChecks.refetch()}
            >
              Refresh close checks
            </Button>
          </Grid>
          {closeChecks.isFetching && (
            <p role="status" className="text-sm text-slate-500">
              Checking balances and reconciliations…
            </p>
          )}
          {closeChecks.error && (
            <Alert variant="destructive">
              {getApiErrorMessage(closeChecks.error)}
            </Alert>
          )}
          {closeChecks.data && (
            <ul className="divide-y divide-slate-200 rounded-md border border-slate-200">
              {closeChecks.data.checks.map((check) => (
                <li key={check.area} className="space-y-1 p-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-medium text-slate-900">{check.name}</p>
                    <StatusBadge
                      status={check.issues.length ? 'attention' : 'clear'}
                      tone={check.issues.length ? 'warning' : 'success'}
                      label={
                        check.issues.length
                          ? `${check.issues.length} issue${check.issues.length === 1 ? '' : 's'}`
                          : 'Clear'
                      }
                    />
                  </div>
                  {check.issues.length ? (
                    <ul className="list-disc space-y-1 pl-5 text-slate-700">
                      {check.issues.map((issue, index) => (
                        <li key={index}>{issue}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}
      {can('prepare') && kind && (
        <SectionCard title="Prepare a document" contentClassName="grid gap-4">
          <Select
            label="Operation"
            value={kind}
            choices={selected.map((value) => ({
              value,
              label: CYCLE_ACTIONS[value],
            }))}
            change={(v) => setKind(v as CycleKind)}
          />
          <Form
            key={kind + '-' + (params.get('decision') ?? '')}
            kind={kind}
            ws={d}
            busy={busy}
            save={(v) => send('', v)}
          />
        </SectionCard>
      )}
      {message && (
        <Alert role="status" variant="success">
          {title(message)}
        </Alert>
      )}
      {error && <Alert variant="destructive">{error}</Alert>}
      <Registers area={area} view={view} data={d.registers ?? {}} />
      <SectionCard title="Document register" contentClassName="grid gap-4">
        {can('review') || can('release') || can('prepare') ? (
          <Input
            label="Reason for approval, rejection or withdrawal"
            value={reason}
            change={setReason}
          />
        ) : null}
        {area === 'statutory' &&
          can('release') &&
          d.documents.some(
            (r: Row) =>
              r.kind === 'TAX_RETURN' &&
              (r.financial ? r.state === 'POSTED' : r.state === 'APPROVED') &&
              !r.data.filing,
          ) && (
            <Grid>
              <Input
                label="Filing acknowledgement reference"
                value={filing}
                change={setFiling}
              />
              <Input
                label="Filing date"
                type="date"
                value={fileDay}
                change={setFileDay}
              />
              <Select
                label="Filing evidence"
                value={fileEvidence}
                change={setFileEvidence}
                choices={picks(d.evidence, 'id', 'title')}
              />
            </Grid>
          )}
        <div className="overflow-hidden rounded-md border border-slate-200">
          <Table>
            <TableHeader>
              <TableRow>
                {[
                  'Reference',
                  'Date',
                  'Operation',
                  'Amount',
                  'Status',
                  'Actions',
                ].map((x) => (
                  <TableHead key={x}>{x}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {d.documents
                .filter((r: Row) => !entry || entry.actions.includes(r.kind))
                .sort(
                  (a: Row, b: Row) =>
                    Number(b.id === params.get('record')) -
                    Number(a.id === params.get('record')),
                )
                .map((r: Row) => {
                  const decide = (
                    url: string,
                    label: string,
                    input: Row = {},
                    requireReason = true,
                  ) => (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || (requireReason && !reason.trim())}
                      onClick={() => send('/' + r.id + '/' + url, input)}
                    >
                      {label}
                    </Button>
                  );
                  return (
                    <TableRow key={r.id} className="align-top">
                      <TableCell>
                        <button
                          type="button"
                          className="font-medium text-primary-700 underline-offset-4 hover:underline"
                          onClick={() => read('/documents/' + r.id)}
                        >
                          {r.reference}
                        </button>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{r.day}</TableCell>
                      <TableCell>{CYCLE_ACTIONS[r.kind as CycleKind]}</TableCell>
                      <TableCell className="whitespace-nowrap tabular-nums">
                        {r.currency} {r.amount}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={r.state} label={title(r.state)} />
                        {r.delivery && (
                          <div className="mt-1 text-xs text-slate-500">
                            {r.channel} · {r.verification_code ?? r.delivery}
                          </div>
                        )}
                        {r.last_error && (
                          <div className="mt-1 text-xs text-danger">
                            {r.last_error}
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-2">
                        {r.state === 'PENDING' && (
                          <>
                            {['CLOSE', 'REOPEN', 'UNFREEZE'].includes(r.kind)
                              ? can('release') &&
                                decide('release', 'Authorize period change')
                              : can('review') &&
                                decide('review', 'Approve', {
                                  action: 'APPROVE',
                                })}
                            {can('review') &&
                              decide('review', 'Reject', { action: 'REJECT' })}
                            {can('prepare') && decide('withdraw', 'Withdraw')}
                          </>
                        )}
                        {r.financial &&
                          ['APPROVED', 'AWAITING_GL'].includes(r.state) &&
                          can('prepare') &&
                          decide('withdraw', 'Withdraw source')}
                        {r.state === 'APPROVED' &&
                          r.financial &&
                          can('prepare') &&
                          decide('post', 'Submit journal', {}, false)}
                        {r.state === 'AWAITING_GL' && (
                          <Link
                            className="self-center text-sm font-medium text-primary-700 underline-offset-4 hover:underline"
                            to={href(
                              '/apps/finance/general-ledger?view=approvals',
                            )}
                          >
                            Journal approvals
                          </Link>
                        )}
                        {r.delivery &&
                          r.delivery !== 'ACCEPTED' &&
                          can('release') &&
                          decide(
                            'deliver',
                            'Submit fiscal document',
                            {},
                            false,
                          )}
                        {r.kind === 'TAX_RETURN' &&
                          (r.financial
                            ? r.state === 'POSTED'
                            : r.state === 'APPROVED') &&
                          !r.data.filing &&
                          can('release') &&
                          filing &&
                          fileEvidence &&
                          decide(
                            'file',
                            'Record filing',
                            {
                              reference: filing,
                              day: fileDay,
                              evidence: d.evidence.find(
                                (e: Row) => e.id === fileEvidence,
                              ),
                            },
                            false,
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
            </TableBody>
          </Table>
          {!d.documents.some(
            (r: Row) => !entry || entry.actions.includes(r.kind),
          ) && (
            <p className="px-4 py-8 text-center text-sm text-slate-500">
              No documents for this selection.
            </p>
          )}
        </div>
      </SectionCard>
      {detail != null && (
        <SectionCard
          title="Evidence and history"
          contentClassName="grid gap-4 text-sm"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDetail(undefined)}
            >
              Close detail
            </Button>
          }
        >
          {detail.document &&
            ['TAX_RETURN', 'CERTIFICATE'].includes(detail.document.kind) &&
            (detail.document.state === 'POSTED' ||
              (detail.document.state === 'APPROVED' &&
                !detail.document.financial)) && (
              <Button
                variant="outline"
                onClick={() => exportStatutory(detail.document)}
              >
                Download{' '}
                {detail.document.kind === 'CERTIFICATE'
                  ? 'withholding certificate'
                  : 'tax return'}{' '}
                (CSV)
              </Button>
            )}
          <Evidence data={detail} />
        </SectionCard>
      )}
    </div>
  );
}
function Form({
  kind,
  ws,
  busy,
  save,
}: {
  kind: CycleKind;
  ws: Row;
  busy: boolean;
  save: (v: Row) => Promise<boolean>;
}) {
  const [intake] = useSearchParams();
  const handoff =
    ['CLAIM_LIABILITY', 'MEASUREMENT_INPUT'].includes(kind) &&
    !!intake.get('decision');
  const [reference, ref] = useState(
      handoff ? 'CLAIM-' + intake.get('decision') : '',
    ),
    [day, setDay] = useState<string>(
      (handoff && intake.get('day')) || ws.today,
    ),
    [currency, cur] = useState<string>(
      (handoff && intake.get('currency')) || ws.currency,
    ),
    [evidence, ev] = useState(''),
    [f, set] = useState<Row>(
      handoff
        ? {
            source: intake.get('claim'),
            decision: intake.get('decision'),
            basis: 'CLAIM',
          }
        : {},
    ),
    [dimensions, dim] = useState<Record<string, string>>(
      handoff && intake.get('branch') ? { BRANCH: intake.get('branch')! } : {},
    );
  const depositMethods = (origin: unknown): string[] => {
    const deposit = ws.origins.find((r: Row) => r.id === origin);
    const bank = ws.banks.find((r: Row) => r.id === deposit?.bank);
    return ws.incomingMethods
      .filter((r: Row) => r.accountCode === bank?.account_code)
      .map((r: Row) => r.method);
  };
  const change = (key: string, value: unknown) => {
    set((old) => {
      if (kind === 'SUSPENSE_APPLY' && key === 'origin') {
        const methods = depositMethods(value);
        return {
          ...old,
          origin: value,
          paymentMethod: methods.length === 1 ? methods[0] : '',
        };
      }
      if (kind === 'SUSPENSE_RECEIPT' && key === 'bank')
        return { ...old, bank: value, source: '' };
      return { ...old, [key]: value };
    });
  };
  const origins = (k?: string) =>
    picks(ws.origins.filter((v: Row) => !k || v.kind === k));
  const render = (key: string) => {
    if (key === 'roles') {
      const allowed =
        kind === 'TAX_RULE'
          ? {
              payable: ['LIABILITY'],
              receivable: ['ASSET'],
              expense: ['EXPENSE'],
              counterparty: ['ASSET', 'LIABILITY', 'INCOME', 'EXPENSE'],
            }
          : CYCLE_ROLES;
      return (
        <fieldset
          key={key}
          className="finance-form-section col-span-full space-y-3"
        >
          <legend>Posting roles</legend>
          <Grid>
            {Object.entries(allowed).map(([k, types]) => (
              <Select
                key={k}
                label={title(k)}
                value={f.roles?.[k] ?? ''}
                choices={ws.roles
                  .filter((r: Row) => types.includes(r.accountType))
                  .map((r: Row) => ({
                    value: r.code,
                    label: r.code + ' · ' + r.accountCode,
                  }))}
                change={(v) => {
                  const next = { ...f.roles };
                  if (v) next[k] = v;
                  else delete next[k];
                  change(key, next);
                }}
              />
            ))}
          </Grid>
        </fieldset>
      );
    }
    if (key === 'components') {
      const rows = f.components ?? [{ group: '', component: '' }];
      return (
        <fieldset
          key={key}
          className="finance-form-section col-span-full space-y-3"
        >
          <legend>{title(key)}</legend>
          {rows.map((row: Row, i: number) => (
            <Grid key={i}>
              {['group', 'component'].map((k) => (
                <Input
                  key={k}
                  label={title(k)}
                  value={row[k]}
                  change={(v) =>
                    change(
                      key,
                      rows.map((r: Row, n: number) =>
                        n === i ? { ...r, [k]: v } : r,
                      ),
                    )
                  }
                />
              ))}
              <Button
                type="button"
                variant="outline"
                disabled={rows.length < 2}
                onClick={() =>
                  change(
                    key,
                    rows.filter((_: Row, n: number) => n !== i),
                  )
                }
              >
                Remove
              </Button>
            </Grid>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() => change(key, [...rows, { group: '', component: '' }])}
          >
            Add component
          </Button>
        </fieldset>
      );
    }
    if (key === 'items')
      return (
        <Multiple
          key={key}
          label={title(key)}
          value={f.items ?? []}
          choices={origins()}
          change={(v) => change(key, v)}
        />
      );
    if (key === 'codes')
      return (
        <Input
          key={key}
          label="Tax codes, separated by commas"
          value={f.codes ?? ''}
          change={(v) => change(key, v)}
        />
      );
    const originKeys: Record<string, string> = {
      policy: 'ACCOUNT_POLICY',
      agreement: 'PARTNER_AGREEMENT',
      plan: 'MEASUREMENT_PLAN',
      exemption: 'EXEMPTION',
    };
    const sourceKind =
      key === 'group' && kind === 'TAX_RETURN' ? 'TAX_GROUP' : originKeys[key];
    let opts: Options | undefined = sourceKind
      ? origins(sourceKind)
      : ['origin', 'supersedes'].includes(key)
        ? origins()
        : key === 'bank'
          ? picks(ws.banks)
          : key === 'period'
            ? periodChoices(ws.periods)
            : key === 'owner'
              ? picks(ws.staff)
              : undefined;
    const choices =
      key === 'mode'
        ? kind === 'FISCAL_DOCUMENT'
          ? ['SANDBOX', 'PROVIDER']
          : ['REGISTER', 'ACCRUE']
        : key === 'basis' && kind === 'MEASUREMENT_INPUT'
          ? [
              'ACTUARIAL',
              'CLAIM',
              'CEDED_RECOVERY',
              'CEDED_PREMIUM',
              'ASSUMED_PREMIUM',
              'ACQUISITION',
            ]
          : key === 'basis' && kind === 'TAX_RULE'
            ? ['EXCLUSIVE', 'INCLUSIVE', 'PROFIT']
            : lists[key];
    if (choices) opts = values(choices);
    if (
      key === 'party' &&
      ['PARTNER_AGREEMENT', 'PARTNER_SETTLE', 'REINSURANCE_NET'].includes(kind)
    ) {
      const type = f.channel === 'AGENT' ? 'AGENCY' : f.channel;
      opts = picks(
        ws.counterparties.filter(
          (c: Row) => kind !== 'PARTNER_AGREEMENT' || !type || c.type === type,
        ),
      );
    }
    if (
      key === 'source' &&
      (kind === 'FISCAL_DOCUMENT' ||
        kind === 'SUSPENSE_APPLY' ||
        kind === 'COMMISSION_EARNED' ||
        (kind === 'TAX_ASSESS' && f.sourceType === 'INVOICE'))
    )
      opts = picks(ws.invoices);
    if (key === 'source' && kind === 'TAX_ASSESS' && f.sourceType === 'POLICY')
      opts = picks(ws.policies ?? []);
    if (key === 'origin' && kind === 'SUSPENSE_APPLY')
      opts = origins('SUSPENSE_RECEIPT');
    if (key === 'origin' && kind === 'SUSPENSE_UNAPPLY')
      opts = origins('SUSPENSE_APPLY');
    if (key === 'paymentMethod' && kind === 'SUSPENSE_APPLY')
      opts = values(depositMethods(f.origin));
    if (key === 'source' && kind === 'SUSPENSE_RECEIPT')
      opts = picks(ws.deposits.filter((x: Row) => x.bank === f.bank));
    return opts ? (
      <Select
        key={key}
        label={title(key)}
        choices={opts}
        value={f[key] ?? ''}
        change={(v) => change(key, v)}
      />
    ) : (
      <Input
        key={key}
        label={key === 'source' ? 'Source transaction ID' : title(key)}
        value={f[key] ?? ''}
        type={
          ['day', 'from', 'end', 'ends', 'deadline'].includes(key)
            ? 'date'
            : 'text'
        }
        change={(v) => change(key, v)}
      />
    );
  };
  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const input = { ...f };
        if (typeof input.codes === 'string')
          input.codes = input.codes
            .split(',')
            .map((v: string) => v.trim())
            .filter(Boolean);
        const ev = ws.evidence.find((r: Row) => r.id === evidence);
        if (
          await save({
            kind,
            reference,
            day,
            currency,
            fields: input,
            dimensions,
            evidence: ev && {
              id: ev.id,
              documentId: ev.documentId,
              hash: ev.hash,
            },
          })
        ) {
          ref('');
          set({});
        }
      }}
    >
      <Grid>
        <Input label="Document reference" value={reference} change={ref} />
        <Input
          label="Accounting date"
          type="date"
          value={day}
          change={setDay}
        />
        <Select
          label="Currency"
          value={currency}
          choices={ws.currencies.map((v: string) => ({ value: v, label: v }))}
          change={cur}
        />
        <Select
          label="Supporting evidence"
          value={evidence}
          choices={picks(ws.evidence, 'id', 'title')}
          change={ev}
        />
        {fields[kind].split(' ').map(render)}
        {ws.dimensions.map((d: Row) =>
          d.options ? (
            <Select
              key={d.code}
              label={d.label ?? title(d.code)}
              choices={d.options}
              value={dimensions[d.code] ?? ''}
              change={(v) => dim({ ...dimensions, [d.code]: v })}
            />
          ) : (
            <Input
              key={d.code}
              label={d.label ?? title(d.code)}
              value={dimensions[d.code] ?? ''}
              change={(v) => dim({ ...dimensions, [d.code]: v })}
            />
          ),
        )}
      </Grid>
      <Button
        className="justify-self-end"
        type="submit"
        disabled={busy || !reference.trim() || !evidence}
      >
        Submit for approval
      </Button>
    </form>
  );
}

function Registers({
  area,
  view,
  data,
}: {
  area: CycleArea;
  view: number;
  data: Row;
}) {
  const tables =
    area === 'statutory'
      ? [
          {
            key: 'returns',
            name: 'Filed and assessed tax balances',
            views: [13, 14, 15, 16],
          },
        ]
      : [
          {
            key: 'deposits',
            name: 'Unidentified cash and allocations',
            views: [2],
          },
          {
            key: 'partners',
            name: 'Intermediary balances',
            views: [5, 6, 7, 8, 9],
          },
          { key: 'investments', name: 'Investment holdings', views: [20] },
        ];
  return (
    <>
      {tables
        .filter((t) => (!view || t.views.includes(view)) && data[t.key]?.length)
        .map((t) => {
          const rows: Row[] = data[t.key],
            columns = Object.keys(rows[0]);
          return (
            <SectionCard key={t.key} title={t.name} flush>
              <Table>
                <TableHeader>
                  <TableRow>
                    {columns.map((c) => (
                      <TableHead key={c}>{title(c)}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r, i) => (
                    <TableRow key={i}>
                      {columns.map((c) => (
                        <TableCell key={c}>{r[c] ?? '?'}</TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </SectionCard>
          );
        })}
    </>
  );
}

function exportStatutory(d: Row) {
  const v = d.data,
    rows: unknown[][] = [
      [
        'Document',
        d.kind === 'CERTIFICATE' ? 'Withholding certificate' : 'Tax return',
      ],
      ['Reference', d.reference],
      ['Approved company', v.issuer?.name],
      ['Company TIN', v.issuer?.tin],
      ['VRN', v.issuer?.vrn],
      ['Date', d.day],
      ['Currency', d.currency],
      ['Amount', d.amount],
      ['Supersedes', v.supersedes],
      ['Journal', d.journal_id],
    ];
  if (d.kind === 'CERTIFICATE')
    rows.push(
      ['Taxpayer', v.party],
      ['Tax code', v.code],
      ['Taxable basis', v.taxableBasis],
      ['Source', v.source],
      ['Settlement journal', v.bookedJournal],
      ['Tax rule and version', [v.rule, v.version].filter(Boolean).join(' / ')],
      ['Certificate reference', v.authorityReference],
    );
  else
    rows.push(
      ['Period start', v.from],
      ['Period end', v.end],
      ['Authority', v.authority],
      ['Filing acknowledgement', v.filing?.reference],
      ['Excess input credit', v.credit],
      [],
      [
        'Tax code',
        'Output',
        'Recoverable input',
        'Payable after offsets',
        'GL output',
        'GL input',
      ],
      ...v.parts.map((r: Row) => [
        r.code,
        r.output,
        r.input,
        r.liability,
        r.glOutput,
        r.glInput,
      ]),
    );
  downloadCsv(d.reference, rows);
}
