import { Checkbox } from '@/components/ui/checkbox';
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { apiClient } from '@/modules/shared/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge, humanizeStatus } from '@/components/shared/StatusBadge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  FinancePortalBook,
  DataTable,
  formatMoney,
} from '../overview/FinancePortalBook';
import {
  Input,
  Select,
  Grid,
  Memo,
} from '../financial-reporting/report-fields';
import type { FoundationScope } from '../foundation/api';
import { Input as FileInput } from '@/components/ui/input';

type Entry = {
  id: string;
  code: string;
  name: string;
  alias: string;
  purpose: string;
  system: string;
  channel: string;
  state: string;
  revision: number;
  starts: string;
  effect: string;
  mapping: Mapping[];
  configured: boolean;
};
type Mapping = { field: string; side: 'DEBIT' | 'CREDIT'; role: string };
type Choice = { value: string; label: string };
type Proof = { id: string; documentId: string; hash: string; label: string };
const monitorLists = [
  'batches',
  'events',
  'collections',
  'crns',
  'history',
] as const;
type MonitorList = (typeof monitorLists)[number];
type Workspace = {
  more: Record<MonitorList, boolean>;
  sources: Entry[];
  rules: Entry[];
  channels: Entry[];
  roles: { code: string; label: string; type: string }[];
  currency: string;
  measurement: boolean;
  evidence: Proof[];
  dimensions: { code: string; options?: Choice[] }[];
  batches: {
    id: string;
    state: string;
    error: string;
    attempts: number;
    updated_at: string;
  }[];
  claims: {
    decision_id: string;
    claim_id: string;
    claim_no: string;
    finance_document: string | null;
    branch_id: string;
    day: string;
    amount: string;
    currency: string;
    state: string;
  }[];
  events: {
    id: string;
    external_key: string;
    system: string;
    code: string;
    revision: number;
    day: string;
    currency: string;
    total: string;
    status: string;
    candidate_id: string | null;
    journal_no: string | null;
  }[];
  collections: {
    id: string;
    provider_code: string;
    provider_event_id: string;
    status: string;
    processing_error: string | null;
  }[];
  crns: {
    id: string;
    invoice_id: string;
    invoice_no: string;
    status: string;
    control_number: string;
    attempts: number;
    error: string | null;
  }[];
  history: { record_id: string; action: string; reason: string; at: string }[];
};
type Reconciliation = {
  expected: string;
  received: string;
  posted: string;
  expectedCount: number;
  receivedCount: number;
  postedCount: number;
  exceptions: number;
  rows: {
    key: string;
    code: string;
    day: string;
    expected_on: string | null;
    expected_currency: string | null;
    expected_amount: string | null;
    received_on: string | null;
    received_currency: string | null;
    received_amount: string | null;
    posted_on: string | null;
    posted_currency: string | null;
    journal_amount: string | null;
    reversed_on: string | null;
    status: string;
    journal_id?: string;
  }[];
};
function datedAmount(
  day: string | null,
  currency: string | null,
  value: string | null,
) {
  if (!day) return null;
  return (
    <>
      <span className="block">{day}</span>
      {value !== null && currency + ' ' + formatMoney(value)}
    </>
  );
}
const linkClass =
  'text-sm font-medium text-primary-700 underline-offset-4 hover:underline';
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SectionCard title={title} contentClassName="grid min-w-0 gap-4">
      {children}
    </SectionCard>
  );
}
const status = (value: string | null | undefined) =>
  value ? <StatusBadge status={value} /> : null;
const root = '/tenant/finance/integrations';
const views = [
  ['sources', 'Source systems'],
  ['rules', 'Event mappings'],
  ['import', 'Payroll and event import'],
  ['claims', 'Claims recognition'],
  ['controls', 'Source control totals'],
  ['reconciliation', 'Reconciliation'],
  ['channels', 'Payment and fiscal connections'],
  ['migration', 'Legacy migration'],
  ['monitor', 'Monitoring and replay'],
];
const opts = (strings: string[]) =>
  strings.map((value) => ({ value, label: value }));
