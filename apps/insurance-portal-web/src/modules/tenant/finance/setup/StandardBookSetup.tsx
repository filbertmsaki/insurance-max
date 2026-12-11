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
      <section className="finance-form-surface max-w-4xl space-y-4">
        <h2 className="text-lg font-semibold">
          Review the submitted accounting book
        </h2>
        <p>
          Cutover date {submittedDate}. The starter book enables manual journals
          in TZS.
        </p>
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
            <dd>{evidence(submitted.input.approvalDocument, 'COMPLETION')}</dd>
          </div>
        </dl>
        <ul
          className="list-disc space-y-1 pl-5 text-sm"
          aria-label="Company evidence"
        >
          {Object.entries(submitted.input.legalDocuments).map(
            ([purpose, id]) => (
              <li key={purpose}>
                {purposeLabels[purpose] ??
                  purpose.toLowerCase().replaceAll('_', ' ')}{' '}
                · {evidence(id, purpose)}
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
                    settings.accounts.find(({ code }) => code === accountCode)
                      ?.name
                  }{' '}
                  · {signedBalance} TZS
                </li>
              ))}
            </ul>
          </details>
        )}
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
        {settings.canReview ? (
          <Button
            disabled={busy || future || overdue}
            onClick={() => approve.mutate()}
          >
            {approve.isPending ? 'Activating…' : 'Approve and activate book'}
          </Button>
        ) : (
          <p>The appointed release officer has your package for review.</p>
        )}
        {settings.canPrepare && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setUpdating(true);
              setStep(0);
            }}
          >
            Update submission
          </Button>
        )}
      </section>
    );
  }

  if (!settings.canPrepare)
    return (
      <p role="status">
        The Finance preparer will submit the accounting book here for your
        review.
      </p>
    );

  return (
    <div className="space-y-5">
      <ol
        aria-label="Accounting book setup steps"
        className="flex flex-wrap gap-x-6 gap-y-2 text-sm"
      >
        {['Company and dates', 'Opening balances', 'Review and activate'].map(
          (label, index) => (
            <li
              key={label}
              aria-current={step === index ? 'step' : undefined}
              className={
                step === index ? 'font-semibold' : 'text-muted-foreground'
              }
            >
              {index + 1}. {label}
            </li>
          ),
        )}
      </ol>
      {step === 0 && (
        <section
          className="finance-form-surface space-y-3"
          aria-label="Company details"
        >
          <div>
            <h2 className="text-lg font-semibold">
              Set up your accounting book
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              TZS book for manual journals. Automatic insurance posting and
              statutory reporting require a separate setup.
            </p>
          </div>
          <details
            open={
              settings.companyIssues.length || nameDiffers ? true : undefined
            }
          >
            <summary className="cursor-pointer font-medium">
              Company records
            </summary>
            <div className="mt-3 space-y-3">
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
            </div>
          </details>
        </section>
      )}
      <form
        className="finance-form-surface"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          if (step === 0 && canConfirmCompany) setStep(1);
          if (step === 1 && input && canCheck) check.mutate(input);
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          {step === 0 && (
            <>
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
                      onChange={(event) => setBranchChoice(event.target.value)}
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
            </>
          )}
          {step === 1 && (
            <>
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
              <fieldset className="finance-form-section space-y-3">
                <legend className="font-semibold">Supporting evidence</legend>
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
                      label={
                        purposeLabels[purpose] ??
                        purpose.toLowerCase().replaceAll('_', ' ')
                      }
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
              </fieldset>
              <fieldset className="finance-form-section space-y-3">
                <legend className="font-semibold">Opening balances</legend>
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
              </fieldset>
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
            <ul role="alert" className="list-disc space-y-1 pl-5 text-sm">
              {report.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          ) : null}
          {step === 2 && report?.confirmHash && !report.issues.length && (
            <section
              aria-label="Book approval summary"
              className="finance-form-section space-y-2 text-sm"
            >
              <h3 className="font-semibold">Review your setup package</h3>
              {report.from && report.to && (
                <p>
                  Posting will be enabled from {report.from} until {report.to}.
                </p>
              )}
              {settings.authorization && (
                <p>
                  Journal approval limit · TZS {settings.authorization.maximum}.
                  Appointment · {settings.authorization.reference}.
                </p>
              )}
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
          <div className="flex flex-wrap justify-end gap-2">
            {step > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setStep(step - 1)}
              >
                Back
              </Button>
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
            {step === 2 &&
              report?.confirmHash &&
              !report.issues.length &&
              input && (
                <Button
                  type="button"
                  disabled={
                    busy ||
                    !canCheck ||
                    (settings.selfReview && cutoverInFuture)
                  }
                  onClick={() => {
                    const candidate = {
                      draft: input,
                      confirmHash: report.confirmHash!,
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
      </form>
    </div>
  );
}
