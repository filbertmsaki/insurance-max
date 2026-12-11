import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { getApiErrorMessage } from '@/lib/api-error';
import type { FoundationScope } from '../foundation/api';
import { CompanyLegalRecords } from './CompanyLegalRecords';
import { EvidenceUpload } from './EvidenceUpload';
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
  const [yearEndChoice, setYearEndChoice] = useState<number>();
  const [branchChoice, setBranchChoice] = useState('');
  const [legalDocuments, setLegalDocuments] = useState<Record<string, string>>(
    {},
  );
  const [approvalDocument, setApprovalDocument] = useState('');
  const [openingDocument, setOpeningDocument] = useState('');
  const [openingMode, setOpeningMode] = useState<
    StandardBookInput['opening']['mode'] | ''
  >('');
  const [zeroReason, setZeroReason] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [csvMessage, setCsvMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const documents = overview.inventory.documents.filter(
    (document) =>
      document.status === 'AVAILABLE' &&
      document.version_status === 'AVAILABLE',
  );
  const hasDocument = (id: string) =>
    documents.some((document) => document.version_id === id);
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
          yearEndMonth,
          branchId,
          legalDocuments: Object.fromEntries(
            settings.legalPurposes.map((purpose) => [
              purpose,
              legalDocuments[purpose] ?? '',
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
  const report =
    check.data && check.data.inputKey === inputKey
      ? check.data.report
      : undefined;
  const active = settings.standardActive ?? activate.data;
  const busy =
    check.isPending ||
    activate.isPending ||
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
      hasDocument(legalDocuments[purpose] ?? ''),
    ) &&
    hasDocument(approvalDocument) &&
    hasDocument(openingDocument);
  const canCheck = !!input && completedDocuments && !!settings.authorization;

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

  return (
    <div className="space-y-5">
      <section
        className="finance-form-surface space-y-3"
        aria-label="Company details"
      >
        <div>
          <h2 className="text-lg font-semibold">Set up your accounting book</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            TZS book for manual journals. Automatic insurance posting and
            statutory reporting require a separate setup.
          </p>
        </div>
        <details
          open={settings.companyIssues.length || nameDiffers ? true : undefined}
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
      <form
        className="finance-form-surface"
        onSubmit={(event) => {
          event.preventDefault();
          if (input && canCheck && !busy) check.mutate(input);
        }}
      >
        <fieldset disabled={busy} className="min-w-0 space-y-5">
          <div className="grid gap-3 sm:grid-cols-2">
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
                      legalDocuments[purpose] ===
                      legalDocuments[settings.legalPurposes[0]],
                  )
                    ? (legalDocuments[settings.legalPurposes[0]] ?? '')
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
                  value={legalDocuments[purpose] ?? ''}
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
            <p className="text-sm text-muted-foreground">
              Attach the company approval of the manual bookkeeping scope and
              safeguards. Opening evidence must show the reconciled balances or
              justify zero balances, identify the source and record how
              historical data will be retained.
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
                <div className="grid gap-2 sm:grid-cols-3">
                  {settings.accounts.map(({ code, name }) => (
                    <label className="finance-field" key={code}>
                      {code} · {name}
                      <Input
                        required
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
              </div>
            )}
          </fieldset>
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
          {report?.confirmHash && !report.issues.length && (
            <section
              aria-label="Book approval summary"
              className="finance-form-section space-y-2 text-sm"
            >
              <h3 className="font-semibold">Ready to activate</h3>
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
            <Button
              type="submit"
              disabled={busy || !canCheck}
              variant={report?.confirmHash ? 'outline' : 'default'}
            >
              {check.isPending ? 'Checking…' : 'Check and review'}
            </Button>
            {report?.confirmHash && !report.issues.length && input && (
              <Button
                type="button"
                disabled={busy || !canCheck}
                onClick={() =>
                  activate.mutate({
                    draft: input,
                    confirmHash: report.confirmHash!,
                  })
                }
              >
                {activate.isPending
                  ? 'Activating…'
                  : 'Activate book for manual posting'}
              </Button>
            )}
          </div>
        </fieldset>
      </form>
    </div>
  );
}
