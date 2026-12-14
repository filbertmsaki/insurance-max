import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { getApiErrorMessage } from '@/lib/api-error';
import type { FoundationScope } from '../foundation/api';
import { CompanyLegalRecords } from './CompanyLegalRecords';
import { EvidenceUpload } from './EvidenceUpload';
import { downloadSetupEvidence } from './downloadSetupEvidence';
import {
  setupApi,
  type SetupOverview,
  type StandardBookInput,
  type StandardSetup,
} from './api';
import { csvRows } from './chartCsvParser';
import {
  WizardFormSection,
  WizardRail,
  WizardRailStage,
  WizardStepHeader,
} from './SetupWizard';

const monthFormat = new Intl.DateTimeFormat('en', {
  month: 'long',
  timeZone: 'UTC',
});
const months = Array.from({ length: 12 }, (_, month) =>
  monthFormat.format(Date.UTC(2026, month, 1)),
);
const purposeLabels: Record<string, string> = {
  REGISTRATION: 'Company registration',
  BPRA_REGISTRATION: 'Zanzibar registration',
  TIN: 'Taxpayer identification (TIN)',
  ASSOCIATION: 'Industry association membership',
  ZTN: 'Zanzibar taxpayer number',
  MAINLAND_VAT: 'Mainland VAT registration',
  ZANZIBAR_VAT: 'Zanzibar VAT registration',
  LICENCE: 'Insurance licence',
  TIRA_MAINTENANCE: 'Insurance licence maintenance',
  LICENCE_APPLICABILITY: 'Licence applicability',
  TIRA_ACCREDITATION: 'Insurance accreditation',
  HOME_LICENCE: 'Home jurisdiction licence',
  HOME_GOOD_STANDING: 'Home jurisdiction good standing',
  TAX_APPLICABILITY: 'Tax applicability',
};
const purposeLabel = (purpose: string) =>
  purposeLabels[purpose] ?? purpose.toLowerCase().replaceAll('_', ' ');
const stepTitles = [
  'Company and dates',
  'Opening balances',
  'Review and activate',
] as const;
const bookLabel = 'Manual TZS accounting book';
const amountPattern = '-?(?:0|[1-9][0-9]{0,25})(?:\\.[0-9]{1,2})?';
const signedAmount = new RegExp('^' + amountPattern + '$');

type Document = SetupOverview['inventory']['documents'][number];