const today = () => new Date().toLocaleDateString('en-CA');
const initialMapping = (event: string): Mapping[] =>
  event === 'PAYROLL_APPROVED'
    ? [
        { field: 'GROSS', role: '', side: 'DEBIT' },
        { field: 'NET', role: '', side: 'CREDIT' },
        { field: 'TAX', role: '', side: 'CREDIT' },
      ]
    : [
        {
          field: event === 'PAYROLL_PAID' ? 'NET' : 'TOTAL',
          role: '',
          side: 'DEBIT',
        },
        {
          field: event === 'PAYROLL_PAID' ? 'NET' : 'TOTAL',
          role: '',
          side: 'CREDIT',
        },
      ];
function downloadTemplate(value: unknown) {
  const a = document.createElement('a'),
    url = URL.createObjectURL(
      new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }),
    );
  a.href = url;
  a.download = 'finance-import-template.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function MonitorFilters({
  search,
  unresolved,
  filterMonitor,
}: {
  search: string;
  unresolved: boolean;
  filterMonitor: (value: string, unresolved: boolean) => void;
}) {
  const [searchDraft, setSearchDraft] = useState(search);
  return (
    <form
      className="grid min-w-0 items-end gap-3 sm:grid-cols-2 xl:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        filterMonitor(searchDraft.trim(), unresolved);
      }}
    >
      <Input
        label="Search integration history"
        value={searchDraft}
        change={setSearchDraft}
      />
      <Button type="submit" variant="outline">
        Search
      </Button>
      <Button
        type="button"
        variant="ghost"
        onClick={() => {
          setSearchDraft('');
          filterMonitor('', false);
        }}
      >
        Clear filters
      </Button>
      <label className="flex min-h-11 items-center gap-2">
        <Checkbox
          className="finance-choice-control"
          defaultChecked={unresolved}
          onCheckedChange={(checked) =>
            filterMonitor(searchDraft.trim(), checked === true)
          }
        />
        Unresolved items only
      </label>
    </form>
  );
}
function WorkspacePage({
  scope,
  identity,
  permissions,
}: {
  scope: FoundationScope;
  identity: string;
  permissions: string[];
}) {
  const [params, setParams] = useSearchParams(),
    view = views.find((x) => x[0] === params.get('view'))?.[0] ?? 'sources';
  const search = params.get('search') ?? params.get('record') ?? '';
  const unresolved = params.get('unresolved') === 'true';
  const monitorParams =
    view === 'monitor'
      ? {
          search,
          unresolved: String(unresolved),
          ...Object.fromEntries(
            monitorLists.map((list) => [
              list + 'Page',
              params.get(list + 'Page') ?? '1',
            ]),
          ),
        }
      : {};
  const filterMonitor = (value: string, onlyUnresolved: boolean) =>
    setParams((old) => {
      const next = new URLSearchParams(old);
      next.delete('record');
      if (value) next.set('search', value);
      else next.delete('search');
      if (onlyUnresolved) next.set('unresolved', 'true');
      else next.delete('unresolved');
      for (const list of monitorLists) next.delete(list + 'Page');
      return next;
    });
  const [system, setSystem] = useState(''),
    [name, setName] = useState(''),
    [sourceCode, setSourceCode] = useState(''),
    [channel, setChannel] = useState('IMPORT'),
    [pem, setPublicKey] = useState(''),
    [reason, setReason] = useState('');
  const [event, setEvent] = useState('PAYROLL_APPROVED'),
    [effect, setEffect] = useState('JOURNAL'),
    [starts, setStarts] = useState(today),
    [mapping, setMapping] = useState<Mapping[]>(
      initialMapping('PAYROLL_APPROVED'),
    );
  const [alias, setAlias] = useState(''),
    [purpose, setPurpose] = useState('PAYMENT'),
    [proof, setProof] = useState(''),
    [key, setReference] = useState(''),
    [description, setDescription] = useState(''),
    [day, setDay] = useState(today),
    [parent, setParentRun] = useState(''),
    [currency, setCurrency] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({}),
    [dimensions, setDimensions] = useState<Record<string, string>>({}),
    [file, setFile] = useState<File | null>(null);
  const [from, setFrom] = useState(() => today().slice(0, 7) + '-01'),
    [to, setTo] = useState(today),
    [error, setError] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false);
  const workspaceQuery = useQuery({
    queryKey: ['finance-integration', scope.bookId, identity, monitorParams],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Workspace>(root, {
          params: { ...scope, ...monitorParams },
          signal,
        })
      ).data,
  });
  const workspace = workspaceQuery.data,
    source =
      system ||
      (view === 'reconciliation' || view === 'controls'
        ? 'NATIVE'
        : workspace?.sources.find((x) => x.state === 'ACTIVE')?.code) ||
      '',
    unit = currency || workspace?.currency || 'TZS';
  const reconciliationQuery = useQuery({
    queryKey: [
      'finance-integration-reconciliation',
      scope.bookId,
      identity,
      from,
      to,
      source,
      unit,
    ],
    enabled: view === 'reconciliation' && !!source && !!from && from <= to,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Reconciliation>(root + '/reconciliation', {
          params: { ...scope, from, to, system: source, currency: unit },
          signal,
        })
      ).data,
  });
  if (!workspace)
    return workspaceQuery.error ? (
      <Alert variant="destructive">
        {getApiErrorMessage(workspaceQuery.error)}
      </Alert>
    ) : (
      <div
        role="status"
        aria-label="Loading integrations"
        className="space-y-3"
      >
        <Skeleton className="h-11 w-full max-w-sm" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  const prepare = permissions.includes('finance-foundation:prepare'),
    review = permissions.includes('finance-foundation:review');
  const send = async (path: string, get: () => unknown | Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const input = await get();
      const { data } = await apiClient.post(root + '/' + path, {
        scope,
        input,
      });
      await workspaceQuery.refetch();
      if (data.state === 'FAILED') setError(data.error);
      else
        setMessage(
          data.count != null
            ? data.count + ' control records received.'
            : (data.state ?? 'Recorded.'),
        );
    } catch (e) {
      setError(
        e instanceof SyntaxError
          ? 'Invalid JSON file. Download the template and check the data.'
          : getApiErrorMessage(e),
      );
    } finally {
      setBusy(false);
    }
  };
  const actionButton = (
    label: string,
    path: string,
    get: () => unknown | Promise<unknown>,
    disabled = false,
  ) => (
    <Button
      type="button"
      size="sm"
      disabled={busy || disabled || workspaceQuery.isPlaceholderData}
      onClick={() => void send(path, get)}
    >
      {label}
    </Button>
  );
  const decisions = (x: Entry, path: string): ReactNode =>
    review && (
      <div className="flex flex-wrap gap-1">
        {(x.state === 'PENDING'
          ? ['APPROVE', 'REJECT']
          : path !== 'rules' && x.state === 'ACTIVE'
            ? ['SUSPEND']
            : path !== 'rules' && x.state === 'SUSPENDED'
              ? ['RESUME']
              : []
        ).map((action) => (
          <span key={action}>
            {actionButton(
              humanizeStatus(action),
              path + '/' + x.id + '/decision',
              () => ({ action, reason }),
              !reason.trim(),
            )}
          </span>
        ))}
      </div>
    );
  const sources = (includeNative = false) => (
    <Select
      label="Source system"
      value={source}
      change={setSystem}
      choices={[
        ...(includeNative
          ? [{ value: 'NATIVE', label: 'Insurance Max operational records' }]
          : []),
        ...workspace.sources
          .filter((x) => x.state === 'ACTIVE' || includeNative)
          .map((x) => ({ value: x.code, label: x.name + ' (' + x.code + ')' })),
      ]}
    />
  );
  const evidence = () => {
    const p = workspace.evidence.find((e) => e.id === proof);
    if (!p) throw Error('Select a supporting document.');
    return { id: p.id, documentId: p.documentId, hash: p.hash };
  };
  const evidenceField = (
    <Select
      label="Supporting document"
      value={proof}
      change={setProof}
      choices={workspace.evidence.map((p) => ({ value: p.id, label: p.label }))}
    />
  );
  const available = workspace.rules
    .filter(
      (r) =>
        r.system === source &&
        r.state === 'ACTIVE' &&
        r.starts <= day &&
        (view === 'migration'
          ? r.effect === 'ARCHIVE'
          : r.effect === 'JOURNAL'),
    )
    .sort((a, b) => b.starts.localeCompare(a.starts));
  const rule = available.find((r) => r.code === event) ?? available[0];
  const row = {
    externalKey: key,
    code: rule?.code ?? event,
    day,
    currency: unit,
    description,
    amounts,
    dimensions,
    ...(parent ? { parentKey: parent } : {}),
  };
  const template = {
    system: source || 'HRMS',
    rows: [
      {
        ...row,
        externalKey: 'RUN-001',
        amounts: Object.fromEntries(
          (view === 'migration'
            ? ['TOTAL']
            : Array.from(
                new Set(
                  (rule?.mapping ?? initialMapping(event)).map((x) => x.field),
                ),
              )
          ).map((n) => [n, '0']),
        ),
        dimensions: { BRANCH: '', COST_CENTRE: '' },
      },
    ],
  };
  const importFile = async () => {
    if (!file || file.size > 3000000)
      throw Error('Select a JSON file up to 3 MB.');
    const data = JSON.parse(await file.text());
    return { ...data, system: source, evidence: evidence() };
  };
  const fileControl = (
    <label className="finance-field">
      Source file
      <FileInput
        className="finance-file"
        type="file"
        accept=".json,application/json"
        onChange={(e) => setFile(e.target.files?.[0] ?? null)}
      />
    </label>
  );
  const reviewNote = review && (
    <Input
      label="Decision or replay reason"
      value={reason}
      change={setReason}
    />
  );
  const reconciliation = reconciliationQuery.data;
  const pages = (list: MonitorList) => {
    const page = Number(params.get(list + 'Page') ?? 1);
    const move = (toPage: number) =>
      setParams((old) => {
        const next = new URLSearchParams(old);
        next.set(list + 'Page', String(toPage));
        return next;
      });
    if (page === 1 && !workspace.more?.[list]) return null;
    return (
      <nav
        aria-label={list + ' history pages'}
        className="flex items-center gap-3 text-sm text-slate-600"
      >
        <Button
          variant="outline"
          size="sm"
          disabled={page <= 1 || workspaceQuery.isFetching}
          onClick={() => move(page - 1)}
        >
          Previous
        </Button>
        <span>Page {page}</span>
        <Button
          variant="outline"
          size="sm"
          disabled={!workspace.more?.[list] || workspaceQuery.isFetching}
          onClick={() => move(page + 1)}
        >
          Next
        </Button>
      </nav>
    );
  };
  return (
    <div className="space-y-5">
      <div className="max-w-sm">
        <Select
          label="Integration workspace"
          value={view}
          choices={views.map(([value, label]) => ({ value, label }))}
          change={(v) => {
            setParams((old) => {
              const n = new URLSearchParams(old);
              n.set('view', v);
              return n;
            });
            setSystem('');
            setError('');
            setMessage('');
            setFile(null);
          }}
        />
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {workspaceQuery.isPlaceholderData && (
        <p role="status" className="text-sm text-slate-500">
          Updating records…
        </p>
      )}
      {message && (
        <Alert role="status" variant="success">
          {message}
        </Alert>
      )}
      {view === 'sources' && (
        <Panel title="Source registration">
          {reviewNote}
          <DataTable
            headers={['Source', 'Code', 'Intake', 'Status', 'Decision']}
            rows={workspace.sources.map((x) => [
              x.name,
              x.code,
              x.channel,
              status(x.state),
              decisions(x, 'sources'),
            ])}
          />
          {prepare && (
            <>
              <Grid>
                <Input
                  label="Source code"
                  value={sourceCode}
                  change={setSourceCode}
                />
                <Input label="Source name" value={name} change={setName} />
                <Select
                  label="Intake method"
                  value={channel}
                  change={setChannel}
                  choices={[
                    { value: 'IMPORT', label: 'Controlled file import' },
                    { value: 'SIGNED', label: 'Signed batch' },
                  ]}
                />
              </Grid>
              {channel === 'SIGNED' && (
                <>
                  <Memo
                    label="Ed25519 public key"
                    value={pem}
                    change={setPublicKey}
                  />
                  <p className="text-sm text-slate-600">
                    Sign the canonical JSON object containing book, system, rows
                    and evidence with the source key. Include the Base64
                    signature in the import file.
                  </p>
                </>
              )}
              <div className="flex justify-end">
                {actionButton('Submit source', 'sources', () => ({
                  code: sourceCode,
                  name,
                  channel,
                  publicKey: pem,
                }))}
              </div>
            </>
          )}
        </Panel>
      )}
      {view === 'rules' && (
        <Panel title="Effective event mappings">
          <Link
            className={linkClass}
            to={'/apps/finance/setup?book=' + scope.bookId}
          >
            Open native posting rules in Finance setup
          </Link>
          {reviewNote}
          <DataTable
            headers={[
              'Source',
              'Event',
              'Version',
              'Effective',
              'Status',
              'Decision',
            ]}
            rows={workspace.rules.map((x) => [
              x.system,
              x.code,
              x.revision,
              x.starts,
              status(x.state),
              decisions(x, 'rules'),
            ])}
          />
          {prepare && (
            <>
              <Grid>
                {sources()}
                <Input
                  label="Event code"
                  value={event}
                  change={(v) => {
                    setEvent(v.toUpperCase());
                    setMapping(initialMapping(v.toUpperCase()));
                  }}
                />
                <Input
                  label="Effective from"
                  type="date"
                  value={starts}
                  change={setStarts}
                />
                <Select
                  label="Financial action"
                  value={effect}
                  change={setEffect}
                  choices={[
                    { value: 'JOURNAL', label: 'Submit balanced journal' },
                    { value: 'ARCHIVE', label: 'Retain pre-opening history' },
                  ]}
                />
              </Grid>
              {effect === 'JOURNAL' && (
                <>
                  {mapping.map((l, i) => (
                    <div
                      key={i}
                      className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4"
                    >
                      <Input
                        label="Source amount field"
                        value={l.field}
                        change={(v) =>
                          setMapping(
                            mapping.map((x, n) =>
                              n === i ? { ...x, field: v.toUpperCase() } : x,
                            ),
                          )
                        }
                      />
                      <Select
                        label="Journal side"
                        value={l.side}
                        choices={opts(['DEBIT', 'CREDIT'])}
                        change={(v) =>
                          setMapping(
                            mapping.map((x, n) =>
                              n === i
                                ? { ...x, side: v as Mapping['side'] }
                                : x,
                            ),
                          )
                        }
                      />
                      <Select
                        label="Account role"
                        value={l.role}
                        choices={workspace.roles.map((r) => ({
                          value: r.code,
                          label: r.code + ' · ' + r.label,
                        }))}
                        change={(v) =>
                          setMapping(
                            mapping.map((x, n) =>
                              n === i ? { ...x, role: v } : x,
                            ),
                          )
                        }
                      />
                      <Button
                        variant="outline"
                        onClick={() =>
                          setMapping(mapping.filter((_, n) => n !== i))
                        }
                      >
                        Remove line
                      </Button>
                    </div>
                  ))}
                  <Button
                    variant="outline"
                    className="justify-self-start"
                    onClick={() =>
                      setMapping([
                        ...mapping,
                        { field: '', side: 'CREDIT', role: '' },
                      ])
                    }
                  >
                    Add mapping line
                  </Button>
                </>
              )}
              <div className="flex justify-end">
                {actionButton('Submit mapping', 'rules', () => ({
                  system: source,
                  code: event,
                  starts,
                  effect,
                  mapping,
                }))}
              </div>
            </>
          )}
        </Panel>
      )}
      {(view === 'import' || view === 'migration') && (
        <Panel
          title={
            view === 'migration'
              ? 'Legacy transactions before the opening balance'
              : 'Payroll and financial events'
          }
        >
          {prepare && (
            <>
              <Grid>
                {sources()}
                {evidenceField}
                <Input
                  label="Accounting date"
                  type="date"
                  value={day}
                  change={setDay}
                />
                <Select
                  label="Approved event"
                  value={rule?.code ?? ''}
                  change={(v) => {
                    setEvent(v);
                    setAmounts({});
                  }}
                  choices={opts([...new Set(available.map((r) => r.code))])}
                />
                <Input
                  label="Transaction currency"
                  value={unit}
                  change={setCurrency}
                />
                <Input
                  label="External event reference"
                  value={key}
                  change={setReference}
                />
                <Input
                  label="Description"
                  value={description}
                  change={setDescription}
                />
                {rule?.code === 'PAYROLL_PAID' && (
                  <Input
                    label="Approved payroll run reference"
                    value={parent}
                    change={setParentRun}
                  />
                )}
                {(view === 'migration'
                  ? ['TOTAL']
                  : Array.from(new Set(rule?.mapping.map((l) => l.field) ?? []))
                ).map((k) => (
                  <Input
                    key={k}
                    label={k + ' amount'}
                    value={amounts[k] ?? ''}
                    change={(v) => setAmounts({ ...amounts, [k]: v })}
                  />
                ))}
                {workspace.dimensions
                  .filter((x) => x.options?.length)
                  .map((x) => (
                    <Select
                      key={x.code}
                      label={x.code}
                      value={dimensions[x.code] ?? ''}
                      choices={x.options ?? []}
                      change={(v) =>
                        setDimensions({ ...dimensions, [x.code]: v })
                      }
                    />
                  ))}
              </Grid>
              <div className="flex justify-end">
                {actionButton(
                  'Submit event',
                  'events',
                  () => ({ system: source, rows: [row], evidence: evidence() }),
                  !proof || !rule || !key,
                )}
              </div>
              <div className="flex flex-wrap items-end gap-3 border-t border-slate-200 pt-4">
                {fileControl}
                <Button
                  variant="outline"
                  onClick={() => downloadTemplate(template)}
                >
                  Download batch template
                </Button>
                {actionButton(
                  'Import batch',
                  'events',
                  importFile,
                  !file || !proof,
                )}
              </div>
            </>
          )}
          {view === 'migration' && (
            <p className="text-sm text-slate-600">
              Archived rows retain their original dates and amounts. Use the
              opening-balance imports for unpaid invoices and assets carried
              into the new book.
            </p>
          )}
        </Panel>
      )}
      {view === 'controls' && (
        <Panel title="Independent source totals">
          <p className="text-sm text-slate-600">
            Import the source extract for the period. Each row identifies the
            event, date, currency and expected amount.
          </p>
          {prepare && (
            <>
              <Grid>
                {sources(true)}
                {evidenceField}
                {fileControl}
              </Grid>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() =>
                    downloadTemplate({
                      rows: [
                        {
                          externalKey:
                            source === 'NATIVE'
                              ? 'INVOICE/<invoice UUID>'
                              : 'RUN-001',
                          code:
                            source === 'NATIVE'
                              ? 'PREMIUM_BILLED'
                              : 'PAYROLL_APPROVED',
                          day,
                          currency: unit,
                          amount: '100',
                        },
                      ],
                    })
                  }
                >
                  Download control template
                </Button>
                {actionButton(
                  'Import source totals',
                  'expectations',
                  importFile,
                  !file || !proof,
                )}
              </div>
            </>
          )}
        </Panel>
      )}
      {view === 'reconciliation' && (
        <Panel title="Source to ledger reconciliation">
          <Grid>
            {sources(true)}
            <Input label="From" type="date" value={from} change={setFrom} />
            <Input label="Through" type="date" value={to} change={setTo} />
            <Input label="Currency" value={unit} change={setCurrency} />
          </Grid>
          {reconciliationQuery.error && (
            <Alert variant="destructive">
              {getApiErrorMessage(reconciliationQuery.error)}
            </Alert>
          )}
          {reconciliation && (
            <>
              <KeyValueGrid
                columns={4}
                items={[
                  {
                    label: 'Expected',
                    value: `${unit} ${formatMoney(reconciliation.expected)}`,
                    meta: `${reconciliation.expectedCount} records`,
                  },
                  {
                    label: 'Received',
                    value: `${unit} ${formatMoney(reconciliation.received)}`,
                    meta: `${reconciliation.receivedCount} records`,
                  },
                  {
                    label: 'Posted',
                    value: `${unit} ${formatMoney(reconciliation.posted)}`,
                    meta: `${reconciliation.postedCount} records`,
                  },
                  { label: 'Exceptions', value: reconciliation.exceptions },
                ]}
              />
              <DataTable
                headers={[
                  'Reference',
                  'Event',
                  'Expected',
                  'Received',
                  'Posted',
                  'Reversed',
                  'Outcome',
                  'Journal',
                ]}
                rows={reconciliation.rows.map((r) => [
                  r.key,
                  r.code,
                  datedAmount(
                    r.expected_on,
                    r.expected_currency,
                    r.expected_amount,
                  ),
                  datedAmount(
                    r.received_on,
                    r.received_currency,
                    r.received_amount,
                  ),
                  datedAmount(r.posted_on, r.posted_currency, r.journal_amount),
                  datedAmount(
                    r.reversed_on,
                    r.posted_currency,
                    r.journal_amount === null ? null : '-' + r.journal_amount,
                  ),
                  status(r.status),
                  r.journal_id,
                ])}
              />
            </>
          )}
        </Panel>
      )}
      {view === 'claims' && (
        <Panel title="Approved claim decisions">
          <DataTable
            headers={[
              'Claim',
              'Recognition date',
              'Admitted amount',
              'Finance status',
              'Action',
            ]}
            rows={workspace.claims.map((r) => [
              r.claim_no,
              r.day,
              r.currency + ' ' + formatMoney(r.amount),
              r.state ? (
                status(r.state)
              ) : (
                <StatusBadge status="pending" label="Awaiting recognition" />
              ),
              r.state === 'SUPERSEDED' ? null : (
                <Link
                  className={linkClass}
                  to={
                    '/apps/finance/insurance-accounting?' +
                    new URLSearchParams({
                      book: scope.bookId,
                      view: '10',
                      ...(r.finance_document
                        ? { record: r.finance_document }
                        : {}),
                      action: workspace.measurement
                        ? 'MEASUREMENT_INPUT'
                        : 'CLAIM_LIABILITY',
                      claim: r.claim_id,
                      decision: r.decision_id,
                      day: r.day,
                      currency: r.currency,
                      branch: r.branch_id ?? '',
                    })
                  }
                >
                  {r.finance_document
                    ? 'Open finance record'
                    : 'Open accounting workflow'}
                </Link>
              ),
            ])}
          />
        </Panel>
      )}
      {view === 'channels' && (
        <Panel title="Payment and fiscal connections">
          {reviewNote}
          <DataTable
            headers={[
              'Connection',
              'Purpose',
              'Status',
              'Deployment credentials',
              'Decision',
            ]}
            rows={workspace.channels.map((x) => [
              x.alias,
              x.purpose,
              status(x.state),
              x.configured ? 'Configured' : 'Awaiting configuration',
              decisions(x, 'channels'),
            ])}
          />
          {prepare && (
            <>
              <Grid>
                <Input
                  label="Deployment connector alias"
                  value={alias}
                  change={setAlias}
                />
                <Select
                  label="Connection purpose"
                  value={purpose}
                  choices={opts(['PAYMENT', 'CRN', 'FISCAL'])}
                  change={setPurpose}
                />
              </Grid>
              <div className="flex justify-end">
                {actionButton('Submit connection', 'channels', () => ({
                  alias,
                  purpose,
                }))}
              </div>
            </>
          )}
          <p className="text-sm text-slate-600">
            Connection aliases refer to company-bound deployment credentials.
            Direct bank transfers and mobile-money files remain available in{' '}
            <Link
              to={'/apps/finance/cash-bank?book=' + scope.bookId}
              className="font-medium text-primary-700 underline-offset-4 hover:underline"
            >
              Cash and bank
            </Link>
            .
          </p>
        </Panel>
      )}
      {view === 'monitor' && (
        <>
          <Card className="p-4">
            <MonitorFilters
              key={String(unresolved) + '/' + search}
              {...{ search, unresolved, filterMonitor }}
            />
          </Card>
          <Panel title="Import outcomes">
            {reviewNote}
            <DataTable
              headers={['Batch', 'Status', 'Attempts', 'Last error', 'Action']}
              rows={workspace.batches.map((x) => [
                x.id,
                status(x.state),
                x.attempts,
                x.error,
                review &&
                  x.state === 'FAILED' &&
                  actionButton(
                    'Replay',
                    'batches/' + x.id + '/replay',
                    () => ({ reason }),
                    !reason.trim(),
                  ),
              ])}
            />
            {permissions.includes('finance-events:read') && (
              <Link className={linkClass} to="/apps/finance/events">
                Open the operational event monitor
              </Link>
            )}
            {pages('batches')}
          </Panel>
          <Panel title="Imported events">
            <DataTable
              headers={[
                'Source reference',
                'Rule version',
                'Accounting date',
                'Amount',
                'Outcome',
                'Journal or approval',
              ]}
              rows={workspace.events.map((e) => [
                e.system + ' / ' + e.external_key,
                e.code + ' · ' + e.revision,
                e.day,
                e.currency + ' ' + formatMoney(e.total),
                status(e.status),
                e.candidate_id && (
                  <Link
                    className={linkClass}
                    to={
                      '/apps/finance/general-ledger?view=' +
                      (e.journal_no ? 'ledger-activity' : 'approvals') +
                      '&book=' +
                      scope.bookId +
                      '&record=' +
                      e.candidate_id
                    }
                  >
                    {e.journal_no ?? 'Open approval'}
                  </Link>
                ),
              ])}
            />
            {pages('events')}
          </Panel>
          <Panel title="Signed payment collections">
            <DataTable
              headers={[
                'Provider',
                'Event',
                'Status',
                'Accounting or matching detail',
                'Action',
              ]}
              rows={workspace.collections.map((x) => [
                x.provider_code,
                x.provider_event_id,
                status(x.status),
                x.processing_error ?? 'Processed',
                review &&
                  (x.status === 'UNRESOLVED' ||
                    x.processing_error?.startsWith('ACCOUNTING_HELD:')) &&
                  actionButton(
                    'Retry collection',
                    'collections/' + x.id + '/replay',
                    () => ({ reason }),
                    !reason.trim(),
                  ),
              ])}
            />
            {pages('collections')}
          </Panel>
          <Panel title="Control number requests">
            <DataTable
              headers={[
                'Invoice',
                'Control number',
                'Status',
                'Attempts',
                'Last error',
              ]}
              rows={workspace.crns.map((x) => [
                <Link
                  className={linkClass}
                  to={'/apps/finance/invoices/' + x.invoice_id}
                >
                  {x.invoice_no}
                </Link>,
                x.control_number,
                status(x.status),
                x.attempts,
                x.error,
              ])}
            />
            {pages('crns')}
          </Panel>
          {!unresolved && (
            <Panel title="Integration decisions">
              <DataTable
                headers={['Time', 'Action', 'Reason']}
                rows={workspace.history.map((x) => [
                  new Date(x.at).toLocaleString(),
                  x.action,
                  x.reason,
                ])}
              />
              {pages('history')}
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
export function FinancialIntegrationPage() {
  return (
    <FinancePortalBook title="Financial integration">
      {(scope, identity, permissions) => (
        <WorkspacePage
          key={scope.bookId + identity}
          {...{ scope, identity, permissions }}
        />
      )}
    </FinancePortalBook>
  );
}
