import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionCard } from '@/components/shared/DetailSections';
import { StatusBadge, humanizeStatus } from '@/components/shared/StatusBadge';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  ActiveFilterRow,
  FilterButton,
  FilterPanelBody,
  FilterPanelFooter,
  FilterPanelFrame,
  FilterSelectField,
} from '@/components/ui/filter-panel';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  FINANCE_EVENT_STATUSES,
  financeEventsApi,
  type FinanceEventRow,
  type FinanceReplayRequest,
} from './api';

const PAGE_SIZE = 25;

function errorMessage(error: unknown): string {
  const data = (error as { response?: { data?: { message?: unknown } } })
    ?.response?.data;
  const message = data?.message;
  if (typeof message === 'string') return message;
  if (message && typeof message === 'object' && 'message' in message)
    return String((message as { message: unknown }).message);
  return 'The request failed.';
}

function duration(seconds: number | null | undefined): string {
  if (seconds == null) return '—';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)}h`;
  return `${(seconds / 86400).toFixed(1)}d`;
}

const statusTone: Record<
  string,
  'success' | 'muted' | 'info' | 'warning' | 'danger'
> = {
  PUBLISHED: 'success',
  PENDING: 'muted',
  PROCESSING: 'info',
  FAILED: 'warning',
  BLOCKED: 'danger',
  DEAD_LETTER: 'danger',
};

/**
 * Finance event monitoring. Totals come from server-side aggregates for the
 * caller's company; every action calls an authorized backend endpoint and the
 * server enforces permissions, company scope and maker/checker independence.
 */
export function FinanceEventMonitoringPage() {
  const queryClient = useQueryClient();
  const canRequest = useAuthStore((s) =>
    s.hasPermission('finance-events:replay-request'),
  );
  const canApprove = useAuthStore((s) =>
    s.hasPermission('finance-events:replay-approve'),
  );
  // The status filter lives in the address bar, so refresh and links keep it.
  const [params, setParams] = useSearchParams();
  const rawStatus = params.get('status') ?? '';
  const status = (FINANCE_EVENT_STATUSES as readonly string[]).includes(
    rawStatus,
  )
    ? rawStatus
    : '';
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const setStatus = (next: string) =>
    setParams(
      (current) => {
        const updated = new URLSearchParams(current);
        if (next) updated.set('status', next);
        else updated.delete('status');
        return updated;
      },
      { replace: true },
    );
  const [selected, setSelected] = useState<string | null>(null);

  const summary = useQuery({
    queryKey: ['finance', 'events', 'summary'],
    queryFn: financeEventsApi.summary,
  });
  const events = useQuery({
    queryKey: ['finance', 'events', 'list', status, page],
    queryFn: () =>
      financeEventsApi.list({
        status: status || undefined,
        page,
        pageSize: PAGE_SIZE,
      }),
  });
  const replays = useQuery({
    queryKey: ['finance', 'events', 'replays'],
    queryFn: () => financeEventsApi.replays(),
  });

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ['finance', 'events'] });

  const s = summary.data;
  const totalPages = Math.max(
    1,
    Math.ceil((events.data?.total ?? 0) / PAGE_SIZE),
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Finance events"
        description="Published means the consumer finished; the Accounting column shows whether a journal exists."
      />

      {summary.isError && (
        <Alert variant="destructive">{errorMessage(summary.error)}</Alert>
      )}

      {s && s.alerts.length > 0 && (
        <div className="space-y-2" aria-label="Alerts">
          {s.alerts.map((alert) => (
            <Alert
              key={alert.message}
              variant={alert.level === 'critical' ? 'destructive' : 'warning'}
            >
              {alert.message}
            </Alert>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-6">
        {FINANCE_EVENT_STATUSES.map((key) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setStatus(status === key ? '' : key);
              setPage(1);
            }}
            className="rounded-lg border border-slate-200 bg-white p-4 text-left shadow-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 aria-pressed:border-primary-600 aria-pressed:bg-primary-50"
            aria-pressed={status === key}
            data-testid={`count-${key}`}
          >
            <div className="text-[13px] font-medium text-slate-600">
              {humanizeStatus(key)}
            </div>
            <div className="mt-1 text-[22px] font-semibold tabular-nums text-slate-900">
              {s ? s.counts[key] : '—'}
            </div>
          </button>
        ))}
      </div>

      <Card>
        <CardContent className="grid grid-cols-2 gap-4 p-5 text-sm sm:grid-cols-4">
          <Metric label="Total events" value={s?.total} />
          <Metric
            label="Oldest open event"
            value={duration(s?.oldestOpenAgeSeconds)}
          />
          <Metric
            label="Latency 24h (avg / p95)"
            value={
              s
                ? `${duration(s.latency24h.avgSeconds)} / ${duration(s.latency24h.p95Seconds)}`
                : undefined
            }
          />
          <Metric
            label="Replays awaiting approval"
            value={s?.replays.awaiting_approval}
          />
          <Metric label="Open events retrying" value={s?.retrying} />
          <Metric label="Total attempts" value={s?.totalAttempts} />
          {s?.accountingOutcomes.map((row) => (
            <Metric
              key={row.accounting_outcome}
              label={`Accounting: ${row.accounting_outcome}`}
              value={row.n}
            />
          ))}
        </CardContent>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader className="space-y-2 border-b border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle>Events</CardTitle>
            <FilterButton
              ref={filterButton}
              count={status ? 1 : 0}
              open={filtersOpen}
              onClick={() => setFiltersOpen(true)}
            />
          </div>
          <ActiveFilterRow
            filters={
              status
                ? [
                    {
                      id: 'status',
                      label: `Status: ${humanizeStatus(status)}`,
                      onRemove: () => {
                        setStatus('');
                        setPage(1);
                      },
                    },
                  ]
                : []
            }
            onClearAll={() => {
              setStatus('');
              setPage(1);
            }}
            filterButton={filterButton}
          />
          <FilterPanelFrame
            open={filtersOpen}
            onOpenChange={setFiltersOpen}
            description="Narrow the finance events list"
            filterButton={filterButton}
          >
            <EventFilterDraft
              status={status}
              counts={s?.counts}
              onApply={(next) => {
                if (next !== status) {
                  setStatus(next);
                  setPage(1);
                }
                setFiltersOpen(false);
              }}
            />
          </FilterPanelFrame>
        </CardHeader>
        <CardContent className="p-0">
          {events.isError && (
            <Alert variant="destructive" className="m-4 w-auto">
              {errorMessage(events.error)}
            </Alert>
          )}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Attempts</TableHead>
                <TableHead>Age</TableHead>
                <TableHead>Business</TableHead>
                <TableHead>Accounting</TableHead>
                <TableHead>Failure</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.data?.items.map((row: FinanceEventRow) => (
                <TableRow key={row.id}>
                  <TableCell>
                    {row.event_type}
                    <span className="text-xs text-slate-500">
                      {' '}
                      v{row.schema_version}
                    </span>
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={row.status}
                      tone={statusTone[row.status] ?? 'muted'}
                    />
                  </TableCell>
                  <TableCell>{row.attempt_count}</TableCell>
                  <TableCell>{duration(row.age_seconds)}</TableCell>
                  <TableCell>{row.business_outcome ?? '—'}</TableCell>
                  <TableCell>
                    {row.accounting_outcome ?? '—'}
                    {row.accounting_reference && (
                      <div className="font-mono text-xs">
                        {row.accounting_reference}
                      </div>
                    )}
                  </TableCell>
                  <TableCell
                    className="max-w-xs truncate"
                    title={row.last_error ?? ''}
                  >
                    {row.failure_class ?? '—'}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setSelected(row.id)}
                    >
                      Inspect
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {events.data && events.data.items.length === 0 && (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-slate-500"
                  >
                    No events.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-[13px] text-slate-600">
            <span>
              {events.data?.total ?? 0} event(s) · page {page} of {totalPages}
            </span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {selected && (
        <EventDetail
          id={selected}
          canRequest={canRequest}
          onClose={() => setSelected(null)}
          onChanged={refresh}
        />
      )}

      <ReplayQueue
        requests={replays.data ?? []}
        canApprove={canApprove}
        canRequest={canRequest}
        onChanged={refresh}
      />
    </div>
  );
}

function Metric({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="min-w-0">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 break-words font-medium text-slate-900">
        {value === undefined ? '—' : String(value)}
      </div>
    </div>
  );
}

function EventDetail({
  id,
  canRequest,
  onClose,
  onChanged,
}: {
  id: string;
  canRequest: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [reason, setReason] = useState('');
  const detail = useQuery({
    queryKey: ['finance', 'events', 'detail', id],
    queryFn: () => financeEventsApi.detail(id),
  });
  const request = useMutation({
    mutationFn: () => financeEventsApi.requestReplay(id, reason),
    onSuccess: () => {
      toast.success('Replay requested; another user must approve it.');
      setReason('');
      onChanged();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const d = detail.data;
  const replayable = d && ['DEAD_LETTER', 'BLOCKED'].includes(d.event.status);

  return (
    <Card aria-label="Event detail">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b border-slate-200">
        <CardTitle className="min-w-0 break-all">Event {id}</CardTitle>
        <Button size="sm" variant="outline" onClick={onClose}>
          Close
        </Button>
      </CardHeader>
      <CardContent className="space-y-5 p-5 text-sm">
        {detail.isError && (
          <Alert variant="destructive">{errorMessage(detail.error)}</Alert>
        )}
        {d && (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Metric
                label="Type"
                value={`${d.event.event_type} v${d.event.schema_version}`}
              />
              <Metric label="Status" value={humanizeStatus(d.event.status)} />
              <Metric label="Event key" value={d.event.event_key} />
              <Metric label="Failure" value={d.event.failure_class ?? '—'} />
            </div>
            {d.event.last_error && (
              <Alert variant="destructive">{d.event.last_error}</Alert>
            )}

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                Outcomes
              </h3>
              {d.outcomes.length === 0 && (
                <p className="text-slate-500">No outcome recorded.</p>
              )}
              {d.outcomes.map((o) => (
                <div
                  key={o.id}
                  className="mb-2 rounded-md border border-slate-200 p-3"
                >
                  <div>
                    {o.consumer} · {o.operation} · {o.source_type} {o.source_id}
                    {o.source_revision ? ` rev ${o.source_revision}` : ''}
                  </div>
                  <div>
                    Business: <strong>{o.business_outcome}</strong> ·
                    Accounting: <strong>{o.accounting_outcome}</strong>
                    {o.accounting_reference && (
                      <span className="font-mono">
                        {' '}
                        (journal {o.accounting_reference})
                      </span>
                    )}
                  </div>
                  {o.detail && <div className="text-slate-500">{o.detail}</div>}
                </div>
              ))}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                Attempt history
              </h3>
              <ul className="space-y-1">
                {d.attempts.map((a) => (
                  <li key={a.id}>
                    #{a.claim_generation} {a.trigger} → {a.result}
                    {a.failure_class ? ` (${a.failure_class})` : ''} at{' '}
                    {new Date(a.finished_at).toLocaleString()}
                    {a.error ? ` — ${a.error}` : ''}
                  </li>
                ))}
              </ul>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-slate-900">
                Replay history
              </h3>
              {d.replays.length === 0 && (
                <p className="text-slate-500">No replay requests.</p>
              )}
              {d.replays.map((r) => (
                <div
                  key={r.id}
                  className="mb-2 rounded-md border border-slate-200 p-3"
                >
                  {humanizeStatus(r.status)} — {r.reason}
                  <ul className="mt-1 text-xs text-slate-500">
                    {r.audit?.map((a, i) => (
                      <li key={i}>
                        {a.action} by {a.actor_id} at{' '}
                        {new Date(a.recorded_at).toLocaleString()}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>

            {canRequest && replayable && (
              <form
                className="finance-form-section space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  request.mutate();
                }}
              >
                <label htmlFor="replay-reason" className="finance-field">
                  Replay reason
                </label>
                <Textarea
                  id="replay-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  minLength={10}
                  required
                />
                <Button
                  type="submit"
                  disabled={reason.trim().length < 10 || request.isPending}
                >
                  Request replay
                </Button>
              </form>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function ReplayQueue({
  requests,
  canApprove,
  canRequest,
  onChanged,
}: {
  requests: FinanceReplayRequest[];
  canApprove: boolean;
  canRequest: boolean;
  onChanged: () => void;
}) {
  const action = useMutation({
    mutationFn: ({
      id,
      kind,
    }: {
      id: string;
      kind: 'APPROVE' | 'REJECT' | 'EXECUTE' | 'CANCEL';
    }) =>
      kind === 'EXECUTE'
        ? financeEventsApi.executeReplay(id)
        : kind === 'CANCEL'
          ? financeEventsApi.cancelReplay(id)
          : financeEventsApi.decideReplay(id, kind),
    onSuccess: (_, { kind }) => {
      toast.success(`Replay ${kind.toLowerCase()} recorded.`);
      onChanged();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <SectionCard title="Replay requests" flush>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Event</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Reason</TableHead>
            <TableHead>Result</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {requests.map((r) => (
            <TableRow key={r.id}>
              <TableCell>
                {r.event_type}{' '}
                <span className="text-xs text-slate-500">
                  {r.event_status ? humanizeStatus(r.event_status) : '—'}
                </span>
              </TableCell>
              <TableCell>
                <StatusBadge status={r.status} />
              </TableCell>
              <TableCell className="max-w-xs truncate" title={r.reason}>
                {r.reason}
              </TableCell>
              <TableCell>{r.execution_result ?? '—'}</TableCell>
              <TableCell className="space-x-2 whitespace-nowrap">
                {canApprove && r.status === 'REQUESTED' && (
                  <>
                    <Button
                      size="sm"
                      onClick={() =>
                        action.mutate({ id: r.id, kind: 'APPROVE' })
                      }
                    >
                      Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        action.mutate({ id: r.id, kind: 'REJECT' })
                      }
                    >
                      Reject
                    </Button>
                  </>
                )}
                {canApprove && r.status === 'APPROVED' && (
                  <Button
                    size="sm"
                    onClick={() => action.mutate({ id: r.id, kind: 'EXECUTE' })}
                  >
                    Execute
                  </Button>
                )}
                {canRequest && ['REQUESTED', 'APPROVED'].includes(r.status) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => action.mutate({ id: r.id, kind: 'CANCEL' })}
                  >
                    Cancel
                  </Button>
                )}
              </TableCell>
            </TableRow>
          ))}
          {requests.length === 0 && (
            <TableRow>
              <TableCell
                colSpan={5}
                className="py-8 text-center text-slate-500"
              >
                No replay requests.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </SectionCard>
  );
}

/** The events table's filters as a draft; mounted only while the panel is open. */
function EventFilterDraft({
  status,
  counts,
  onApply,
}: {
  status: string;
  counts?: Record<string, number>;
  onApply: (status: string) => void;
}) {
  const [draft, setDraft] = useState(status);
  return (
    <>
      <FilterPanelBody>
        <FilterSelectField
          label="Status"
          allLabel="All statuses"
          options={FINANCE_EVENT_STATUSES.map((key) => ({
            value: key,
            label:
              counts?.[key] !== undefined
                ? `${humanizeStatus(key)} (${counts[key]})`
                : humanizeStatus(key),
          }))}
          value={draft}
          onChange={setDraft}
        />
      </FilterPanelBody>
      <FilterPanelFooter
        onReset={() => setDraft('')}
        resetDisabled={!draft}
        onApply={() => onApply(draft)}
      />
    </>
  );
}
