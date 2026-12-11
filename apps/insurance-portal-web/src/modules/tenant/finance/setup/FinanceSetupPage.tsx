import { useFinanceView, useFinanceBook } from '../use-finance-view';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { INSURER_PREMIUM_POSTING_TEMPLATE } from '@insurance-max/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  foundationReadApi,
  FOUNDATION_READ,
  type FoundationScope,
} from '../foundation/api';
import {
  CONFIG_PREPARE,
  CONFIG_REVIEW,
  POLICY_DECIDE,
  POLICY_PREPARE,
  SETUP_PREPARE,
  SETUP_REVIEW,
  setupApi,
  type SetupOverview,
  type SetupInput,
  type SetupEvidence,
} from './api';
import { SetupFields, SetupField } from './SetupFields';
import { ChartDraftEditor } from './ChartDraftEditor';
import { BookManagement } from './BookManagement';
import { FirstFinanceBook } from './FirstFinanceBook';
import { StandardBookSetup } from './StandardBookSetup';
import { downloadSetupEvidence } from './downloadSetupEvidence';
import { FinanceBookReadiness } from './FinanceBookReadiness';
import { HistoricalJournalArchive } from './HistoricalJournalArchive';
import { OperatingPostings } from './OperatingPostings';
import { CompanyLegalRecords } from './CompanyLegalRecords';
import { EvidenceUpload } from './EvidenceUpload';
import { OperatingBook } from './OperatingBook';
import { LedgerSetupDocuments } from './LedgerSetupDocuments';
import { AllocationReview } from './AllocationReview';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  guidedDraftDefaults,
  guidedEvidencePurpose,
  guidedStages,
} from './guidedSetup';

const financeSetupViews = [
  'standard',
  'guided',
  'steps',
  'operating',
  'company',
  'configuration',
  'allocations',
] as const;

const readOptions = {
  retry: false,
  staleTime: 0,
  gcTime: 0,
  placeholderData: undefined,
  refetchOnWindowFocus: true,
  refetchInterval: 60_000,
} as const;
const label = (s: string) =>
  s.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2');
const stepGuidance: Record<string, string> = {
  'G04-01': 'Check your company, legal records and insurance products.',
  'G04-02': 'Identify the people responsible for preparation and review.',
  'G04-03': 'Choose the accounting basis and assess the currencies used.',
  'G04-04': 'Set the financial calendar and rules for accounting periods.',
  'G04-05': 'Identify the source systems and records used by Finance.',
  'G04-06': 'Review the chart of accounts, account roles and dimensions.',
  'G04-07': 'Prepare and review the required accounting configurations.',
  'G04-08': 'Record the company’s accounting policy decisions.',
  'G04-09': 'Review the inactive acceptance and rehearsal evidence.',
  'G04-10': 'Check outstanding items and complete the setup review.',
};
const setupStages = [
  { title: 'Company', steps: ['G04-01'] },
  { title: 'People and approvals', steps: ['G04-02'] },
  { title: 'Book', steps: ['G04-03', 'G04-04'] },
  {
    title: 'Accounts and policies',
    steps: ['G04-05', 'G04-06', 'G04-07', 'G04-08'],
  },
  { title: 'Opening balances', steps: ['G04-09'] },
  { title: 'Review and activate', steps: ['G04-10'] },
] as const;

function setupIssueText(issue: string, steps: SetupOverview['steps']) {
  return issue.replace(
    /\bG04-(?:0[1-9]|10)\b/g,
    (id) => steps.find((step) => step.id === id)?.title ?? 'Earlier setup step',
  );
}
function setupStatus(item: SetupOverview['steps'][number]) {
  if (item.complete) return 'Reviewed';
  switch (item.latest?.state) {
    case 'SUBMITTED':
      return 'Awaiting review';
    case 'REJECTED':
      return 'Changes requested';
    case 'DRAFT':
      return 'Draft saved';
    case 'REVIEWED_INACTIVE':
      return 'Needs attention';
    default:
      return 'Not started';
  }
}