function EvidenceChoice({
  label,
  documents,
  value,
  onChange,
  required = true,
}: {
  label: string;
  documents: Document[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <label className="finance-field">
      {label}
      <NativeSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required={required}
      >
        <option value="">Select a document</option>
        {documents.map((document) => (
          <option key={document.version_id} value={document.version_id}>
            {document.title ?? 'Supporting document'} · v
            {document.version_number}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}

export function StandardBookSetup({
  scope,
  overview,
  settings,
  identity,
  permissions,
  editing,
  onEditingChange,
  refresh,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  settings: StandardSetup;
  identity: string[];
  permissions: string[];
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  refresh: () => Promise<unknown>;
}) {
  const initial = settings.submitted?.input;
  const [step, setStep] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [cutoverDate, setCutoverDate] = useState(
    initial?.cutoverDate ?? settings.today ?? '',
  );
  const [yearEndChoice, setYearEndChoice] = useState(initial?.yearEndMonth);
  const [branchChoice, setBranchChoice] = useState(initial?.branchId ?? '');
  const [legalDocuments, setLegalDocuments] = useState<Record<string, string>>(
    initial?.legalDocuments ?? {},
  );
  const [approvalDocument, setApprovalDocument] = useState(
    initial?.approvalDocument ?? '',
  );
  const [openingDocument, setOpeningDocument] = useState(
    initial?.openingDocument ?? '',
  );
  const [openingMode, setOpeningMode] = useState<
    StandardBookInput['opening']['mode'] | ''
  >(initial?.opening.mode ?? '');
  const [zeroReason, setZeroReason] = useState(
    initial?.opening.mode === 'ZERO' ? initial.opening.reason : '',
  );
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    initial?.opening.mode === 'BALANCES'
      ? Object.fromEntries(
          initial.opening.balances.map(({ accountCode, signedBalance }) => [
            accountCode,
            signedBalance,
          ]),
        )
      : {},
  );
  const [csvMessage, setCsvMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const documents = overview.inventory.documents.filter(
    (document) =>
      document.status === 'AVAILABLE' &&
      document.version_status === 'AVAILABLE',
  );
  const hasDocument = (id: string) =>
    documents.some((document) => document.version_id === id);
  const companyReview = overview.steps.find(
    (item) => item.id === 'G04-01' && item.complete,
  )?.latest;
  const companyEvidence = useQuery({
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'company-evidence',
      companyReview?.id,
      companyReview?.subjectHash,
    ],
    enabled:
      settings.available &&
      !initial &&
      companyReview?.state === 'REVIEWED_INACTIVE',
    queryFn: ({ signal }) => setupApi.detail(scope, companyReview!, signal),
  });
  function legalDocument(purpose: string) {
    if (purpose in legalDocuments) return legalDocuments[purpose];
    return (
      companyEvidence.data?.subject.input.evidence.find(
        (item) => item.purpose === purpose && hasDocument(item.id),
      )?.id ?? ''
    );
  }
  const defaultBranch =
    settings.branches.length === 1 ? settings.branches[0] : undefined;
  const branchId =
    defaultBranch?.id ??
    settings.branches.find(({ id }) => id === branchChoice)?.id ??
    '';
  const yearEndMonth = settings.defaultYearEndMonth ?? yearEndChoice;
  const balances = settings.accounts.map(({ code }) => ({
    accountCode: code,
    signedBalance: amounts[code]?.trim() ?? '',
  }));
  const opening =
    openingMode === 'ZERO'
      ? { mode: 'ZERO' as const, reason: zeroReason.trim() }
      : { mode: 'BALANCES' as const, balances };
  const input: StandardBookInput | null =
    branchId && yearEndMonth && openingMode
      ? {
          ...(cutoverDate && { cutoverDate }),
          yearEndMonth,
          branchId,
          legalDocuments: Object.fromEntries(
            settings.legalPurposes.map((purpose) => [
              purpose,
              legalDocument(purpose),
            ]),
          ),
          approvalDocument,
          openingDocument,
          opening,
        }
      : null;
  const inputKey = JSON.stringify(input);
  const check = useMutation({
    mutationFn: async (draft: StandardBookInput) => ({
      inputKey: JSON.stringify(draft),
      report: await setupApi.checkStandard(scope, draft),
    }),
    onSuccess: ({ report }) => {
      if (report.confirmHash && !report.issues.length) setStep(2);
    },
  });
  const activate = useMutation({
    mutationFn: ({
      draft,
      confirmHash,
    }: {
      draft: StandardBookInput;
      confirmHash: string;
    }) => setupApi.activateStandard(scope, draft, confirmHash),
    onSuccess: () => refresh().then(() => undefined),
  });
  const alignLegalName = useMutation({
    mutationFn: () =>
      setupApi.alignLegalName(scope, overview.inventory.company.name),
    onSuccess: async () => {
      check.reset();
      await refresh();
    },
  });
  const submit = useMutation({
    mutationFn: ({
      draft,
      confirmHash,
    }: {
      draft: StandardBookInput;
      confirmHash: string;
    }) => setupApi.submitStandardPackage(scope, draft, confirmHash),
    onSuccess: async () => {
      await refresh();
      setUpdating(false);
    },
  });
  const approve = useMutation({
    mutationFn: () =>
      setupApi.approveStandardPackage(scope, settings.submitted!),
    onSuccess: () => refresh().then(() => undefined),
  });
  const download = useMutation({
    mutationFn: ({ id, purpose }: { id: string; purpose: string }) => {
      const document = documents.find((item) => item.version_id === id);
      if (!document)
        throw new Error('The submitted document version is unavailable.');
      return downloadSetupEvidence(scope, {
        id,
        purpose,
        documentId: document.id,
        hash: document.sha256_hash,
      });
    },
  });
  const report =
    check.data && check.data.inputKey === inputKey
      ? check.data.report
      : undefined;
  const active = settings.standardActive ?? activate.data ?? approve.data;
  const busy =
    check.isPending ||
    activate.isPending ||
    submit.isPending ||
    approve.isPending ||
    alignLegalName.isPending ||
    editing ||
    importing;
  const reportingEntity = overview.inventory.reportingEntity;
  const nameDiffers =
    !!reportingEntity &&
    reportingEntity.legal_name.trim().toUpperCase() !==
      overview.inventory.company.name.trim().toUpperCase();
  const completedDocuments =
    settings.legalPurposes.every((purpose) =>
      hasDocument(legalDocument(purpose)),
    ) &&
    hasDocument(approvalDocument) &&
    hasDocument(openingDocument);
  const canConfirmCompany =
    !!branchId &&
    !!yearEndMonth &&
    !!cutoverDate &&
    (!settings.today || cutoverDate >= settings.today) &&
    !nameDiffers &&
    !settings.companyIssues.length;
  const canCheck =
    !!input &&
    canConfirmCompany &&
    completedDocuments &&
    !!settings.authorization &&
    (openingMode === 'ZERO'
      ? !!zeroReason.trim()
      : balances.every(({ signedBalance }) =>
          signedAmount.test(signedBalance),
        ));
  const cutoverInFuture = !!settings.today && cutoverDate > settings.today;
  const stepDescriptions = [
    'Confirm the company records, then choose when the book starts. This TZS book is for manual journals; automatic insurance posting and statutory reporting need a separate setup.',
    'Attach the supporting documents, then record the balances the book opens with.',
    settings.selfReview
      ? 'Check the package, then activate the accounting book.'
      : 'Check the package, then submit it to the release officer for review.',
  ];
  // Each step opens on the first section that still needs attention.
  const sectionFor = (target: number) =>
    target === 0
      ? settings.companyIssues.length || nameDiffers
        ? 0
        : 1
      : completedDocuments
        ? 1
        : 0;
  const [section, setSection] = useState(() => sectionFor(0));
  const goStep = (target: number) => {
    setStep(target);
    setSection(sectionFor(target));
  };

  const downloadTemplate = () => {
    const csv = [
      'account_code,signed_balance',
      ...settings.accounts.map(({ code }) => `${code},`),
    ].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'opening-balances.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const importBalances = async (file: File) => {
    setCsvMessage('');
    setImporting(true);
    try {
      if (file.size > 128 * 1024)
        throw new Error('The opening balance file is too large.');
      const known = new Set(settings.accounts.map(({ code }) => code));
      const [header, ...rows] = csvRows(
        await file.text(),
        known.size,
        'accounts',
      );
      if (
        header?.map((column) => column.trim()).join(',') !==
        'account_code,signed_balance'
      )
        throw new Error('Use the opening balance template headings.');
      const entries = rows.map((row) => {
        const [code, amount] = row.map((cell) => cell.trim());
        if (row.length !== 2 || !known.delete(code))
          throw new Error(
            `Account ${code || '(blank)'} is unknown or appears more than once.`,
          );
        if (!signedAmount.test(amount))
          throw new Error(`Enter a signed TZS amount for account ${code}.`);
        return [code, amount];
      });
      setAmounts(Object.fromEntries(entries));
      setCsvMessage(
        known.size
          ? 'Balances loaded. Enter a value for each account that was omitted.'
          : 'Balances loaded. Review the amounts before continuing.',
      );
    } catch (error) {
      setCsvMessage(
        error instanceof Error
          ? error.message
          : 'Could not read the opening balance file.',
      );
    } finally {
      setImporting(false);
    }
  };

  if (active)
    return (
      <section
        className="finance-form-surface space-y-2"
        aria-label="Standard book status"
      >
        <h2 className="text-lg font-semibold">
          {overview.inventory.book.book_code} is active
        </h2>
        <p>
          Manual TZS journal posting is enabled from {active.startsOn} until{' '}
          {active.endsBefore}.
        </p>
        <Button asChild>
          <Link
            to={
              '/apps/finance/general-ledger?book=' +
              encodeURIComponent(scope.bookId)
            }
          >
            Open ledger vouchers
          </Link>
        </Button>
      </section>
    );

  const submitted = settings.submitted;
  const reviewReady = !!report?.confirmHash && !report.issues.length;
  const canOpen = [true, canConfirmCompany, reviewReady && canCheck];
  const companyAttention = !!settings.companyIssues.length || nameDiffers;
  const rail = (mode: 'prepare' | 'submitted') => (
    <WizardRail
      label="Accounting book setup progress"
      listLabel="Accounting book setup steps"
      heading={
        mode === 'submitted'
          ? 'Package submitted for review'
          : `Step ${step + 1} of ${stepTitles.length}`
      }
      progress={{
        value: mode === 'submitted' ? stepTitles.length - 1 : step,
        max: stepTitles.length,
      }}
      progressLabel="Accounting book setup progress"
      note={
        editing && 'Save or cancel your company record changes to continue.'
      }
    >
      {stepTitles.map((title, index) => {
        const current = mode === 'submitted' ? index === 2 : index === step;
        const done = mode === 'submitted' ? index < 2 : index < step;
        const summary =
          mode === 'submitted'
            ? index < 2
              ? 'Submitted'
              : settings.canReview
                ? 'Awaiting your approval'
                : 'Awaiting review'
            : done
              ? index === 0
                ? `Starts ${cutoverDate}`
                : openingMode === 'ZERO'
                  ? 'Zero opening balances'
                  : 'Trial balance entered'
              : index === 0 && companyAttention
                ? 'Company records need attention'
                : !current
                  ? 'Not started'
                  : index === 0
                    ? canConfirmCompany
                      ? 'Ready to continue'
                      : 'In progress'
                    : index === 1
                      ? canCheck
                        ? 'Ready to review'
                        : 'In progress'
                      : settings.selfReview
                        ? 'Ready to activate'
                        : 'Ready to submit';
        return (
          <WizardRailStage
            key={title}
            number={index + 1}
            title={title}
            summary={summary}
            state={
              done
                ? 'done'
                : current
                  ? 'current'
                  : index === 0 && companyAttention
                    ? 'attention'
                    : 'todo'
            }
            current={current}
            disabled={mode === 'submitted' || busy || !canOpen[index]}
            onSelect={() => {
              if (!current) goStep(index);
            }}
          />
        );
      })}
    </WizardRail>
  );

  if (submitted && (!updating || !settings.canPrepare)) {
    const opening = submitted.input.opening;
    const submittedDate = submitted.input.cutoverDate;
    const future =
      !!submittedDate && !!settings.today && submittedDate > settings.today;
    const overdue =
      !!submittedDate && !!settings.today && submittedDate < settings.today;
    const evidence = (id: string, purpose: string) => {
      const document = documents.find((item) => item.version_id === id);
      return document ? (
        <Button
          type="button"
          variant="link"
          className="h-auto p-0 text-left"
          disabled={busy || download.isPending}
          onClick={() => download.mutate({ id, purpose })}
        >
          {document.title ?? 'Download supporting document'}
        </Button>
      ) : (
        'Document unavailable'
      );
    };
    return (
      <div className="finance-wizard">
        {rail('submitted')}
        <div className="finance-wizard-main">
          <WizardStepHeader
            eyebrow={`Step 3 of 3 · ${bookLabel}`}
            title="Review the submitted accounting book"
            description={`Cutover date ${submittedDate}. The starter book enables manual journals in TZS.`}
            status={
              <span
                className="finance-wizard-status"
                data-tone={overdue ? 'attention' : 'waiting'}
              >
                {overdue ? 'Cutover date passed' : 'Awaiting review'}
              </span>
            }
          />
          <section
            className="finance-form-surface space-y-4"
            aria-label="Submitted accounting book"
          >
            <dl className="grid gap-3 sm:grid-cols-2">
              <div>
                <dt className="font-medium">Financial year-end</dt>
                <dd>{months[submitted.input.yearEndMonth - 1]}</dd>
              </div>
              <div>
                <dt className="font-medium">Default branch</dt>
                <dd>
                  {settings.branches.find(
                    ({ id }) => id === submitted.input.branchId,
                  )?.name ?? 'Branch unavailable'}
                </dd>
              </div>
              <div>
                <dt className="font-medium">Opening evidence</dt>
                <dd>
                  {evidence(submitted.input.openingDocument, 'RECONCILIATION')}
                </dd>
              </div>
              <div>
                <dt className="font-medium">Approval evidence</dt>
                <dd>
                  {evidence(submitted.input.approvalDocument, 'COMPLETION')}
                </dd>
              </div>
            </dl>
            <ul
              className="list-disc space-y-1 pl-5 text-sm"
              aria-label="Company evidence"
            >
              {Object.entries(submitted.input.legalDocuments).map(
                ([purpose, id]) => (
                  <li key={purpose}>
                    {purposeLabel(purpose)} · {evidence(id, purpose)}
                  </li>
                ),
              )}
            </ul>
            {opening.mode === 'ZERO' ? (
              <p>Zero opening balances. {opening.reason}</p>
            ) : (
              <details>
                <summary>Review opening balances</summary>
                <ul className="mt-2 space-y-1 text-sm">
                  {opening.balances.map(({ accountCode, signedBalance }) => (
                    <li key={accountCode}>
                      {accountCode}{' '}
                      {
                        settings.accounts.find(
                          ({ code }) => code === accountCode,
                        )?.name
                      }{' '}
                      · {signedBalance} TZS
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>
          {future && (
            <p className="text-sm">
              The release officer can activate on the approved cutover date.
            </p>
          )}
          {overdue && (
            <p role="alert">
              The cutover date has passed. Submit a package with a new date and
              matching evidence.
            </p>
          )}
          {download.isError && (
            <p role="alert" className="finance-form-error">
              {getApiErrorMessage(download.error)}
            </p>
          )}
          {approve.isError && (
            <p role="alert" className="finance-form-error">
              {getApiErrorMessage(approve.error)}
            </p>
          )}
          <div className="finance-wizard-footer">
            {settings.canPrepare ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setUpdating(true);
                  goStep(0);
                }}
              >
                Update submission
              </Button>
            ) : (
              <span />
            )}
            {settings.canReview ? (
              <Button
                disabled={busy || future || overdue}
                onClick={() => approve.mutate()}
              >
                {approve.isPending
                  ? 'Activating…'
                  : 'Approve and activate book'}
              </Button>
            ) : (
              <p className="text-sm">
                The appointed release officer has your package for review.
              </p>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!settings.canPrepare)
    return (
      <p role="status">
        The Finance preparer will submit the accounting book here for your
        review.
      </p>
    );

  const requiredDocuments = settings.legalPurposes.length + 2;
  const selectedDocuments =
    settings.legalPurposes.filter((purpose) =>
      hasDocument(legalDocument(purpose)),
    ).length +
    Number(hasDocument(approvalDocument)) +
    Number(hasDocument(openingDocument));
  const enteredBalances = balances.filter(({ signedBalance }) =>
    signedAmount.test(signedBalance),
  ).length;

  return (
    <div className="finance-wizard">
      {rail('prepare')}
      <div className="finance-wizard-main">
        <WizardStepHeader
          eyebrow={`Step ${step + 1} of ${stepTitles.length} · ${bookLabel}`}
          title={stepTitles[step]}
          description={stepDescriptions[step]}
        />
        {step === 0 && (
          <WizardFormSection
            index={1}
            title="Company records"
            summary={
              settings.companyIssues.length
                ? `${settings.companyIssues.length} ${settings.companyIssues.length === 1 ? 'item' : 'items'} to fix`
                : nameDiffers
                  ? 'The accounting entity name differs from the company name'
                  : 'Company records are ready'
            }
            done={!companyAttention}
            open={section === 0}
            collapsible
            onOpen={() => setSection(0)}
          >
            <CompanyLegalRecords
              company={overview.inventory.company}
              source={overview.inventory.tanzaniaSource}
              jurisdiction={overview.inventory.book.jurisdiction_code}
              canEdit={permissions.includes('update_company_data')}
              locked={
                check.isPending ||
                activate.isPending ||
                alignLegalName.isPending
              }
              onEditingChange={onEditingChange}
              refresh={async () => {
                check.reset();
                await refresh();
              }}
            />
            {nameDiffers &&
              permissions.includes('finance-foundation:release') && (
                <Button
                  type="button"
                  variant="outline"
                  className="self-start"
                  disabled={busy}
                  onClick={() => alignLegalName.mutate()}
                >
                  Use the registered company name
                </Button>
              )}
            {alignLegalName.isError && (
              <p role="alert" className="finance-form-error">
                {getApiErrorMessage(alignLegalName.error)}
              </p>
            )}
            {settings.companyIssues.length > 0 && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {settings.companyIssues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            )}
            <div className="flex justify-end">
              <Button
                type="button"
                disabled={editing}
                onClick={() => setSection(1)}
              >
                Next: Dates and branch
              </Button>
            </div>
          </WizardFormSection>
        )}
        <form
          className="finance-wizard-main"
          onSubmit={(event) => {
            event.preventDefault();
            if (busy) return;
            if (step === 0 && canConfirmCompany) goStep(1);
            if (step === 1 && input && canCheck) check.mutate(input);
          }}
        >
          <fieldset disabled={busy} className="min-w-0 space-y-3">
            {step === 0 && (
              <WizardFormSection
                index={2}
                title="Dates and branch"
                summary={
                  cutoverDate
                    ? `Starts ${cutoverDate}${yearEndMonth ? ` · year ends in ${months[yearEndMonth - 1]}` : ''}`
                    : 'Choose when the book starts'
                }
                done={!!cutoverDate && !!yearEndMonth && !!branchId}
                open={section === 1}
                collapsible
                onOpen={() => setSection(1)}
              >
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="finance-field">
                    Cutover date
                    <Input
                      type="date"
                      value={cutoverDate}
                      min={settings.today}
                      onChange={(event) => setCutoverDate(event.target.value)}
                      required
                    />
                  </label>
                  {settings.defaultYearEndMonth ? (
                    <div>
                      <p className="text-sm font-medium">Financial year-end</p>
                      <p>{months[settings.defaultYearEndMonth - 1]}</p>
                      <p className="text-sm text-muted-foreground">
                        From the company’s regulatory settings.
                      </p>
                    </div>
                  ) : (
                    <label className="finance-field">
                      Financial year ends in
                      <NativeSelect
                        value={yearEndChoice ?? ''}
                        required
                        onChange={(event) =>
                          setYearEndChoice(
                            event.target.value
                              ? Number(event.target.value)
                              : undefined,
                          )
                        }
                      >
                        <option value="">Select a month</option>
                        {months.map((month, index) => (
                          <option key={month} value={index + 1}>
                            {month}
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  )}
                  {defaultBranch ? (
                    <div>
                      <p className="text-sm font-medium">Branch</p>
                      <p>
                        {defaultBranch.name} ({defaultBranch.code})
                      </p>
                    </div>
                  ) : settings.branches.length ? (
                    <label className="finance-field">
                      Branch
                      <NativeSelect
                        value={branchId}
                        required
                        onChange={(event) =>
                          setBranchChoice(event.target.value)
                        }
                      >
                        <option value="">Select a branch</option>
                        {settings.branches.map(({ id, name, code }) => (
                          <option key={id} value={id}>
                            {name} ({code})
                          </option>
                        ))}
                      </NativeSelect>
                    </label>
                  ) : null}
                </div>
                {!settings.branches.length && (
                  <p className="text-sm">
                    Add an active branch in{' '}
                    <Link className="underline" to="/apps/branches">
                      Branches
                    </Link>
                    , then refresh this form.
                  </p>
                )}
                {!!settings.today &&
                  !!cutoverDate &&
                  cutoverDate < settings.today && (
                    <p role="alert" className="finance-form-error">
                      The cutover date cannot be earlier than today.
                    </p>
                  )}
              </WizardFormSection>
            )}
            {step === 1 && (
              <>
                <WizardFormSection
                  index={1}
                  title="Supporting evidence"
                  summary={`${selectedDocuments} of ${requiredDocuments} documents selected`}
                  done={completedDocuments}
                  open={section === 0}
                  collapsible
                  onOpen={() => setSection(0)}
                >
                  <details>
                    <summary className="cursor-pointer font-medium">
                      Upload supporting documents
                    </summary>
                    <div className="mt-2">
                      <EvidenceUpload
                        scope={scope}
                        identity={identity}
                        canUpload={
                          permissions.includes('documents:upload') ||
                          permissions.includes('documents:register')
                        }
                      />
                    </div>
                  </details>
                  {settings.legalPurposes.length > 1 && (
                    <EvidenceChoice
                      label="Use one file covering all listed company records"
                      documents={documents}
                      value={
                        settings.legalPurposes.every(
                          (purpose) =>
                            legalDocument(purpose) ===
                            legalDocument(settings.legalPurposes[0]),
                        )
                          ? legalDocument(settings.legalPurposes[0])
                          : ''
                      }
                      onChange={(version) =>
                        setLegalDocuments(
                          Object.fromEntries(
                            settings.legalPurposes.map((purpose) => [
                              purpose,
                              version,
                            ]),
                          ),
                        )
                      }
                      required={false}
                    />
                  )}
                  <div className="grid gap-3 sm:grid-cols-2">
                    {settings.legalPurposes.map((purpose) => (
                      <EvidenceChoice
                        key={purpose}
                        label={purposeLabel(purpose)}
                        documents={documents}
                        value={legalDocument(purpose)}
                        onChange={(version) =>
                          setLegalDocuments((current) => ({
                            ...current,
                            [purpose]: version,
                          }))
                        }
                      />
                    ))}
                    <EvidenceChoice
                      label="Approved manual bookkeeping package"
                      documents={documents}
                      value={approvalDocument}
                      onChange={setApprovalDocument}
                    />
                    <EvidenceChoice
                      label="Opening balance evidence"
                      documents={documents}
                      value={openingDocument}
                      onChange={setOpeningDocument}
                    />
                  </div>
                  {openingDocument && openingDocument !== approvalDocument && (
                    <Button
                      type="button"
                      variant="outline"
                      className="self-start"
                      onClick={() => setApprovalDocument(openingDocument)}
                    >
                      Use the opening document for setup approval too
                    </Button>
                  )}
                  <p className="text-sm text-muted-foreground">
                    Attach the company approval of the manual bookkeeping scope
                    and safeguards. Opening evidence must show the reconciled
                    balances or justify zero balances, identify the source and
                    record how historical data will be retained.
                  </p>
                  <div className="flex justify-end">
                    <Button type="button" onClick={() => setSection(1)}>
                      Next: Opening balances
                    </Button>
                  </div>
                </WizardFormSection>
                <WizardFormSection
                  index={2}
                  title="Opening balances"
                  summary={
                    openingMode === 'ZERO'
                      ? 'All balances are zero'
                      : openingMode === 'BALANCES'
                        ? `${enteredBalances} of ${settings.accounts.length} accounts entered`
                        : 'Choose how the book opens'
                  }
                  done={
                    openingMode === 'ZERO'
                      ? !!zeroReason.trim()
                      : openingMode === 'BALANCES' &&
                        enteredBalances === settings.accounts.length
                  }
                  open={section === 1}
                  collapsible
                  onOpen={() => setSection(1)}
                >
                  <div className="flex flex-wrap gap-4">
                    <label>
                      <input
                        className="finance-choice-control"
                        type="radio"
                        name="standard-opening"
                        checked={openingMode === 'ZERO'}
                        onChange={() => setOpeningMode('ZERO')}
                        required
                      />{' '}
                      All balances are zero
                    </label>
                    <label>
                      <input
                        className="finance-choice-control"
                        type="radio"
                        name="standard-opening"
                        checked={openingMode === 'BALANCES'}
                        onChange={() => setOpeningMode('BALANCES')}
                        required
                      />{' '}
                      I have a reconciled trial balance
                    </label>
                  </div>
                  {openingMode === 'ZERO' && (
                    <label className="finance-field">
                      Why are all opening balances zero?
                      <Input
                        required
                        maxLength={2000}
                        value={zeroReason}
                        onChange={(event) => setZeroReason(event.target.value)}
                      />
                    </label>
                  )}
                  {openingMode === 'BALANCES' && (
                    <div className="space-y-3">
                      <p className="text-sm text-muted-foreground">
                        Use positive amounts for debits and negative amounts for
                        credits.
                      </p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={downloadTemplate}
                        >
                          Download CSV template
                        </Button>
                        <label className="finance-field">
                          Import opening balances
                          <Input
                            type="file"
                            accept=".csv,text/csv"
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) void importBalances(file);
                              event.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                      {csvMessage && (
                        <p role="status" className="text-sm">
                          {csvMessage}
                        </p>
                      )}
                      <details>
                        <summary>Enter or edit opening amounts</summary>
                        <div className="mt-3 grid gap-2 sm:grid-cols-3">
                          {settings.accounts.map(({ code, name }) => (
                            <label className="finance-field" key={code}>
                              {code} · {name}
                              <Input
                                inputMode="decimal"
                                pattern={amountPattern}
                                value={amounts[code] ?? ''}
                                onChange={(event) =>
                                  setAmounts((current) => ({
                                    ...current,
                                    [code]: event.target.value,
                                  }))
                                }
                              />
                            </label>
                          ))}
                        </div>
                      </details>
                    </div>
                  )}
                </WizardFormSection>
              </>
            )}
            {check.isError && JSON.stringify(check.variables) === inputKey && (
              <p role="alert" className="finance-form-error">
                {getApiErrorMessage(check.error)}
              </p>
            )}
            {activate.isError &&
              JSON.stringify(activate.variables?.draft) === inputKey && (
                <p role="alert" className="finance-form-error">
                  {getApiErrorMessage(activate.error)}
                </p>
              )}
            {report?.issues.length ? (
              <ul
                role="alert"
                className="finance-form-surface list-disc space-y-1 pl-8 text-sm"
              >
                {report.issues.map((issue) => (
                  <li key={issue}>{issue}</li>
                ))}
              </ul>
            ) : null}
            {step === 2 && reviewReady && report && (
              <section
                aria-label="Book approval summary"
                className="finance-form-surface space-y-3 text-sm"
              >
                <h3 className="text-base font-semibold">
                  Review your setup package
                </h3>
                <dl className="grid gap-3 sm:grid-cols-2">
                  {report.from && report.to && (
                    <div>
                      <dt className="font-medium">Posting period</dt>
                      <dd>
                        From {report.from} until {report.to}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="font-medium">Financial year-end</dt>
                    <dd>{yearEndMonth ? months[yearEndMonth - 1] : '—'}</dd>
                  </div>
                  <div>
                    <dt className="font-medium">Opening balances</dt>
                    <dd>
                      {openingMode === 'ZERO'
                        ? 'All balances are zero'
                        : `${enteredBalances} accounts from a reconciled trial balance`}
                    </dd>
                  </div>
                  {settings.authorization && (
                    <div>
                      <dt className="font-medium">Journal approval limit</dt>
                      <dd>
                        TZS {settings.authorization.maximum} · Appointment{' '}
                        {settings.authorization.reference}
                      </dd>
                    </div>
                  )}
                </dl>
                {report.products?.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      Company products covered ({report.products.length})
                    </summary>
                    <ul className="mt-2 list-disc pl-5">
                      {report.products.map(({ code, name }) => (
                        <li key={code}>
                          {code} · {name}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {report.policies?.length ? (
                  <details>
                    <summary className="cursor-pointer">
                      Standard policy treatments
                    </summary>
                    <dl className="mt-2 space-y-2">
                      {report.policies.map(({ title, treatment }) => (
                        <div key={title}>
                          <dt className="font-medium">{title}</dt>
                          <dd>{treatment}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : null}
              </section>
            )}
            {step === 2 && settings.selfReview && cutoverInFuture && (
              <p className="text-sm">
                Activate the book on its approved cutover date.
              </p>
            )}
            {submit.isError && (
              <p role="alert" className="finance-form-error">
                {getApiErrorMessage(submit.error)}
              </p>
            )}
          </fieldset>
          <div className="finance-wizard-footer">
            <Button
              type="button"
              variant="outline"
              disabled={busy || step === 0}
              onClick={() => goStep(step - 1)}
            >
              Back
            </Button>
            {step < stepTitles.length - 1 && (
              <p className="min-w-0 flex-1 text-right text-sm text-[var(--color-text-muted)]">
                Up next: {stepTitles[step + 1]}
              </p>
            )}
            {step === 0 && (
              <Button type="submit" disabled={busy || !canConfirmCompany}>
                Continue to opening balances
              </Button>
            )}
            {step === 1 && (
              <Button type="submit" disabled={busy || !canCheck}>
                {check.isPending ? 'Checking…' : 'Review setup package'}
              </Button>
            )}
            {step === 2 && reviewReady && input && (
              <Button
                type="button"
                disabled={
                  busy || !canCheck || (settings.selfReview && cutoverInFuture)
                }
                onClick={() => {
                  const candidate = {
                    draft: input,
                    confirmHash: report!.confirmHash!,
                  };
                  if (settings.selfReview) activate.mutate(candidate);
                  else submit.mutate(candidate);
                }}
              >
                {settings.selfReview
                  ? activate.isPending
                    ? 'Activating…'
                    : 'Activate accounting book'
                  : submit.isPending
                    ? 'Submitting…'
                    : 'Submit for review'}
              </Button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
