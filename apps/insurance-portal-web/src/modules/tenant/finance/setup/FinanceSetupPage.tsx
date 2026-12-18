import { useFinanceView, useFinanceBook } from '../use-finance-view';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { INSURER_PREMIUM_POSTING_TEMPLATE } from '@insurance-max/contracts';
import { PageHeader } from '@/components/shared/PageHeader';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { BookActivationWizard } from './BookActivationWizard';
import { FinanceBookReadiness } from './FinanceBookReadiness';
import { FinanceSetupNextAction } from './FinanceSetupNextAction';
import { InsurerControlDrafts } from './InsurerControlDrafts';
import { InsurerPolicyDraft } from './InsurerPolicyDraft';
import { usePremiumLedgerPlan } from './use-premium-ledger-plan';
import { OperatingControlInputs } from './OperatingControlInputs';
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
  controlNames,
  guidedDraftDefaults,
  guidedEvidencePurpose,
  guidedStages,
  setupTaskSlugs,
  workspaceStages,
} from './guidedSetup';
import {
  SetupWizardRail,
  StepStatusBadge,
  WizardFormSection,
  WizardStepHeader,
} from './SetupWizard';
import { setupStatus } from './setupStatus';

const financeSetupViews = [
  'workspace',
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
    <fieldset className="min-w-0 space-y-3">
      <legend className="sr-only">Supporting evidence</legend>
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
const formSections = [
  'When it applies',
  'Details',
  'Supporting evidence',
  'Check and submit',
] as const;
const plural = (count: number, one: string, many = one + 's') =>
  `${count} ${count === 1 ? one : many}`;
function countAnswers(answers: Record<string, unknown>) {
  return Object.values(answers).filter(
    (value) =>
      value !== null &&
      value !== undefined &&
      value !== '' &&
      !(Array.isArray(value) && value.length === 0),
  ).length;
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
  workspace = false,
  primaryTzsPreset = true,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  selected: SetupOverview['steps'][number];
  identity: string[];
  permissions: string[];
  run: (work: () => Promise<unknown>) => void;
  onEditingChange: (editing: boolean) => void;
  guided?: boolean;
  workspace?: boolean;
  primaryTzsPreset?: boolean;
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
    [dirty, setDirty] = useState(false),
    [section, setSection] = useState<number | null>(null),
    [dateError, setDateError] = useState(false),
    [reason, setReason] = useState('');
  const [deferralReason, setDeferralReason] = useState('');
  const rehearsal = useQuery({
    queryKey: [
      'finance-setup-ledger',
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'OPENING',
    ],
    enabled: workspace && selected.id === 'G04-09',
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'OPENING', signal),
  });
  const reviewedOpenings = (rehearsal.data ?? []).filter(
    (record) => record.mode === 'VALIDATION' && record.state === 'REVIEWED',
  );
  const [rehearsalId, setRehearsalId] = useState('');
  const reviewedOpening =
    reviewedOpenings.find((record) => record.id === rehearsalId) ??
    (reviewedOpenings.length === 1 ? reviewedOpenings[0] : undefined);
  const reviewedReconciliation = useQuery({
    queryKey: [
      'finance-setup-ledger',
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'detail',
      reviewedOpening?.id,
      reviewedOpening?.subject_hash,
    ],
    enabled: !!reviewedOpening,
    queryFn: ({ signal }) =>
      foundationReadApi.document(scope, reviewedOpening!, signal),
  });
  const premiumPlan = usePremiumLedgerPlan(
    scope,
    identity,
    overview,
    workspace &&
      selected.id === 'G04-08' &&
      overview.accountingBasis === 'IFRS' &&
      ['INSURER', 'GENERAL_INSURER'].includes(
        overview.inventory.book.business_profile,
      ),
  );
  const preview = useMutation({
    mutationFn: (input: SetupInput) => setupApi.preview(scope, input),
  });
  const preparer = permissions.includes(SETUP_PREPARE),
    reviewer = permissions.includes(SETUP_REVIEW);
  const saved = detail.data?.subject.input;
  const base =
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
  const reviewedChart =
    workspace && selected.id === 'G04-07'
      ? overview.inventory.configurations.find(
          (row) =>
            row.kind === 'ACCOUNT_ROLES' &&
            row.state === 'REVIEWED_INACTIVE' &&
            row.id === prerequisites.data?.chart?.chartReleaseId &&
            row.release_hash === prerequisites.data?.chart?.chartReleaseHash,
        )
      : undefined;
  const cashAccount = useQuery({
    queryKey: [
      'finance-setup-reviewed-cash',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      reviewedChart?.id,
      reviewedChart?.release_hash,
    ],
    enabled: !!reviewedChart,
    queryFn: async ({ signal }) => {
      const { payload } = await setupApi.configuration(
        scope,
        reviewedChart!,
        signal,
      );
      const proposal = payload.proposal;
      if (
        !proposal ||
        typeof proposal !== 'object' ||
        !('roles' in proposal) ||
        !Array.isArray(proposal.roles)
      )
        return null;
      const cash = proposal.roles.find((row) => row?.code === 'CASH');
      return typeof cash?.accountCode === 'string' ? cash.accountCode : null;
    },
  });
  // Builds the next version of this step from the saved answers, carrying
  // earlier reviewed steps forward as dependencies.
  const prepare = (from: SetupInput): SetupInput => {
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
      ...from,
      effectiveFrom: saved
        ? from.effectiveFrom
        : (prerequisites.data?.interval?.effectiveFrom ?? null),
      effectiveTo: saved
        ? from.effectiveTo
        : (prerequisites.data?.interval?.effectiveTo ?? null),
      answers:
        ownAppointment &&
        !from.answers.preparerBindingId &&
        !from.answers.reviewerBindingId
          ? {
              ...from.answers,
              preparerBindingId: ownAppointment.binding_id,
              reviewerBindingId: ownAppointment.binding_id,
            }
          : from.answers,
      version: (selected.latest?.version ?? 0) + 1,
      dependencies: overview.steps
        .slice(0, index)
        .flatMap((s) =>
          s.latest ? [{ id: s.latest.id, hash: s.latest.subjectHash }] : [],
        ),
    };
    return guided && !saved
      ? {
          ...next,
          answers: {
            ...guidedDraftDefaults(
              overview,
              next,
              prerequisites.data?.chart,
              primaryTzsPreset,
            ),
            ...next.answers,
          },
        }
      : next;
  };
  // A step nobody has prepared yet opens straight into the form; navigation
  // is only locked once the preparer changes something.
  const autoEditing =
    preparer && !selected.latest && !(guided && prerequisites.isFetching);
  const isEditing = editing || autoEditing;
  const input = draft ?? (autoEditing ? prepare(base) : base);
  const openSection = section ?? (input.effectiveFrom ? 1 : 0);
  const updateDraft = (value: SetupInput) => {
    preview.reset();
    setDraft(value);
    // Keep the preparer on the section they are working in.
    if (section === null) setSection(openSection);
    if (!dirty) {
      setDirty(true);
      onEditingChange(true);
    }
  };
  const close = () => {
    preview.reset();
    setDraft(null);
    setEditing(false);
    setReason('');
    setSection(null);
    setDateError(false);
    setDirty(false);
    onEditingChange(false);
  };
  const start = () => {
    preview.reset();
    setDraft(prepare(base));
    setSection(null);
    setEditing(true);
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
      close();
    });
  const datesInvalid =
    !!input.effectiveFrom &&
    !!input.effectiveTo &&
    input.effectiveTo <= input.effectiveFrom;
  const answerCount = countAnswers(input.answers);
  const isOpen = (index: number) => !isEditing || openSection === index;
  const next = (to: number) =>
    isEditing && (
      <div className="flex justify-end">
        <Button type="button" onClick={() => setSection(to)}>
          Next: {formSections[to]}
        </Button>
      </div>
    );
  const reconciliation = overview.inventory.documents.filter(
    (document) =>
      document.status === 'AVAILABLE' &&
      document.version_status === 'AVAILABLE' &&
      document.sha256_hash ===
        reviewedReconciliation.data?.payload.sourceEvidenceHash,
  );
  const loadPolicyDecisions = () => {
    const plan = premiumPlan.data;
    if (!plan || !deferralReason.trim()) return;
    const prior = (key: string, id: string) => {
      const rows = input.answers[key];
      return Array.isArray(rows)
        ? rows.find((row) => row?.id === id && row?.disposition)
        : undefined;
    };
    const deferred = (id: string) => ({
      id,
      disposition: 'DEFERRED',
      reason: deferralReason.trim(),
    });
    const policies = overview.catalog.policies.map(({ id, name }) => {
      const approved = plan.policies.find((row) => row.code === id);
      const policy = overview.inventory.policies.find(
        (row) => row.id === approved?.id,
      );
      if (approved && policy?.definition)
        return {
          id,
          disposition: 'PROPOSED_TREATMENT',
          selection: policy.definition.treatment,
          reason: `Reviewed company treatment for ${name}.`,
          policyVersionId: approved.id,
          policyVersionHash: approved.hash,
        };
      return (
        prior('policyDecisions', id) ??
        (plan.required.includes(id) ? { id } : deferred(id))
      );
    });
    updateDraft({
      ...input,
      answers: {
        ...input.answers,
        policyDecisions: policies,
        decisionSelections: overview.catalog.decisions.map(
          ({ id }) => prior('decisionSelections', id) ?? deferred(id),
        ),
      },
    });
  };
  return (
    <div className="space-y-4">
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
      {!!selected.latest && !isEditing && !!selected.issues.length && (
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
      {preparer && !selected.latest && !isEditing && (
        <p role="status">Preparing this step from your earlier answers…</p>
      )}
      {!preparer && !selected.latest && (
        <p className="finance-form-surface text-sm text-[var(--color-text-muted)]">
          This step has not been prepared yet.
        </p>
      )}
      {preparer && !isEditing && !!selected.latest && detail.data && (
        <div className="finance-form-surface flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm">
            Need to change these answers? Editing creates a new version for
            review.
          </p>
          <Button onClick={start} disabled={guided && prerequisites.isFetching}>
            Edit this step
          </Button>
        </div>
      )}
      {(isEditing || detail.data) && (
        <div className="space-y-3">
          <WizardFormSection
            index={1}
            title={
              guided && selected.id === 'G04-01'
                ? 'Setup dates'
                : formSections[0]
            }
            summary={
              input.effectiveFrom
                ? `From ${input.effectiveFrom}${input.effectiveTo ? ` until ${input.effectiveTo}` : ', no end date'}`
                : 'No dates entered yet'
            }
            done={!!input.effectiveFrom && !datesInvalid}
            open={isOpen(0)}
            collapsible={isEditing}
            onOpen={() => setSection(0)}
          >
            {isEditing && (
              <p className="text-sm text-[var(--color-text-muted)]">
                Choose the dates these answers apply to.
              </p>
            )}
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
                disabled={!isEditing}
                change={(v) => {
                  setDateError(false);
                  updateDraft({
                    ...input,
                    effectiveFrom: typeof v === 'string' && v ? v : null,
                  });
                }}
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
                disabled={!isEditing}
                change={(v) => {
                  setDateError(false);
                  updateDraft({
                    ...input,
                    effectiveTo: typeof v === 'string' && v ? v : null,
                  });
                }}
              />
            </div>
            {dateError && (
              <p role="alert" className="finance-form-error">
                The end date must be after the start date.
              </p>
            )}
            {guided && isEditing && selected.id === 'G04-01' && (
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={
                  !input.effectiveFrom || !input.effectiveTo || datesInvalid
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
            {isEditing && (
              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={() => {
                    if (datesInvalid) setDateError(true);
                    else setSection(1);
                  }}
                >
                  Next: {formSections[1]}
                </Button>
              </div>
            )}
          </WizardFormSection>
          <WizardFormSection
            index={2}
            title={formSections[1]}
            summary={
              answerCount
                ? `${plural(answerCount, 'answer')} recorded`
                : 'No answers yet'
            }
            done={answerCount > 0}
            open={isOpen(1)}
            collapsible={isEditing}
            onOpen={() => setSection(1)}
          >
            {workspace &&
              isEditing &&
              selected.id === 'G04-07' &&
              !['paymentTerms', 'paymentMethods', 'approvalLimits'].some(
                (key) =>
                  Array.isArray(input.answers[key]) &&
                  input.answers[key].length > 0,
              ) && (
                <OperatingControlInputs
                  overview={overview}
                  cashAccount={cashAccount.data ?? undefined}
                  apply={(values) =>
                    updateDraft({
                      ...input,
                      answers: { ...input.answers, ...values },
                    })
                  }
                />
              )}
            <SetupFields
              step={selected.id}
              answers={input.answers}
              change={(answers) => updateDraft({ ...input, answers })}
              overview={overview}
              disabled={!isEditing}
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
            {workspace &&
              isEditing &&
              selected.id === 'G04-09' &&
              !!reviewedOpenings.length && (
                <div className="finance-form-section space-y-3">
                  {reviewedOpenings.length > 1 && (
                    <label className="finance-field">
                      Reviewed rehearsal opening
                      <NativeSelect
                        value={rehearsalId}
                        onChange={(event) => setRehearsalId(event.target.value)}
                      >
                        <option value="">
                          Select the rehearsal for this cutover
                        </option>
                        {reviewedOpenings.map((record) => (
                          <option key={record.id} value={record.id}>
                            {record.document_key} · version {record.version}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    disabled={reconciliation.length !== 1}
                    onClick={() => {
                      const [document] = reconciliation;
                      if (!document) return;
                      updateDraft({
                        ...input,
                        answers: {
                          ...input.answers,
                          reconciliationEvidenceHash: document.sha256_hash,
                        },
                        evidence: [
                          ...input.evidence.filter(
                            (item) => item.purpose !== 'RECONCILIATION',
                          ),
                          {
                            id: document.version_id,
                            documentId: document.id,
                            hash: document.sha256_hash,
                            purpose: 'RECONCILIATION',
                          },
                        ],
                      });
                    }}
                  >
                    Use reconciliation evidence from the reviewed rehearsal
                  </Button>
                </div>
              )}
            {workspace &&
              isEditing &&
              selected.id === 'G04-08' &&
              premiumPlan.data && (
                <div className="finance-form-section space-y-3">
                  <p className="text-sm">
                    Use the approved policies for this release and record why
                    the remaining incomplete decisions are deferred.
                  </p>
                  <label className="finance-field">
                    Reason to defer decisions outside this release
                    <Input
                      value={deferralReason}
                      onChange={(event) =>
                        setDeferralReason(event.target.value)
                      }
                    />
                  </label>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={
                      !deferralReason.trim() ||
                      !premiumPlan.data.required.every((code) =>
                        premiumPlan.data.policies.some(
                          (policy) => policy.code === code,
                        ),
                      )
                    }
                    onClick={loadPolicyDecisions}
                  >
                    Apply approved policies and defer remaining decisions
                  </Button>
                </div>
              )}
            {next(2)}
          </WizardFormSection>
          <WizardFormSection
            index={3}
            title={formSections[2]}
            summary={
              input.evidence.length
                ? `${plural(input.evidence.length, 'document')} attached`
                : 'No evidence attached yet'
            }
            done={input.evidence.length > 0}
            open={isOpen(2)}
            collapsible={isEditing}
            onOpen={() => setSection(2)}
          >
            <Evidence
              scope={scope}
              overview={overview}
              value={input.evidence}
              change={(evidence) => updateDraft({ ...input, evidence })}
              disabled={!isEditing}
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
            {next(3)}
          </WizardFormSection>
          {isEditing && (
            <WizardFormSection
              index={4}
              title={formSections[3]}
              summary={
                preview.data
                  ? preview.data.length
                    ? `${plural(preview.data.length, 'item')} to resolve`
                    : 'Ready to submit for review'
                  : 'Check your answers, then submit them for review'
              }
              done={!!preview.data && !preview.data.length}
              open={isOpen(3)}
              collapsible
              onOpen={() => setSection(3)}
            >
              <p className="text-sm text-[var(--color-text-muted)]">
                Check finds anything still missing without saving. Submitting
                sends this step to the appointed reviewer.
              </p>
              {preview.isError && <ErrorBox error={preview.error} />}
              {preview.data && (
                <div role="status" className="finance-form-surface text-sm">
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
              <Button
                type="button"
                variant="outline"
                className="self-start"
                disabled={preview.isPending}
                onClick={() => preview.mutate(input)}
              >
                {preview.isPending ? 'Checking…' : 'Check before submitting'}
              </Button>
              <label className="finance-field">
                Reason for this change (optional)
                <Textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            </WizardFormSection>
          )}
          {isEditing && (
            <div className="finance-form-actions justify-end">
              {(dirty || editing) && (
                <Button variant="outline" className="mr-auto" onClick={close}>
                  {dirty ? 'Discard changes' : 'Cancel'}
                </Button>
              )}
              <Button variant="outline" onClick={() => saveDraft(false)}>
                Save draft
              </Button>
              <Button onClick={() => saveDraft(true)}>
                Save and submit for review
              </Button>
            </div>
          )}
        </div>
      )}
      {!isEditing &&
        selected.latest &&
        detail.data &&
        ((preparer && selected.latest.state === 'DRAFT') ||
          (reviewer && canReview && selected.latest.state === 'SUBMITTED')) && (
          <div className="finance-form-surface space-y-3">
            <h3 className="font-semibold">
              {selected.latest.state === 'DRAFT'
                ? 'Submit for review'
                : 'Review this step'}
            </h3>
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
            {reviewer && canReview && selected.latest.state === 'SUBMITTED' && (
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
      {detail.data && selected.latest && (
        <div className="space-y-2 text-sm">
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
          <details className="text-xs">
            <summary className="cursor-pointer">Version details</summary>
            <span className="break-all">
              Version {selected.latest.version} / {selected.latest.subjectHash}
            </span>
          </details>
        </div>
      )}
    </div>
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
  workspace = false,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  identity: string[];
  permissions: string[];
  run: (work: () => Promise<unknown>) => void;
  guidedTask?: string;
  guidedDates?: SetupInput;
  workspace?: boolean;
}) {
  const [file, setFile] = useState<unknown>(null),
    [error, setError] = useState(''),
    [reason, setReason] = useState(''),
    [selected, setSelected] = useState(''),
    [previousPosting, setPreviousPosting] = useState(''),
    [includePaaLedger, setIncludePaaLedger] = useState(false),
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
    (!guidedTask || guidedTask === 'G04-07') &&
    overview.accountingBasis === 'IFRS' &&
    overview.inventory.book.jurisdiction_code === 'TZ' &&
    ['GENERAL_INSURER', 'INSURER'].includes(
      overview.inventory.book.business_profile,
    );
  const guidedInsurer =
    workspace &&
    overview.accountingBasis === 'IFRS' &&
    overview.inventory.book.jurisdiction_code === 'TZ' &&
    ['INSURER', 'GENERAL_INSURER'].includes(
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
          {guidedInsurer && ['G04-06', 'G04-07'].includes(guidedTask ?? '') && (
            <InsurerControlDrafts
              scope={scope}
              overview={overview}
              canPrepare={canPrepare}
              canReview={canReview}
              dimensions={guidedTask === 'G04-06'}
              run={run}
              open={setSelected}
            />
          )}
          {guidedInsurer &&
            guidedTask === 'G04-08' &&
            permissions.includes(POLICY_PREPARE) && (
              <InsurerPolicyDraft
                scope={scope}
                overview={overview}
                identity={identity}
                run={run}
                open={(id, hash) => {
                  setPolicyId(id);
                  if (hash) setEvidenceHash(hash);
                }}
              />
            )}
          {showPremiumTemplate && (canPrepare || workspace) && (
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
              {canPrepare && reviewedPosting.length > 0 && (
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
              {workspace && canPrepare && !previousPosting && (
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox
                    checked={includePaaLedger}
                    onCheckedChange={(checked) =>
                      setIncludePaaLedger(checked === true)
                    }
                  />
                  Use the company’s approved Premium Allocation Approach mapping
                  with the reviewed journal accounts.
                </label>
              )}
              {!canPreparePremium && (
                <p className="text-sm">
                  Complete the company, accounting basis, and chart reviews
                  first.
                </p>
              )}
              {canPrepare && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    !canPreparePremium ||
                    (workspace && !previousPosting && !includePaaLedger)
                  }
                  onClick={() =>
                    run(async () => {
                      const previous = reviewedPosting.find(
                        (configuration) => configuration.id === previousPosting,
                      );
                      const draft =
                        workspace && !previous
                          ? await setupApi.prepareInsurerPremiumPosting(
                              scope,
                              undefined,
                              includePaaLedger,
                            )
                          : await setupApi.prepareInsurerPremiumPosting(
                              scope,
                              previous,
                            );
                      setSelected(draft.id);
                    })
                  }
                >
                  Prepare premium posting draft
                </Button>
              )}
            </section>
          )}
          {(canPrepare || permissions.includes(POLICY_PREPARE)) && (
            <details open={!workspace ? true : undefined} className="space-y-3">
              <summary className="cursor-pointer font-medium">
                Import a prepared configuration or policy
              </summary>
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
            </details>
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
                      : workspace
                        ? `${controlNames[c.kind] ?? label(c.kind)} · v${c.version} · ${label(c.state)}`
                        : `${label(c.kind)} / ${c.configuration_key} / v${c.version} / ${c.state}`}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {detail.isError && <ErrorBox error={detail.error} />}{' '}
          {detail.data && (
            <>
              {!workspace && (
                <p className="break-all text-xs">
                  Exact content: {row?.release_hash}
                </p>
              )}
              {workspace &&
                row?.configuration_key.startsWith(
                  INSURER_PREMIUM_POSTING_TEMPLATE + '_',
                ) && (
                  <div className="space-y-2 rounded border p-3 text-sm">
                    <h4 className="font-semibold">Premium posting summary</h4>
                    <p>Premium invoices create a billing memorandum.</p>
                    <p>
                      Approved premium collections debit the collection cash
                      account and credit the insurance contract liability.
                    </p>
                    <p>
                      Product and account versions come from the reviewed
                      company scope and chart.
                    </p>
                  </div>
                )}
              <details open={!workspace ? true : undefined}>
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
  const [params, setParams] = useSearchParams();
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
    view === 'workspace'
      ? showStandard &&
        standard.data?.submitted &&
        !standard.data.standardActive
        ? 'standard'
        : 'guided'
      : view === 'standard'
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
    enabled: (tab === 'guided' || tab === 'operating') && !!companyReview,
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
  if (
    (view === 'standard' || view === 'workspace') &&
    canCheckStandard &&
    standard.isPending
  )
    return <p role="status">Loading standard book setup…</p>;
  const guided = tab === 'guided';
  const workspace = view === 'workspace' && guided;
  const advanced = tab !== 'standard' && !guided;
  const active = guided && !!overview.operating?.activation?.current;
  const live =
    active &&
    overview.operating?.deployment?.action === 'ENABLE' &&
    !Object.values(overview.operating?.readiness ?? {}).some(
      (status) =>
        status.state === 'ACTION_REQUIRED' &&
        (status.action === 'RELEASE' || status.action === 'SOURCE_POSTING'),
    );
  const finalStep = overview.steps[overview.steps.length - 1];
  const nextRequired =
    overview.steps.find((item) => !item.complete) ?? finalStep;
  const requested = params.get('task');
  const selected =
    overview.steps.find((item) =>
      workspace ? setupTaskSlugs[item.id] === requested : item.id === step,
    ) ?? (active ? finalStep : nextRequired);
  const selectedIndex = overview.steps.findIndex((s) => s.id === selected.id);
  const nextStep = overview.steps[selectedIndex + 1];
  const stages = workspace
    ? workspaceStages
    : guided
      ? guidedStages
      : setupStages;
  const stageTitle = (
    stages as readonly {
      title: string;
      steps: readonly string[];
    }[]
  ).find((stage) => stage.steps.includes(selected.id))?.title;
  const goToStep = (id: string) => {
    if (editingStep || mutation.isPending) return;
    if (workspace) {
      setParams((current) => {
        const next = new URLSearchParams(current);
        next.set('task', setupTaskSlugs[id]);
        return next;
      });
    } else {
      setStep(id);
      try {
        window.localStorage.setItem(progressKey, id);
      } catch {
        // Navigation remains available when browser storage is disabled.
      }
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
      {workspace &&
        (active ? (
          <FinanceBookReadiness
            operating={overview.operating}
            scope={scope}
            onOpenPosting={() => setTab('configuration')}
            onOpenRelease={() => goToStep(finalStep.id)}
          />
        ) : (
          <FinanceSetupNextAction
            overview={overview}
            permissions={permissions}
            task={nextRequired}
            disabled={editingStep || mutation.isPending}
            resume={() => goToStep(nextRequired.id)}
          />
        ))}
      {!workspace &&
        !advanced &&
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
            <Button
              variant="outline"
              disabled={editingStep || mutation.isPending}
              onClick={() => setTab('workspace')}
            >
              Back to accounting book setup
            </Button>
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
                onClick={() => setTab('workspace')}
              >
                Set up insurance posting
              </Button>
            )}
          {workspace &&
            showStandard &&
            !active &&
            !overview.steps.some((item) => item.latest) && (
              <Button
                variant="outline"
                disabled={editingStep || mutation.isPending}
                onClick={() => setTab('standard')}
              >
                Manual journals only
              </Button>
            )}
          {workspace &&
            active &&
            (permissions.includes('finance-foundation:prepare') ||
              permissions.includes('finance-foundation:accept-journal')) && (
              <Button
                variant="outline"
                disabled={editingStep || mutation.isPending}
                onClick={() => setTab('operating')}
              >
                Review posting queue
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
        <TabsContent value="operating" className="space-y-5">
          <BookActivationWizard
            key={scope.bookId}
            scope={scope}
            identity={identity}
            overview={overview}
            permissions={permissions}
            busy={mutation.isPending || editingStep}
            run={run}
            onOpenSetup={() => setTab('steps')}
            suggestedStart={
              companyDetails.data?.subject.input.effectiveFrom ?? undefined
            }
          />
          {overview.operating?.activation &&
            permissions.includes('finance-foundation:release') && (
              <HistoricalJournalArchive scope={scope} identity={identity} />
            )}
          {(permissions.includes('finance-foundation:accept-journal') ||
            permissions.includes('finance-foundation:prepare')) && (
            <OperatingPostings
              scope={scope}
              canApprove={permissions.includes(
                'finance-foundation:accept-journal',
              )}
            />
          )}
        </TabsContent>
        {success && (
          <p role="status" className="finance-form-success">
            Changes saved.
          </p>
        )}
        {mutation.isError && <ErrorBox error={mutation.error} />}
        <fieldset disabled={mutation.isPending} className="min-w-0 space-y-5">
          <TabsContent value={guided ? 'guided' : 'steps'}>
            <div className="finance-wizard">
              <SetupWizardRail
                label={guided ? 'Guided setup progress' : 'Setup progress'}
                stages={stages}
                steps={overview.steps}
                selectedId={selected.id}
                disabled={editingStep || mutation.isPending}
                locked={editingStep}
                onSelect={goToStep}
                stageComplete={(tasks, index) =>
                  guided
                    ? index === stages.length - 1
                      ? live
                      : active || tasks.every((item) => item.complete)
                    : tasks.every((item) => item.complete)
                }
              />
              <div className="finance-wizard-main">
                <WizardStepHeader
                  progress={
                    workspace
                      ? stageTitle
                      : `Step ${selectedIndex + 1} of ${overview.steps.length}${stageTitle ? ` · ${stageTitle}` : ''}`
                  }
                  title={selected.title}
                  description={
                    stepGuidance[selected.id] ??
                    'Review the details for this step.'
                  }
                  status={<StepStatusBadge item={selected} />}
                />
                {selectedIndex === overview.steps.length - 1 &&
                  !active &&
                  !workspace && (
                    <Card>
                      <CardHeader>
                        <CardTitle>Setup review summary</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-3">
                        {!guided && (
                          <p className="text-sm">
                            This summary covers inactive setup review.
                            Completing it does not activate the book or
                            accounting policies.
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
                        Update the company records first, then save the book
                        setup below. This keeps the setup in sync with your
                        company details.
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
                        overview.inventory.company.name
                          .trim()
                          .toUpperCase() && (
                        <div className="space-y-2 text-sm">
                          <p>
                            The accounting entity name differs from the company
                            name.
                          </p>
                          {permissions.includes(
                            'finance-foundation:release',
                          ) && (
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
                  <details
                    className="rounded-md border p-4"
                    open={workspace && !selected.complete ? true : undefined}
                  >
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
                      workspace={workspace}
                    />
                  </details>
                )}
                {selected.id === 'G04-09' && workspace && (
                  <BookActivationWizard
                    scope={scope}
                    identity={identity}
                    overview={overview}
                    permissions={permissions}
                    busy={mutation.isPending || editingStep}
                    run={run}
                    onOpenSetup={() => goToStep(nextRequired.id)}
                    suggestedStart={
                      companyDetails.data?.subject.input.effectiveFrom ??
                      undefined
                    }
                    compact="opening"
                  />
                )}
                {selected.id === 'G04-09' && !workspace && (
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
                    workspace={workspace}
                    primaryTzsPreset={eligible}
                    onEditingChange={(editing) => {
                      if (editing) setStep(selected.id);
                      setEditingStep(editing);
                    }}
                  />
                )}
                {selectedIndex === overview.steps.length - 1 &&
                  workspace &&
                  (overview.complete || active) && (
                    <BookActivationWizard
                      key={scope.bookId}
                      scope={scope}
                      identity={identity}
                      overview={overview}
                      permissions={permissions}
                      busy={mutation.isPending || editingStep}
                      run={run}
                      onOpenSetup={() => goToStep(nextRequired.id)}
                      suggestedStart={
                        companyDetails.data?.subject.input.effectiveFrom ??
                        undefined
                      }
                      compact="release"
                    />
                  )}
                {selectedIndex === overview.steps.length - 1 && !workspace && (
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
                <div className="finance-wizard-footer">
                  <Button
                    variant="outline"
                    disabled={
                      editingStep || mutation.isPending || selectedIndex <= 0
                    }
                    onClick={() =>
                      goToStep(overview.steps[selectedIndex - 1].id)
                    }
                  >
                    Back
                  </Button>
                  {nextStep && (
                    <p className="min-w-0 flex-1 text-right text-sm text-[var(--color-text-muted)]">
                      Up next: {nextStep.title}
                    </p>
                  )}
                  <Button
                    variant={selected.complete ? 'default' : 'outline'}
                    disabled={editingStep || mutation.isPending || !nextStep}
                    onClick={() => nextStep && goToStep(nextStep.id)}
                  >
                    Continue
                  </Button>
                </div>
              </div>
            </div>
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
          openView(flow === 'standard' ? 'standard' : 'workspace');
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
    view !== 'workspace' &&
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