function ErrorBox({ error }: { error: unknown }) {
  const status = (error as { response?: { status?: number } })?.response
    ?.status;
  const payload = (
    error as {
      response?: {
        data?: {
          message?: unknown;
          issues?: unknown;
          error?: { message?: unknown; details?: { issues?: unknown } };
        };
      };
    }
  )?.response?.data;
  const message = payload?.error?.message ?? payload?.message;
  const details = payload?.error?.details?.issues ?? payload?.issues;
  const messages = [
    ...(typeof message === 'string'
      ? [message]
      : Array.isArray(message)
        ? message
        : []),
    ...(Array.isArray(details) ? details : []),
  ]
    .filter((v): v is string => typeof v === 'string' && v.length <= 4000)
    .slice(0, 20);
  return (
    <Alert variant="destructive">
      <AlertTitle>Finance setup could not be verified</AlertTitle>
      <AlertDescription>
        {status === 403
          ? 'Your access has expired or does not permit this action. Refresh access or contact your company administrator.'
          : status === 409
            ? 'The version or supporting evidence changed, or required setup information is missing. Refresh and resolve the listed requirements.'
            : 'The request could not be verified. Refresh and review the required information before trying again.'}
        {[400, 409, 422].includes(status ?? 0) && messages.length > 0 && (
          <ul className="mt-2 list-disc pl-5">
            {messages.map((m, i) => (
              <li key={i}>{m}</li>
            ))}
          </ul>
        )}
      </AlertDescription>
    </Alert>
  );
}
function Values({ value }: { value: unknown }) {
  if (value === null || value === undefined)
    return <span className="text-slate-500">Not supplied</span>;
  if (Array.isArray(value))
    return (
      <ul className="space-y-2">
        {value.map((v, i) => (
          <li key={i} className="rounded border p-2">
            <Values value={v} />
          </li>
        ))}
      </ul>
    );
  if (typeof value === 'object')
    return (
      <dl className="space-y-2">
        {Object.entries(value).map(([k, v]) => (
          <div key={k}>
            <dt className="font-semibold">{label(k)}</dt>
            <dd className="break-words pl-2">
              <Values value={v} />
            </dd>
          </div>
        ))}
      </dl>
    );
  return (
    <span className="whitespace-pre-wrap break-words">
      {typeof value === 'boolean' ? (value ? 'Yes' : 'No') : String(value)}
    </span>
  );
}
function Evidence({
  overview,
  value,
  change,
  disabled,
  scope,
  identity,
  canUpload,
  showUpload,
  guidedPurpose,
}: {
  overview: SetupOverview;
  value: SetupEvidence[];
  change: (v: SetupEvidence[]) => void;
  disabled: boolean;
  scope: FoundationScope;
  identity: string[];
  canUpload: boolean;
  showUpload: boolean;
  guidedPurpose?: string;
}) {
  const [selectedDocument, setDocument] = useState(''),
    [purposes, setPurposes] = useState<string[]>(
      guidedPurpose ? [guidedPurpose] : [],
    );
  const [downloadError, setDownloadError] = useState(false),
    [downloading, setDownloading] = useState(false);
  const download = async (e: SetupEvidence) => {
    setDownloadError(false);
    setDownloading(true);
    try {
      await downloadSetupEvidence(scope, e);
    } catch {
      setDownloadError(true);
    } finally {
      setDownloading(false);
    }
  };
  const available = overview.inventory.documents.filter(
    (d) => d.status === 'AVAILABLE' && d.version_status === 'AVAILABLE',
  );
  return (
    <fieldset className="finance-form-section space-y-3">
      <legend className="px-1 font-semibold">Supporting evidence</legend>
      {downloadError && (
        <p role="alert" className="finance-form-error">
          The exact evidence file is unavailable or has changed. Refresh the
          supporting document before reviewing.
        </p>
      )}
      {value.map((e, i) => (
        <div
          key={e.id + '/' + e.purpose}
          className="flex flex-wrap items-center gap-2 text-sm"
        >
          <span>
            {e.purpose} —{' '}
            {available.find((d) => d.version_id === e.id)?.title ??
              'Recorded document'}{' '}
            / {e.hash.slice(0, 12)}…
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={downloading}
            onClick={() => void download(e)}
          >
            Download evidence {i + 1}
          </Button>
          {!disabled && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => change(value.filter((_, j) => j !== i))}
            >
              Remove evidence {i + 1}
            </Button>
          )}
        </div>
      ))}
      {!available.length && (
        <p className="text-sm text-amber-800">
          Upload a supporting document, then select it and its purpose below.
        </p>
      )}
      {!disabled && showUpload && (
        <EvidenceUpload
          scope={scope}
          identity={identity}
          canUpload={canUpload}
        />
      )}
      {!disabled && available.length > 0 && (
        <>
          <label className="finance-field">
            Available company evidence
            <NativeSelect
              containerClassName="finance-select"
              value={selectedDocument}
              onChange={(e) => setDocument(e.target.value)}
            >
              <option value="">Select a document…</option>
              {available.map((d) => (
                <option key={d.version_id} value={d.version_id}>
                  {d.title ?? 'Document'} / version {d.version_number}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label className="finance-field">
            Evidence purpose
            <NativeSelect
              containerClassName="finance-select"
              multiple={guidedPurpose === ''}
              value={guidedPurpose === '' ? purposes : (purposes[0] ?? '')}
              onChange={(e) =>
                setPurposes(
                  Array.from(
                    e.target.selectedOptions,
                    (option) => option.value,
                  ).filter(Boolean),
                )
              }
            >
              <option value="">Select purpose…</option>
              {[
                'LICENCE',
                'TIN',
                'REGISTRATION',
                'BPRA_REGISTRATION',
                'MAINLAND_VAT',
                'ZANZIBAR_VAT',
                'ZTN',
                'ASSOCIATION',
                'LICENCE_APPLICABILITY',
                'TIRA_MAINTENANCE',
                'TIRA_ACCREDITATION',
                'HOME_LICENCE',
                'HOME_GOOD_STANDING',
                'TAX_APPLICABILITY',
                'APPOINTMENT',
                'ACCOUNTING_ASSESSMENT',
                'CALENDAR',
                'POPULATION',
                'CHART',
                'CONFIGURATION',
                'POLICY_REVIEW',
                'RECONCILIATION',
                'COMPLETION',
              ].map((p) => (
                <option key={p} value={p}>
                  {label(p)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button
            type="button"
            variant="outline"
            disabled={!selectedDocument || !purposes.length}
            onClick={() => {
              const d = available.find(
                (x) => x.version_id === selectedDocument,
              );
              if (d)
                change([
                  ...value,
                  ...purposes
                    .filter(
                      (purpose) =>
                        !value.some(
                          (e) => e.id === d.version_id && e.purpose === purpose,
                        ),
                    )
                    .map((purpose) => ({
                      id: d.version_id,
                      documentId: d.id,
                      hash: d.sha256_hash,
                      purpose,
                    })),
                ]);
            }}
          >
            Attach selected evidence
          </Button>
        </>
      )}
    </fieldset>
  );
}
function StepEditor({
  scope,
  overview,
  selected,
  identity,
  permissions,
  run,
  onEditingChange,
  guided = false,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  selected: SetupOverview['steps'][number];
  identity: string[];
  permissions: string[];
  run: (work: () => Promise<unknown>) => void;
  onEditingChange: (editing: boolean) => void;
  guided?: boolean;
}) {
  const detail = useQuery({
    ...readOptions,
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'detail',
      selected.latest?.id,
      selected.latest?.subjectHash,
    ],
    enabled: !!selected.latest,
    queryFn: ({ signal }) => setupApi.detail(scope, selected.latest!, signal),
  });
  const [editing, setEditing] = useState(false),
    [draft, setDraft] = useState<SetupInput | null>(null),
    [reason, setReason] = useState('');
  const preview = useMutation({
    mutationFn: (input: SetupInput) => setupApi.preview(scope, input),
  });
  const preparer = permissions.includes(SETUP_PREPARE),
    reviewer = permissions.includes(SETUP_REVIEW);
  const saved = detail.data?.subject.input;
  const input =
    draft ??
    saved ??
    ({
      purpose: 'COMPANY_SETUP',
      step: selected.id,
      version: 1,
      effectiveFrom: null,
      effectiveTo: null,
      answers: {},
      evidence: [],
      dependencies: [],
    } as SetupInput);
  const selfReview =
    overview.viewerIdentity.singleUserReview &&
    selected.latest?.makerSubjectId === overview.viewerIdentity.subjectId &&
    selected.latest?.makerNaturalPersonId ===
      overview.viewerIdentity.naturalPersonId;
  const canReview =
    selected.latest &&
    (selfReview ||
      (selected.latest.makerSubjectId !== overview.viewerIdentity.subjectId &&
        selected.latest.makerNaturalPersonId !==
          overview.viewerIdentity.naturalPersonId));
  const reviewers = overview.appointments?.filter(
    (item) => item.permission === 'REVIEW_CONFIG',
  );
  const assignedReviewer =
    reviewers?.length === 1 &&
    overview.inventory.people.find(
      (person) => person.binding_id === reviewers[0].bindingId,
    );
  const company = overview.steps[0].latest;
  const chart = selected.id === 'G04-07' ? overview.steps[5].latest : null;
  const prerequisites = useQuery({
    ...readOptions,
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'guided-defaults',
      company?.subjectHash,
      chart?.subjectHash,
    ],
    enabled: guided && selected.id !== 'G04-01' && !!company,
    queryFn: async ({ signal }) => {
      const [source, accounts] = await Promise.all([
        company ? setupApi.detail(scope, company, signal) : null,
        chart ? setupApi.detail(scope, chart, signal) : null,
      ]);
      return {
        interval: source?.subject.input,
        chart: accounts?.subject.input.answers,
      };
    },
  });
  const updateDraft = (value: SetupInput | null) => {
    preview.reset();
    setDraft(value);
  };
  const start = () => {
    const index = overview.steps.findIndex((s) => s.id === selected.id);
    const ownAppointment =
      selected.id === 'G04-02' && overview.viewerIdentity.singleUserReview
        ? overview.inventory.people.find(
            (person) =>
              person.subject_id === overview.viewerIdentity.subjectId &&
              person.natural_person_id ===
                overview.viewerIdentity.naturalPersonId &&
              person.user_status === 'active' &&
              person.membership_status === 'active',
          )
        : undefined;
    const next = {
      ...input,
      effectiveFrom: saved
        ? input.effectiveFrom
        : (prerequisites.data?.interval?.effectiveFrom ?? null),
      effectiveTo: saved
        ? input.effectiveTo
        : (prerequisites.data?.interval?.effectiveTo ?? null),
      answers:
        ownAppointment &&
        !input.answers.preparerBindingId &&
        !input.answers.reviewerBindingId
          ? {
              ...input.answers,
              preparerBindingId: ownAppointment.binding_id,
              reviewerBindingId: ownAppointment.binding_id,
            }
          : input.answers,
      version: (selected.latest?.version ?? 0) + 1,
      dependencies: overview.steps
        .slice(0, index)
        .flatMap((s) =>
          s.latest ? [{ id: s.latest.id, hash: s.latest.subjectHash }] : [],
        ),
    };
    updateDraft(
      guided && !saved
        ? {
            ...next,
            answers: {
              ...guidedDraftDefaults(overview, next, prerequisites.data?.chart),
              ...next.answers,
            },
          }
        : next,
    );
    setEditing(true);
    onEditingChange(true);
  };
  const saveDraft = (submit: boolean) =>
    run(async () => {
      const changeReason = reason.trim();
      if (submit)
        await setupApi.create(
          scope,
          input,
          changeReason,
          changeReason || 'Submitted for setup review.',
        );
      else await setupApi.create(scope, input, changeReason);
      setEditing(false);
      onEditingChange(false);
      updateDraft(null);
      setReason('');
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{selected.title}</CardTitle>
        {!guided && (
          <p className="text-sm text-slate-600">
            {stepGuidance[selected.id] ?? 'Review the details for this step.'}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Badge>
            {guided
              ? setupStatus(selected)
              : (selected.latest?.state ?? 'NOT PREPARED')}
          </Badge>
          {selected.latest && (
            <details className="text-xs">
              <summary>Version details</summary>
              <span className="break-all">
                Version {selected.latest.version} /{' '}
                {selected.latest.subjectHash}
              </span>
            </details>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {guided &&
          selected.latest?.state === 'SUBMITTED' &&
          !(reviewer && canReview) && (
            <p className="text-sm">
              {assignedReviewer
                ? `Waiting for ${assignedReviewer.first_name} ${assignedReviewer.last_name} to review this step.`
                : 'Waiting for the appointed book reviewer.'}
            </p>
          )}
        {detail.isError && <ErrorBox error={detail.error} />}
        {!!selected.latest && !detail.data && !detail.isError && (
          <p role="status">Loading the exact setup version…</p>
        )}
        {!!selected.latest && !editing && !!selected.issues.length && (
          <Alert variant="warning">
            <AlertTitle>Complete this step before review</AlertTitle>
            <AlertDescription>
              {selected.issues.some((issue) =>
                /source snapshot changed/i.test(issue),
              ) && (
                <p>
                  Source records changed after this draft was saved. Update the
                  relevant records, then select Edit this step and save a new
                  draft.
                </p>
              )}
              {selected.issues.some((issue) =>
                /selected product.*active version/i.test(issue),
              ) && (
                <p>
                  Check the effective dates and active product versions in{' '}
                  <a className="underline" href="/apps/product-engine/products">
                    Insurance products
                  </a>
                  , then return here and save a new draft.
                </p>
              )}
              <details>
                <summary className="cursor-pointer">
                  Show {selected.issues.length}{' '}
                  {selected.issues.length === 1 ? 'item' : 'items'} to address
                </summary>
                <ul className="list-disc space-y-1 pl-5">
                  {selected.issues.map((x, i) => (
                    <li key={i}>{setupIssueText(x, overview.steps)}</li>
                  ))}
                </ul>
              </details>
            </AlertDescription>
          </Alert>
        )}
        {preparer && !editing && (!selected.latest || detail.data) && (
          <Button onClick={start} disabled={guided && prerequisites.isFetching}>
            {selected.latest ? 'Edit this step' : 'Start this step'}
          </Button>
        )}
        {(editing || detail.data) && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <SetupField
                spec={{
                  key: 'effective-from',
                  label:
                    guided && selected.id === 'G04-01'
                      ? 'Setup starts on'
                      : 'Effective from',
                  type: 'date',
                }}
                value={input.effectiveFrom}
                disabled={!editing}
                change={(v) =>
                  updateDraft({
                    ...input,
                    effectiveFrom: typeof v === 'string' && v ? v : null,
                  })
                }
              />
              <SetupField
                spec={{
                  key: 'effective-to',
                  label:
                    guided && selected.id === 'G04-01'
                      ? 'Company review ends before'
                      : 'Ends before — optional',
                  type: 'date',
                }}
                value={input.effectiveTo}
                disabled={!editing}
                change={(v) =>
                  updateDraft({
                    ...input,
                    effectiveTo: typeof v === 'string' && v ? v : null,
                  })
                }
              />
            </div>
            {guided && editing && selected.id === 'G04-01' && (
              <Button
                type="button"
                variant="outline"
                disabled={
                  !input.effectiveFrom ||
                  !input.effectiveTo ||
                  input.effectiveTo <= input.effectiveFrom
                }
                onClick={() =>
                  updateDraft({
                    ...input,
                    answers: {
                      ...input.answers,
                      ...guidedDraftDefaults(overview, input),
                    },
                  })
                }
              >
                Select products active for these dates
              </Button>
            )}
            <SetupFields
              step={selected.id}
              answers={input.answers}
              change={(answers) => updateDraft({ ...input, answers })}
              overview={overview}
              disabled={!editing}
              evidence={input.evidence}
              changeWithEvidence={(answers, evidence) =>
                updateDraft({ ...input, answers, evidence })
              }
              scope={scope}
              identity={identity}
              canUploadEvidence={
                permissions.includes('documents:upload') ||
                permissions.includes('documents:register')
              }
              guidedStart={guided ? (input.effectiveFrom ?? '') : undefined}
            />
            <Evidence
              scope={scope}
              overview={overview}
              value={input.evidence}
              change={(evidence) => updateDraft({ ...input, evidence })}
              disabled={!editing}
              identity={identity}
              canUpload={
                permissions.includes('documents:upload') ||
                permissions.includes('documents:register')
              }
              showUpload={!['G04-05', 'G04-09'].includes(selected.id)}
              guidedPurpose={
                guided ? (guidedEvidencePurpose[selected.id] ?? '') : undefined
              }
            />
            {editing && (
              <>
                {guided && preview.isError && (
                  <ErrorBox error={preview.error} />
                )}
                {guided && preview.data && (
                  <div role="status" className="rounded border p-3 text-sm">
                    {preview.data.length ? (
                      <ul className="list-disc pl-5">
                        {preview.data.map((issue, index) => (
                          <li key={index}>
                            {setupIssueText(issue, overview.steps)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      'Ready to submit for review.'
                    )}
                  </div>
                )}
                <label className="finance-field">
                  Reason for this change (optional)
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <div className="finance-form-actions">
                  {guided && (
                    <Button
                      variant="outline"
                      disabled={preview.isPending}
                      onClick={() => preview.mutate(input)}
                    >
                      {preview.isPending
                        ? 'Checking…'
                        : 'Check before submitting'}
                    </Button>
                  )}
                  <Button onClick={() => saveDraft(true)}>
                    Save and submit for review
                  </Button>
                  <Button variant="outline" onClick={() => saveDraft(false)}>
                    Save draft
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setEditing(false);
                      onEditingChange(false);
                      updateDraft(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </>
            )}
          </>
        )}
        {!editing &&
          selected.latest &&
          detail.data &&
          ((preparer && selected.latest.state === 'DRAFT') ||
            (reviewer &&
              canReview &&
              selected.latest.state === 'SUBMITTED')) && (
            <div className="finance-form-section space-y-3">
              <label className="finance-field">
                Decision reason
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              {preparer &&
                selected.latest.state === 'DRAFT' &&
                selected.latest.makerSubjectId ===
                  overview.viewerIdentity.subjectId && (
                  <Button
                    disabled={!reason.trim()}
                    onClick={() =>
                      run(() =>
                        setupApi.decide(
                          scope,
                          selected.latest!,
                          'SUBMIT',
                          reason.trim(),
                        ),
                      )
                    }
                  >
                    Submit for review
                  </Button>
                )}
              {reviewer &&
                canReview &&
                selected.latest.state === 'SUBMITTED' && (
                  <div className="finance-form-actions">
                    <Button
                      disabled={!reason.trim()}
                      onClick={() =>
                        run(() =>
                          setupApi.decide(
                            scope,
                            selected.latest!,
                            'REVIEW_INACTIVE',
                            reason.trim(),
                          ),
                        )
                      }
                    >
                      {selfReview
                        ? 'Record self-review'
                        : guided
                          ? 'Approve setup step'
                          : 'Record independent inactive review'}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!reason.trim()}
                      onClick={() =>
                        run(() =>
                          setupApi.decide(
                            scope,
                            selected.latest!,
                            'REJECT',
                            reason.trim(),
                          ),
                        )
                      }
                    >
                      Reject with reason
                    </Button>
                  </div>
                )}
            </div>
          )}
        {detail.data && (
          <details>
            <summary className="cursor-pointer font-semibold">
              Audit history
            </summary>
            <ol className="mt-3 space-y-2">
              {detail.data.events.map((e) => (
                <li key={e.id} className="rounded border p-3 text-sm">
                  {label(e.action)} · {e.created_at}
                  <p>{e.reason}</p>
                </li>
              ))}
            </ol>
          </details>
        )}
      </CardContent>
    </Card>
  );
}

function Configurations({
  scope,
  overview,
  identity,
  permissions,
  run,
  guidedTask,
  guidedDates,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  identity: string[];
  permissions: string[];
  run: (work: () => Promise<unknown>) => void;
  guidedTask?: string;
  guidedDates?: SetupInput;
}) {
  const [file, setFile] = useState<unknown>(null),
    [error, setError] = useState(''),
    [reason, setReason] = useState(''),
    [selected, setSelected] = useState(''),
    [previousPosting, setPreviousPosting] = useState(''),
    [kind, setKind] = useState<'configuration' | 'policy'>(
      guidedTask === 'G04-08' ? 'policy' : 'configuration',
    );
  const [role, setRole] = useState(
      guidedTask === 'G04-05' ? overview.inventory.book.business_profile : '',
    ),
    [from, setFrom] = useState(guidedDates?.effectiveFrom ?? ''),
    [to, setTo] = useState(guidedDates?.effectiveTo ?? ''),
    [policyId, setPolicyId] = useState(''),
    [evidenceHash, setEvidenceHash] = useState('');
  const row = overview.inventory.configurations.find((c) => c.id === selected);
  const detail = useQuery({
    ...readOptions,
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'configuration',
      row?.id,
      row?.release_hash,
    ],
    enabled: !!row,
    queryFn: ({ signal }) => setupApi.configuration(scope, row!, signal),
  });
  const policy = overview.inventory.policies.find((p) => p.id === policyId),
    canPrepare = permissions.includes(CONFIG_PREPARE),
    canReview = permissions.includes(CONFIG_REVIEW);
  const policyDetail = useQuery({
    ...readOptions,
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'policy',
      policy?.id,
      policy?.definition_hash,
    ],
    enabled: !!policy,
    queryFn: ({ signal }) => setupApi.policy(scope, policy!, signal),
  });
  const availableEvidence = overview.inventory.documents.filter(
    (d) => d.status === 'AVAILABLE' && d.version_status === 'AVAILABLE',
  );
  const showPremiumTemplate =
    canPrepare &&
    (!guidedTask || guidedTask === 'G04-07') &&
    overview.accountingBasis === 'IFRS' &&
    overview.inventory.book.jurisdiction_code === 'TZ' &&
    ['GENERAL_INSURER', 'INSURER'].includes(
      overview.inventory.book.business_profile,
    );
  const reviewedPosting = overview.inventory.configurations.filter(
    (configuration) =>
      configuration.kind === 'POSTING_RULES' &&
      configuration.state === 'REVIEWED_INACTIVE' &&
      !configuration.configuration_key.startsWith(
        INSURER_PREMIUM_POSTING_TEMPLATE + '_',
      ),
  );
  const canPreparePremium = ['G04-01', 'G04-03', 'G04-06'].every((step) =>
    overview.steps.some((item) => item.id === step && item.complete),
  );
  return (
    <div className="space-y-5">
      <Card hidden={guidedTask === 'G04-05'}>
        <CardHeader>
          <CardTitle>Configuration and policy review</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!guidedTask && (
            <p className="text-sm">
              Prepared files use the agreed versioned contracts. Importing
              creates an inactive draft; independent review and policy decisions
              remain separate.
            </p>
          )}
          {canPrepare && (!guidedTask || guidedTask === 'G04-06') && (
            <ChartDraftEditor
              overview={overview}
              guidedDates={guidedDates}
              loadPredecessor={(previous) =>
                setupApi.configuration(scope, previous)
              }
              submit={(input, chartReason) =>
                run(() =>
                  setupApi.createConfiguration(scope, input, chartReason),
                )
              }
            />
          )}
          {showPremiumTemplate && (
            <section
              className="finance-form-section space-y-3"
              aria-label="Premium posting template"
            >
              <h3 className="font-semibold">Premium billing and collections</h3>
              <p className="text-sm">
                Prepare invoice memorandum and premium cash collection rules
                from the reviewed chart and products. Submit the draft for
                review before releasing it.
              </p>
              {reviewedPosting.length > 0 && (
                <label className="finance-field">
                  Reviewed posting rules to carry forward
                  <NativeSelect
                    value={previousPosting}
                    onChange={(event) => setPreviousPosting(event.target.value)}
                  >
                    <option value="">Start a new draft</option>
                    {reviewedPosting.map((configuration) => (
                      <option key={configuration.id} value={configuration.id}>
                        {configuration.configuration_key} v
                        {configuration.version}
                      </option>
                    ))}
                  </NativeSelect>
                </label>
              )}
              {!canPreparePremium && (
                <p className="text-sm">
                  Complete the company, accounting basis, and chart reviews
                  first.
                </p>
              )}
              <Button
                type="button"
                variant="outline"
                disabled={!canPreparePremium}
                onClick={() =>
                  run(async () => {
                    const draft = await setupApi.prepareInsurerPremiumPosting(
                      scope,
                      reviewedPosting.find(
                        (configuration) => configuration.id === previousPosting,
                      ),
                    );
                    setSelected(draft.id);
                  })
                }
              >
                Prepare premium posting draft
              </Button>
            </section>
          )}
          {(canPrepare || permissions.includes(POLICY_PREPARE)) && (
            <>
              <label className="finance-field">
                Prepared file type
                <NativeSelect
                  containerClassName="finance-select"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as typeof kind);
                    setFile(null);
                    setError('');
                  }}
                >
                  <option value="configuration">
                    Accounting configuration
                  </option>
                  <option value="policy">Accounting policy</option>
                </NativeSelect>
              </label>
              <label className="finance-field">
                Prepared review file
                <Input
                  aria-label="Prepared review file"
                  className="finance-file"
                  type="file"
                  accept=".json,application/json"
                  onChange={async (e) => {
                    setFile(null);
                    setError('');
                    const f = e.target.files?.[0];
                    if (!f) return;
                    if (f.size > 240000) {
                      setError('The prepared file is too large.');
                      return;
                    }
                    try {
                      const value: unknown = JSON.parse(await f.text());
                      if (
                        !value ||
                        typeof value !== 'object' ||
                        Array.isArray(value)
                      )
                        throw Error();
                      setFile(value);
                    } catch {
                      setError(
                        'The file is not a supported prepared review record.',
                      );
                    }
                  }}
                />
              </label>
              {error && (
                <p role="alert" className="finance-form-error">
                  {error}
                </p>
              )}
              {file !== null && (
                <details open>
                  <summary>Prepared values for review</summary>
                  <div className="mt-3 max-h-96 overflow-auto text-sm">
                    <Values value={file} />
                  </div>
                </details>
              )}
              <label className="finance-field">
                Preparation or review reason
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              <Button
                disabled={
                  !file ||
                  !reason.trim() ||
                  (kind === 'configuration'
                    ? !canPrepare
                    : !permissions.includes(POLICY_PREPARE))
                }
                onClick={() =>
                  run(async () => {
                    if (kind === 'configuration')
                      await setupApi.createConfiguration(
                        scope,
                        file,
                        reason.trim(),
                      );
                    else await setupApi.createPolicy(scope, file);
                    setFile(null);
                  })
                }
              >
                Import inactive draft
              </Button>
            </>
          )}
          {guidedTask !== 'G04-08' && (
            <label className="finance-field">
              Recorded accounting configuration
              <NativeSelect
                containerClassName="finance-select"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                <option value="">Select an exact version…</option>
                {overview.inventory.configurations.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.configuration_key.startsWith(
                      INSURER_PREMIUM_POSTING_TEMPLATE + '_',
                    )
                      ? `Premium billing and collections · ${c.effective_from} · ${label(c.state)}`
                      : `${label(c.kind)} / ${c.configuration_key} / v${c.version} / ${c.state}`}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {detail.isError && <ErrorBox error={detail.error} />}{' '}
          {detail.data && (
            <>
              <p className="break-all text-xs">
                Exact content: {row?.release_hash}
              </p>
              <details open>
                <summary>Recorded configuration</summary>
                <div className="mt-3 max-h-96 overflow-auto text-sm">
                  <Values value={detail.data.payload} />
                </div>
              </details>
              {(canPrepare || canReview) && (
                <label className="finance-field">
                  Decision reason
                  <Textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
              )}
              {row?.state === 'DRAFT' && canPrepare && (
                <Button
                  disabled={!reason.trim()}
                  onClick={() =>
                    run(() =>
                      setupApi.decideConfiguration(
                        scope,
                        row,
                        'SUBMIT',
                        reason.trim(),
                      ),
                    )
                  }
                >
                  Submit configuration
                </Button>
              )}
              {row?.state === 'SUBMITTED' && canReview && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    disabled={!reason.trim()}
                    onClick={() =>
                      run(() =>
                        setupApi.decideConfiguration(
                          scope,
                          row,
                          'REVIEW_INACTIVE',
                          reason.trim(),
                        ),
                      )
                    }
                  >
                    Review configuration inactive
                  </Button>
                  <Button
                    variant="outline"
                    disabled={!reason.trim()}
                    onClick={() =>
                      run(() =>
                        setupApi.decideConfiguration(
                          scope,
                          row,
                          'REJECT',
                          reason.trim(),
                        ),
                      )
                    }
                  >
                    Reject configuration
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
      {(canPrepare || canReview) &&
        (!guidedTask || guidedTask === 'G04-05') && (
          <Card>
            <CardHeader>
              <CardTitle>Source ownership</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {guidedTask && (
                <label className="finance-field">
                  Source decision reason
                  <Textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
              )}
              {canPrepare && (
                <>
                  <SetupField
                    spec={{ key: 'source-role', label: 'Legal source role' }}
                    value={role}
                    change={(v) => setRole(String(v ?? ''))}
                  />
                  <SetupField
                    spec={{
                      key: 'source-from',
                      label: 'Effective from',
                      type: 'date',
                    }}
                    value={from}
                    change={(v) => setFrom(String(v ?? ''))}
                  />
                  <SetupField
                    spec={{
                      key: 'source-to',
                      label: 'Ends before — optional',
                      type: 'date',
                    }}
                    value={to}
                    change={(v) => setTo(String(v ?? ''))}
                  />
                  <Button
                    disabled={!role || !from || !reason.trim()}
                    onClick={() =>
                      run(() =>
                        setupApi.createSource(
                          scope,
                          {
                            legalRole: role,
                            version:
                              Math.max(
                                0,
                                ...overview.inventory.sourceMaps
                                  .filter((m) => m.legal_role === role)
                                  .map((m) => m.mapping_version),
                              ) + 1,
                            effectiveFrom: from,
                            effectiveTo: to || null,
                          },
                          reason.trim(),
                        ),
                      )
                    }
                  >
                    Prepare owned source association
                  </Button>
                </>
              )}
              {overview.inventory.sourceMaps.map((m) => (
                <div key={m.id} className="rounded border p-3 text-sm">
                  <p>
                    {m.source_system} / {m.legal_role} / version{' '}
                    {m.mapping_version}
                  </p>
                  {canReview && (
                    <Button
                      variant="outline"
                      disabled={!reason.trim()}
                      onClick={() =>
                        run(() =>
                          setupApi.sourceRead(
                            scope,
                            m.id,
                            String(m.hash),
                            reason.trim(),
                          ),
                        )
                      }
                    >
                      Attest my source-review remit
                    </Button>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        )}
      {!!overview.inventory.policies.length &&
        (!guidedTask || guidedTask === 'G04-08') && (
          <Card>
            <CardHeader>
              <CardTitle>Exact policy decisions</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <label className="finance-field">
                Policy version
                <NativeSelect
                  containerClassName="finance-select"
                  value={policyId}
                  onChange={(e) => setPolicyId(e.target.value)}
                >
                  <option value="">Select a policy version…</option>
                  {overview.inventory.policies.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.policy_code} / v{p.version} / {p.state}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="finance-field">
                Decision evidence
                <NativeSelect
                  containerClassName="finance-select"
                  value={evidenceHash}
                  onChange={(e) => setEvidenceHash(e.target.value)}
                >
                  <option value="">Select available evidence…</option>
                  {availableEvidence.map((d) => (
                    <option key={d.version_id} value={d.sha256_hash}>
                      {d.title ?? 'Document'} / v{d.version_number}
                    </option>
                  ))}
                </NativeSelect>
              </label>
              <label className="finance-field">
                Policy decision reason
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              {policyDetail.isError && <ErrorBox error={policyDetail.error} />}{' '}
              {policyDetail.data && (
                <details open>
                  <summary>Exact policy treatment and audit evidence</summary>
                  <div className="mt-3 max-h-96 overflow-auto text-sm">
                    <Values value={policyDetail.data.definition} />
                    <Values value={policyDetail.data.events} />
                  </div>
                </details>
              )}
              {policy &&
                policyDetail.data &&
                (
                  [
                    'CONFIGURE',
                    'VALIDATE',
                    'APPROVE',
                    'NOT_APPLICABLE',
                  ] as const
                )
                  .filter((action) =>
                    action === 'CONFIGURE'
                      ? permissions.includes(POLICY_PREPARE) &&
                        policy.state === 'DRAFT'
                      : permissions.includes(POLICY_DECIDE) &&
                        ((action === 'VALIDATE' &&
                          policy.state === 'CONFIGURED') ||
                          (action === 'APPROVE' &&
                            policy.state === 'VALIDATED') ||
                          (action === 'NOT_APPLICABLE' &&
                            [
                              'DRAFT',
                              'CONFIGURED',
                              'BLOCKED_PENDING_APPROVAL',
                            ].includes(policy.state))),
                  )
                  .map((action) => (
                    <Button
                      key={action}
                      className="mr-2"
                      variant="outline"
                      disabled={!reason.trim() || !evidenceHash}
                      onClick={() =>
                        run(() =>
                          setupApi.decidePolicy(
                            scope,
                            policy,
                            action,
                            evidenceHash,
                            reason.trim(),
                          ),
                        )
                      }
                    >
                      {label(action)} exact policy
                    </Button>
                  ))}
              <p className="text-sm text-slate-600">
                Policy decisions require current scoped mandates and independent
                company-admin review. Activation is unavailable here.
              </p>
            </CardContent>
          </Card>
        )}
    </div>
  );
}
function BookSetup({
  scope,
  identity,
  permissions,
  editingStep,
  setEditingStep,
  firstBook,
}: {
  scope: FoundationScope;
  identity: string[];
  permissions: string[];
  editingStep: boolean;
  setEditingStep: (editing: boolean) => void;
  firstBook: boolean;
}) {
  const progressKey = `finance-setup-step/${identity[0]}/${identity[1]}/${scope.bookId}`;
  const [step, setStep] = useState(() => {
      try {
        const saved = window.localStorage.getItem(progressKey);
        return saved && /^G04-(0[1-9]|10)$/.test(saved) ? saved : '';
      } catch {
        return '';
      }
    }),
    [success, setSuccess] = useState(false);
  const { view, openView: setTab } = useFinanceView(financeSetupViews);
  const client = useQueryClient(),
    key = [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
    ];
  const query = useQuery({
    ...readOptions,
    queryKey: [...key, 'overview'],
    queryFn: ({ signal }) => setupApi.overview(scope, signal),
  });
  const overview = query.data;
  const standardBookProfile =
    !!overview &&
    overview.inventory.book.business_profile === 'GENERAL_INSURER' &&
    overview.inventory.book.jurisdiction_code === 'TZ' &&
    overview.inventory.company.default_currency === 'TZS' &&
    overview.completionMeaning !== 'DEMONSTRATION_ONLY' &&
    overview.bookRole !== 'SECONDARY' &&
    (!overview.functionalCurrency || overview.functionalCurrency === 'TZS');
  const eligible =
    standardBookProfile && (firstBook || overview.bookRole === 'PRIMARY');
  const canCheckStandard =
    standardBookProfile &&
    (permissions.includes(SETUP_PREPARE) ||
      permissions.includes('finance-foundation:release'));
  const standard = useQuery({
    ...readOptions,
    queryKey: [...key, 'standard'],
    enabled: canCheckStandard,
    queryFn: ({ signal }) => setupApi.standard(scope, signal),
  });
  const showStandard =
    canCheckStandard &&
    !!(standard.data?.available || standard.data?.standardActive);
  const normalSetup = eligible ? 'guided' : 'steps';
  const tab =
    view === 'standard'
      ? showStandard
        ? 'standard'
        : normalSetup
      : view === 'guided' && !eligible
        ? 'steps'
        : view;
  const companyReview = query.data?.steps[0]?.latest;
  const companyDetails = useQuery({
    ...readOptions,
    queryKey: [...key, 'detail', companyReview?.id, companyReview?.subjectHash],
    enabled: tab === 'guided' && !!companyReview,
    queryFn: ({ signal }) => setupApi.detail(scope, companyReview!, signal),
  });
  const mutation = useMutation({
    mutationFn: (work: () => Promise<unknown>) => work(),
    onSuccess: async () => {
      setSuccess(true);
      await client.invalidateQueries({ queryKey: key });
    },
  });
  if (query.isError) return <ErrorBox error={query.error} />;
  if (!overview)
    return <p role="status">Checking company setup and evidence…</p>;
  if (view === 'standard' && canCheckStandard && standard.isPending)
    return <p role="status">Loading standard book setup…</p>;
  const guided = tab === 'guided';
  const advanced = tab !== 'standard' && !guided;
  const active = guided && !!overview.operating?.activation?.current;
  const finalStep = overview.steps[overview.steps.length - 1];
  const selected =
    overview.steps.find((s) => s.id === step) ??
    (active
      ? finalStep
      : (overview.steps.find((s) => !s.complete) ?? finalStep));
  const guidedStage = guidedStages.findIndex(({ steps }) =>
    (steps as readonly string[]).includes(selected.id),
  );
  const guideTasks = overview.steps.filter((item) =>
    (guidedStages[guidedStage].steps as readonly string[]).includes(item.id),
  );
  const selectedIndex = overview.steps.findIndex((s) => s.id === selected.id);
  const goToStep = (id: string) => {
    if (editingStep || mutation.isPending) return;
    setStep(id);
    try {
      window.localStorage.setItem(progressKey, id);
    } catch {
      // Navigation remains available when browser storage is disabled.
    }
    setSuccess(false);
    mutation.reset();
  };
  const legal = overview.inventory.legalIdentifiers ?? {
    licenceNumber: overview.inventory.company.tira_license_number,
    taxIdentifier: overview.inventory.company.tin,
    registrationNumber: overview.inventory.company.brela_registration_number,
  };
  const tz = overview.inventory.tanzaniaSource?.profile;
  const registration =
    tz?.registry === 'BPRA'
      ? tz.bpraNumber
      : tz?.registry === 'OTHER'
        ? tz.otherRegistrationNo
        : legal.registrationNumber;
  const run = (work: () => Promise<unknown>) => {
    if (!mutation.isPending) {
      setSuccess(false);
      mutation.mutate(work);
    }
  };
  return (
    <div className="space-y-5">
      {tab === 'operating' && (
        <FinanceBookReadiness operating={overview.operating} />
      )}
      {!advanced &&
        overview.operating?.activation?.current &&
        overview.accountingBasis === 'IFRS' &&
        ['GENERAL_INSURER', 'INSURER'].includes(
          overview.inventory.book.business_profile,
        ) && (
          <section
            className="finance-form-surface space-y-3"
            aria-label="Premium billing and collections"
          >
            <h2 className="text-base font-semibold">
              Premium billing and collections
            </h2>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {(['premiumBilling', 'collections', 'collectionFunding'] as const)
                .flatMap((key) => {
                  const status = overview.operating?.readiness?.[key];
                  return status?.state === 'ACTION_REQUIRED'
                    ? [status.instruction]
                    : [];
                })
                .filter(
                  (message, index, values) => values.indexOf(message) === index,
                )
                .map((message) => (
                  <li key={message}>{message}</li>
                ))}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={editingStep || mutation.isPending}
                onClick={() => setTab('configuration')}
              >
                Review premium posting rules
              </Button>
              <Button asChild variant="outline">
                <Link
                  to={
                    '/apps/finance/cash-bank?view=bank-and-till-setup&book=' +
                    encodeURIComponent(scope.bookId)
                  }
                >
                  Set up a collection account
                </Link>
              </Button>
            </div>
          </section>
        )}
      {tab === 'operating' &&
        overview.operating?.activation &&
        permissions.includes('finance-foundation:release') && (
          <HistoricalJournalArchive scope={scope} identity={identity} />
        )}
      {tab === 'operating' &&
        (permissions.includes('finance-foundation:accept-journal') ||
          permissions.includes('finance-foundation:prepare')) && (
          <OperatingPostings
            scope={scope}
            canApprove={permissions.includes(
              'finance-foundation:accept-journal',
            )}
          />
        )}
      {!guided && tab !== 'standard' && (
        <p className="text-sm text-muted-foreground">
          {overview.steps.filter((s) => s.complete).length} of{' '}
          {overview.steps.length} steps reviewed
        </p>
      )}
      {view === 'standard' &&
        canCheckStandard &&
        !showStandard &&
        standard.data?.reason && (
          <p className="text-sm text-muted-foreground">
            {standard.data.reason}
          </p>
        )}
      {view === 'standard' && canCheckStandard && standard.isError && (
        <p role="alert" className="text-sm">
          Standard setup could not be loaded. Refresh to try again.
        </p>
      )}
      {overview.completionMeaning === 'DEMONSTRATION_ONLY' && (
        <Alert variant="warning">
          <AlertTitle>Demonstration evidence only</AlertTitle>
          <AlertDescription>
            Demonstration evidence cannot be used to activate the book.
          </AlertDescription>
        </Alert>
      )}
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (!editingStep && !mutation.isPending) setTab(value as typeof tab);
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          {advanced ? (
            <TabsList
              aria-label="Finance setup sections"
              className="flex min-w-0 flex-1 flex-wrap"
            >
              <TabsTrigger
                value="steps"
                className="flex-1 whitespace-normal text-center"
                disabled={editingStep || mutation.isPending}
              >
                Detailed setup
              </TabsTrigger>
              <TabsTrigger
                value="operating"
                disabled={editingStep || mutation.isPending}
              >
                Book activation
              </TabsTrigger>
              <TabsTrigger
                value="company"
                className="flex-1 whitespace-normal text-center"
                disabled={editingStep || mutation.isPending}
              >
                Company legal records
              </TabsTrigger>
              <TabsTrigger
                value="configuration"
                className="flex-1 whitespace-normal text-center"
                disabled={editingStep || mutation.isPending}
              >
                Configurations and policies
              </TabsTrigger>
              <TabsTrigger
                value="allocations"
                className="flex-1 whitespace-normal text-center"
                disabled={editingStep || mutation.isPending}
              >
                Recurring allocations
              </TabsTrigger>
            </TabsList>
          ) : (
            <span className="flex-1" />
          )}
          {advanced ? (
            eligible && (
              <Button
                variant="outline"
                disabled={editingStep || mutation.isPending}
                onClick={() => setTab('standard')}
              >
                Back to accounting book setup
              </Button>
            )
          ) : (
            <Button
              variant="outline"
              disabled={editingStep || mutation.isPending}
              onClick={() => setTab('steps')}
            >
              Advanced settings
            </Button>
          )}
          {tab === 'standard' &&
            !standard.data?.standardActive &&
            !standard.data?.submitted && (
              <Button
                variant="outline"
                disabled={editingStep || mutation.isPending}
                onClick={() => setTab('guided')}
              >
                Set up insurance posting
              </Button>
            )}
          <Button
            variant="outline"
            disabled={query.isFetching || mutation.isPending || editingStep}
            onClick={() => {
              void query.refetch();
              if (canCheckStandard) void standard.refetch();
            }}
          >
            Refresh
          </Button>
        </div>
        {showStandard && standard.data && (
          <TabsContent value="standard">
            <StandardBookSetup
              scope={scope}
              overview={overview}
              settings={standard.data}
              identity={identity}
              permissions={permissions}
              editing={editingStep}
              onEditingChange={setEditingStep}
              refresh={async () => {
                await Promise.all([
                  client.invalidateQueries({ queryKey: key }),
                  client.invalidateQueries({
                    queryKey: ['finance-setup', ...identity, 'scopes'],
                  }),
                ]);
              }}
            />
          </TabsContent>
        )}
        <TabsContent value="company" className="rounded-md border p-4">
          {overview.inventory.reportingEntity &&
            overview.inventory.reportingEntity.legal_name
              .trim()
              .toUpperCase() !==
              overview.inventory.company.name.trim().toUpperCase() && (
              <div className="space-y-2">
                <p>
                  Finance legal entity{' '}
                  {overview.inventory.reportingEntity.entity_code} is recorded
                  as {overview.inventory.reportingEntity.legal_name}.
                </p>
                {permissions.includes('finance-foundation:release') && (
                  <Button
                    variant="outline"
                    disabled={editingStep || mutation.isPending}
                    onClick={() =>
                      run(() =>
                        setupApi.alignLegalName(
                          scope,
                          overview.inventory.company.name,
                        ),
                      )
                    }
                  >
                    Use registered company name for this entity
                  </Button>
                )}
              </div>
            )}
          <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <p>Company: {overview.inventory.company.name}</p>
            {tz?.licensing !== 'OUTSIDE_REGULATED_ACTIVITY' && (
              <p>Licence: {legal.licenceNumber ?? 'Not supplied'}</p>
            )}
            {!(
              tz?.licensing === 'FOREIGN_ACCREDITATION' &&
              tz.localTaxRegistration === 'ASSESSED_NO_LOCAL_REGISTRATION'
            ) && (
              <p>
                {overview.inventory.book.jurisdiction_code === 'TZ'
                  ? 'TIN'
                  : 'Tax identifier'}
                : {legal.taxIdentifier ?? 'Not supplied'}
              </p>
            )}
            <p>
              Registration: {registration ?? 'Not supplied'}
              {tz?.registry === 'BRELA_AND_BPRA' &&
                tz.bpraNumber &&
                ' / BPRA ' + tz.bpraNumber}
            </p>
            <p>
              {overview.inventory.products.length} configured products;{' '}
              {overview.inventory.accounts.length} legacy accounts.
            </p>
            <p>
              System currency: {overview.inventory.company.default_currency}. A
              functional currency assessment is separate.
            </p>
          </div>
          <div className="mt-4">
            <CompanyLegalRecords
              company={overview.inventory.company}
              source={overview.inventory.tanzaniaSource}
              jurisdiction={overview.inventory.book.jurisdiction_code}
              canEdit={permissions.includes('update_company_data')}
              locked={editingStep}
              onEditingChange={setEditingStep}
              refresh={() => query.refetch()}
            />
          </div>
        </TabsContent>
        <TabsContent value="operating">
          <OperatingBook
            overview={overview}
            scope={scope}
            canRelease={permissions.includes('finance-foundation:release')}
            busy={mutation.isPending}
            run={run}
          />
          <LedgerSetupDocuments
            key={scope.bookId}
            scope={scope}
            identity={identity}
            overview={overview}
            permissions={permissions}
            busy={mutation.isPending}
            run={run}
          />
        </TabsContent>
        {success && (
          <p role="status" className="finance-form-success">
            Changes saved.
          </p>
        )}
        {mutation.isError && <ErrorBox error={mutation.error} />}
        <fieldset disabled={mutation.isPending} className="min-w-0 space-y-5">
          <TabsContent
            value={guided ? 'guided' : 'steps'}
            className="space-y-4"
          >
            <>
              {guided ? (
                <nav
                  aria-label="Guided setup progress"
                  className="finance-form-surface space-y-3"
                >
                  <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {guidedStages.map(({ title, steps: ids }, index) => {
                      const tasks = overview.steps.filter((item) =>
                        (ids as readonly string[]).includes(item.id),
                      );
                      const complete =
                        active ||
                        (tasks.every((item) => item.complete) &&
                          index !== guidedStages.length - 1);
                      return (
                        <li key={title}>
                          <button
                            type="button"
                            className="finance-step h-full"
                            disabled={editingStep || mutation.isPending}
                            aria-current={
                              index === guidedStage ? 'step' : undefined
                            }
                            onClick={() =>
                              goToStep(
                                (
                                  tasks.find((item) => !item.complete) ??
                                  tasks[0]
                                ).id,
                              )
                            }
                          >
                            <span className="font-semibold">
                              {index + 1}. {title}
                            </span>
                            {complete && (
                              <span className="text-xs">Complete</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  {guideTasks.length > 1 && (
                    <details>
                      <summary className="cursor-pointer text-sm">
                        Book settings checklist
                      </summary>
                      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                        {guideTasks.map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              className="finance-step"
                              disabled={editingStep || mutation.isPending}
                              aria-current={
                                selected.id === item.id ? 'true' : undefined
                              }
                              onClick={() => goToStep(item.id)}
                            >
                              <span>{item.title}</span>
                              <span className="text-xs">
                                {setupStatus(item)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {editingStep && (
                    <p className="text-sm">
                      Save or cancel your changes before changing steps.
                    </p>
                  )}
                </nav>
              ) : (
                <nav
                  aria-label="Setup progress"
                  className="finance-form-surface space-y-3"
                >
                  <progress
                    className="block h-2 w-full accent-primary"
                    value={overview.steps.filter((s) => s.complete).length}
                    max={overview.steps.length}
                    aria-label="Reviewed setup steps"
                  />
                  <div className="grid gap-2 sm:grid-cols-3 xl:grid-cols-6">
                    {setupStages.map((stage, index) => {
                      const tasks = overview.steps.filter((item) =>
                        (stage.steps as readonly string[]).includes(item.id),
                      );
                      const active = (
                        stage.steps as readonly string[]
                      ).includes(selected.id);
                      const reviewed = tasks.filter(
                        (item) => item.complete,
                      ).length;
                      return (
                        <button
                          key={stage.title}
                          type="button"
                          disabled={editingStep || mutation.isPending}
                          aria-current={active ? 'true' : undefined}
                          aria-label={
                            stage.title +
                            ', ' +
                            reviewed +
                            ' of ' +
                            tasks.length +
                            ' reviewed'
                          }
                          onClick={() => {
                            const next =
                              tasks.find((item) => !item.complete) ?? tasks[0];
                            if (next) goToStep(next.id);
                          }}
                          className="finance-step h-full"
                        >
                          <span className="block font-semibold">
                            {index + 1}. {stage.title}
                          </span>
                          <span className="text-xs text-slate-600">
                            {reviewed} of {tasks.length} reviewed
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <ol
                    className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
                    aria-label="Tasks in this stage"
                  >
                    {overview.steps.map((item, index) => {
                      const stage = setupStages.find((group) =>
                        (group.steps as readonly string[]).includes(
                          selected.id,
                        ),
                      );
                      if (
                        !stage ||
                        !(stage.steps as readonly string[]).includes(item.id)
                      )
                        return null;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            disabled={editingStep || mutation.isPending}
                            aria-current={
                              item.id === selected.id ? 'step' : undefined
                            }
                            onClick={() => goToStep(item.id)}
                            className="finance-step h-full"
                          >
                            <span className="font-semibold">
                              {index + 1}. {item.title}
                            </span>
                            <span className="text-xs text-slate-600">
                              {item.complete
                                ? 'Reviewed'
                                : item.latest?.state === 'SUBMITTED'
                                  ? 'Awaiting review'
                                  : item.latest?.state === 'REJECTED'
                                    ? 'Changes requested'
                                    : item.latest?.state === 'DRAFT'
                                      ? 'Draft saved'
                                      : item.latest?.state ===
                                          'REVIEWED_INACTIVE'
                                        ? 'Needs attention'
                                        : 'Not started'}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                  {editingStep && (
                    <p className="text-sm">
                      Save or cancel your changes before changing steps.
                    </p>
                  )}
                </nav>
              )}
              {selectedIndex === overview.steps.length - 1 && !active && (
                <Card>
                  <CardHeader>
                    <CardTitle>Setup review summary</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {!guided && (
                      <p className="text-sm">
                        This summary covers inactive setup review. Completing it
                        does not activate the book or accounting policies.
                      </p>
                    )}
                    {overview.steps.map((item, index) => (
                      <div key={item.id} className="rounded border p-3">
                        <button
                          type="button"
                          className="text-left font-semibold text-blue-700 underline"
                          disabled={editingStep || mutation.isPending}
                          onClick={() => goToStep(item.id)}
                        >
                          {!guided && `${index + 1}. `}
                          {item.title}
                        </button>
                        <p className="text-sm">
                          {guided
                            ? setupStatus(item)
                            : item.complete
                              ? 'Reviewed'
                              : item.latest?.state === 'SUBMITTED'
                                ? 'Awaiting review'
                                : item.latest?.state === 'DRAFT'
                                  ? 'Draft saved'
                                  : 'Not complete'}
                        </p>
                        {(!guided || item.id === selected.id) &&
                          item.latest &&
                          item.issues.length > 0 && (
                            <ul className="list-disc pl-5 text-sm">
                              {item.issues.map((issue, i) => (
                                <li key={i}>
                                  {setupIssueText(issue, overview.steps)}
                                </li>
                              ))}
                            </ul>
                          )}
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}
              {selected.id === 'G04-01' && (
                <section
                  className="rounded-md border p-4 space-y-3"
                  aria-label="Company details"
                >
                  <h2 className="font-semibold">Company details</h2>
                  {!guided && (
                    <p className="text-sm text-slate-600">
                      Update the company records first, then save the book setup
                      below. This keeps the setup in sync with your company
                      details.
                    </p>
                  )}
                  <CompanyLegalRecords
                    company={overview.inventory.company}
                    source={overview.inventory.tanzaniaSource}
                    jurisdiction={overview.inventory.book.jurisdiction_code}
                    canEdit={permissions.includes('update_company_data')}
                    locked={editingStep}
                    onEditingChange={setEditingStep}
                    refresh={() => query.refetch()}
                  />
                  {overview.inventory.reportingEntity &&
                    overview.inventory.reportingEntity.legal_name
                      .trim()
                      .toUpperCase() !==
                      overview.inventory.company.name.trim().toUpperCase() && (
                      <div className="space-y-2 text-sm">
                        <p>
                          The accounting entity name differs from the company
                          name.
                        </p>
                        {permissions.includes('finance-foundation:release') && (
                          <Button
                            variant="outline"
                            disabled={editingStep || mutation.isPending}
                            onClick={() =>
                              run(() =>
                                setupApi.alignLegalName(
                                  scope,
                                  overview.inventory.company.name,
                                ),
                              )
                            }
                          >
                            Use the registered company name
                          </Button>
                        )}
                      </div>
                    )}
                </section>
              )}
              {['G04-05', 'G04-06', 'G04-07', 'G04-08'].includes(
                selected.id,
              ) && (
                <details className="rounded-md border p-4">
                  <summary className="cursor-pointer font-semibold">
                    {selected.id === 'G04-05'
                      ? 'Register accounting sources'
                      : selected.id === 'G04-06'
                        ? 'Prepare chart and account roles'
                        : selected.id === 'G04-07'
                          ? 'Prepare accounting controls'
                          : 'Prepare accounting policies'}
                  </summary>
                  <Configurations
                    key={selected.id}
                    scope={scope}
                    overview={overview}
                    identity={identity}
                    permissions={permissions}
                    run={run}
                    guidedTask={guided ? selected.id : undefined}
                    guidedDates={
                      guided ? companyDetails.data?.subject.input : undefined
                    }
                  />
                </details>
              )}
              {selected.id === 'G04-09' && (
                <LedgerSetupDocuments
                  key={scope.bookId + '/opening'}
                  scope={scope}
                  identity={identity}
                  overview={overview}
                  permissions={permissions}
                  busy={mutation.isPending}
                  run={run}
                  guided={guided}
                  suggestedStart={
                    companyDetails.data?.subject.input.effectiveFrom ??
                    undefined
                  }
                  initialKind="OPENING"
                  kinds={[
                    'CURRENCY_CONTEXT',
                    'EXCHANGE_RATE',
                    'OPENING',
                    'B45_ACCEPTANCE',
                  ]}
                  title="Prepare opening balances and rehearsal"
                />
              )}
              {!(active && selected.id === finalStep.id) && (
                <StepEditor
                  key={tab + '/' + selected.id}
                  scope={scope}
                  overview={overview}
                  selected={selected}
                  identity={identity}
                  permissions={permissions}
                  run={run}
                  guided={guided}
                  onEditingChange={(editing) => {
                    if (editing) setStep(selected.id);
                    setEditingStep(editing);
                  }}
                />
              )}
              {selectedIndex === overview.steps.length - 1 && (
                <details
                  className="rounded-md border p-4"
                  open={
                    guided && (overview.complete || active) ? true : undefined
                  }
                >
                  <summary className="cursor-pointer font-semibold">
                    Prepare the live release and activate the book
                  </summary>
                  <LedgerSetupDocuments
                    key={scope.bookId}
                    scope={scope}
                    identity={identity}
                    overview={overview}
                    permissions={permissions}
                    busy={mutation.isPending}
                    run={run}
                    guided={guided && (overview.complete || active)}
                    initialKind="RELEASE"
                    kinds={['RELEASE']}
                    title="Live release and posting"
                  />
                  <OperatingBook
                    overview={overview}
                    scope={scope}
                    canRelease={permissions.includes(
                      'finance-foundation:release',
                    )}
                    busy={mutation.isPending}
                    run={run}
                    guided={guided}
                  />
                  {overview.operating?.activation?.current &&
                    overview.operating.deployment?.action === 'ENABLE' && (
                      <Button asChild variant="outline">
                        <Link
                          to={
                            '/apps/finance/general-ledger?view=book-rollout&book=' +
                            encodeURIComponent(scope.bookId)
                          }
                        >
                          Open ledger posting controls
                        </Link>
                      </Button>
                    )}
                </details>
              )}
              <div className="finance-form-actions justify-between">
                <Button
                  variant="outline"
                  disabled={
                    editingStep || mutation.isPending || selectedIndex <= 0
                  }
                  onClick={() => goToStep(overview.steps[selectedIndex - 1].id)}
                >
                  Back
                </Button>
                <Button
                  variant="outline"
                  disabled={
                    editingStep ||
                    mutation.isPending ||
                    selectedIndex >= overview.steps.length - 1
                  }
                  onClick={() => goToStep(overview.steps[selectedIndex + 1].id)}
                >
                  {guided ? 'Next task' : 'Continue'}
                </Button>
              </div>
            </>
          </TabsContent>
          <TabsContent value="configuration">
            <Configurations
              scope={scope}
              overview={overview}
              identity={identity}
              permissions={permissions}
              run={run}
            />
          </TabsContent>
          <TabsContent value="allocations">
            <AllocationReview
              scope={scope}
              identity={identity}
              permissions={permissions}
            />
          </TabsContent>
        </fieldset>
      </Tabs>
    </div>
  );
}
function ScopedSetup({
  identity,
  permissions,
}: {
  identity: string[];
  permissions: string[];
}) {
  const [editingStep, setEditingStep] = useState(false);
  const { view, openView } = useFinanceView(financeSetupViews);
  const query = useQuery({
    ...readOptions,
    queryKey: ['finance-setup', ...identity, 'scopes'],
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  const { selected, selectBook } = useFinanceBook(query.data);
  if (query.isError) return <ErrorBox error={query.error} />;
  if (!query.data)
    return <p role="status">Checking authorized Finance books…</p>;
  if (!query.data.length && permissions.includes('finance-foundation:release'))
    return (
      <FirstFinanceBook
        identity={identity}
        created={(flow) => {
          if (flow) openView(flow === 'standard' ? 'standard' : 'steps');
          void query.refetch();
        }}
      />
    );
  if (!query.data.length)
    return (
      <p>
        No Finance books are currently available. Contact your company
        administrator.
      </p>
    );
  const key = (s: FoundationScope) =>
    [s.tenantId, s.legalEntityId, s.bookId].join('/');
  const compact = query.data.length === 1;
  const management = selected &&
    !editingStep &&
    view !== 'standard' &&
    view !== 'guided' &&
    permissions.includes('finance-foundation:release') && (
      <BookManagement
        key={key(selected)}
        scope={selected}
        identity={identity}
      />
    );
  return (
    <div className="space-y-5">
      <section
        className="space-y-3 rounded-md border p-4"
        aria-label="Accounting book management"
      >
        {compact ? (
          <p className="text-sm font-medium">
            Accounting book · {selected?.book_code}
          </p>
        ) : (
          <label className="finance-field">
            Accounting book
            <NativeSelect
              containerClassName="finance-select"
              disabled={editingStep}
              value={selected ? key(selected) : ''}
              onChange={(e) => {
                const book = query.data.find((s) => key(s) === e.target.value);
                if (book) selectBook(book.bookId);
              }}
            >
              <option value="" disabled>
                Select an authorized book
              </option>
              {query.data.map((s) => (
                <option key={key(s)} value={key(s)}>
                  {s.entity_code} / {s.book_code}
                </option>
              ))}
            </NativeSelect>
          </label>
        )}
        {management && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              Manage books
            </summary>
            <div className="mt-3">{management}</div>
          </details>
        )}
      </section>
      {selected ? (
        <BookSetup
          key={key(selected)}
          scope={selected}
          identity={identity}
          permissions={permissions}
          editingStep={editingStep}
          setEditingStep={setEditingStep}
          firstBook={query.data.length === 1}
        />
      ) : (
        <p>Book access changed. Select a currently authorized book.</p>
      )}
    </div>
  );
}
export function FinanceSetupPage() {
  const { user, authorizationContext: context } = useAuthStore();
  const permitted = Boolean(
    user &&
    context &&
    context.userId === user.id &&
    context.scope === 'company' &&
    user.scope === 'company' &&
    context.companyId &&
    context.companyId === user.companyId &&
    context.companyMembershipId &&
    context.companyMembershipId === user.companyMembershipId &&
    context.permissions.includes(FOUNDATION_READ),
  );
  const identity =
    permitted && context
      ? [
          context.userId,
          context.companyId!,
          context.companyMembershipId!,
          context.sessionId ?? '',
          String(context.authorizationVersion),
        ]
      : [];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Finance setup"
        description="Set up your accounting book, company details and policies step by step."
      />
      {permitted && context ? (
        <ScopedSetup
          key={identity.join('/')}
          identity={identity}
          permissions={context.permissions}
        />
      ) : (
        <Alert variant="warning">
          <AlertTitle>Company Finance access required</AlertTitle>
          <AlertDescription>
            Sign in with the current company session and explicitly assigned
            Finance read access.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
