import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import {
  foundationReadApi,
  type FoundationDocumentKind,
  type FoundationDocumentSummary,
  type FoundationScope,
} from '../foundation/api';
import { setupApi, type SetupOverview } from './api';
import { csvRows } from './chartCsvParser';

export const acceptanceChecks = {
  CURRENCY: 'Currency and exchange rates',
  LEDGER_REPORTS: 'Trial balance and ledger reports',
  SCOPE_ISOLATION: 'Company and book access',
  PERIOD_FENCES: 'Accounting period controls',
  MAKER_CHECKER: 'Preparation and approval controls',
  SOURCE_IDENTITY: 'Source transaction identity',
  AUDIT_IMMUTABILITY: 'Audit history protection',
  SOURCE_COMPATIBILITY: 'Source system compatibility',
  HISTORICAL_PROTECTION: 'Protection of historical balances',
} as const;

export function LedgerEvidencePicker({
  label,
  overview,
  value,
  onChange,
}: {
  label: string;
  overview: SetupOverview;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="finance-field">
      {label}
      <NativeSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Select a supporting document</option>
        {availableEvidence(overview).map((doc) => (
          <option key={doc.version_id} value={doc.version_id}>
            {doc.title ?? 'Supporting document'} (version {doc.version_number})
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}

export function availableEvidence(overview: SetupOverview) {
  return overview.inventory.documents.filter(
    (doc) => doc.status === 'AVAILABLE' && doc.version_status === 'AVAILABLE',
  );
}

const postingAccounts = z
  .object({
    proposal: z.object({
      accounts: z.array(
        z.object({ code: z.string(), name: z.string(), posting: z.boolean() }),
      ),
    }),
  })
  .transform((chart) =>
    chart.proposal.accounts.filter((account) => account.posting),
  );

function DocumentPicker({
  label,
  rows,
  value,
  onChange,
}: {
  label: string;
  rows: FoundationDocumentSummary[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="finance-field">
      {label}
      <NativeSelect
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">
          {rows.length
            ? 'Select a reviewed version'
            : 'No reviewed versions available'}
        </option>
        {rows.map((row) => (
          <option key={row.id} value={row.id}>
            {row.kind === 'OPENING' ? row.document_key + ' · ' : ''}Version{' '}
            {row.version} · {row.created_at.slice(0, 10)}
          </option>
        ))}
      </NativeSelect>
    </label>
  );
}

type GuidedKind = Extract<
  FoundationDocumentKind,
  'OPENING' | 'B45_ACCEPTANCE' | 'RELEASE'
>;
const signedBalance = /^-?(?:0|[1-9]\d{0,25})(?:\.\d{1,12})?$/;
const rehearsalOpening = z.object({
  mode: z.literal('VALIDATION'),
  contextHash: z.string(),
  date: z.string(),
  balances: z.array(
    z.object({
      accountCode: z.string(),
      signedBalance: z.string().regex(signedBalance),
    }),
  ),
  sourceReference: z.string().min(1),
  sourceEvidenceHash: z.string(),
  explicitZeroReason: z.string().nullable(),
});

function openingTotal(amounts: string[], scale: number) {
  let total = 0n;
  for (const amount of amounts) {
    if (!signedBalance.test(amount))
      return 'Enter a signed amount for every posting account.';
    const negative = amount.startsWith('-');
    const [whole, fractional = ''] = (
      negative ? amount.slice(1) : amount
    ).split('.');
    if (/[1-9]/.test(fractional.slice(scale)))
      return `Use up to ${scale} decimal places for opening balances.`;
    const minor = BigInt(whole + fractional.slice(0, scale).padEnd(scale, '0'));
    total += negative ? -minor : minor;
  }
  return total === 0n ? '' : 'Opening debits and credits must balance.';
}

export function GuidedLedgerDraft({
  kind,
  scope,
  overview,
  ready,
  submit,
  openValidationPeriod,
  suggestedStart,
  onCurrencySettings,
  initialMode = 'VALIDATION',
  lockMode = false,
}: {
  kind: GuidedKind;
  scope: FoundationScope;
  overview: SetupOverview;
  ready: boolean;
  submit?: (input: Record<string, unknown>) => void;
  openValidationPeriod?: (
    input: Record<string, unknown>,
    evidenceHash: string,
  ) => void;
  suggestedStart?: string;
  onCurrencySettings?: () => void;
  /** Opening balances only: start on a rehearsal or a live opening. */
  initialMode?: 'LIVE' | 'VALIDATION';
  lockMode?: boolean;
}) {
  const key = [
    'finance-setup-ledger',
    scope.tenantId,
    scope.legalEntityId,
    scope.bookId,
  ];
  const [contextId, setContext] = useState('');
  const [openingId, setOpening] = useState('');
  const [acceptanceId, setAcceptance] = useState('');
  const [dateChoice, setFrom] = useState<string>();
  const [endChoice, setTo] = useState<string>();
  const from = dateChoice ?? suggestedStart ?? '';
  const [mode, setMode] = useState<'LIVE' | 'VALIDATION'>(initialMode);
  const [balanceSource, setBalanceSource] = useState<'EXISTING' | 'ZERO'>(
    'EXISTING',
  );
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [zeroReason, setZeroReason] = useState('');
  const [reference, setReference] = useState('');
  const [evidenceId, setEvidence] = useState('');
  const [checkIds, setChecks] = useState<Record<string, string>>({});
  const [importMessage, setImportMessage] = useState('');
  const documents = availableEvidence(overview);
  const evidence = documents.find((doc) => doc.version_id === evidenceId);
  const contextList = useQuery({
    queryKey: [...key, 'CURRENCY_CONTEXT'],
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'CURRENCY_CONTEXT', signal),
  });
  const contexts = (contextList.data ?? []).filter(
    (doc) => doc.state === 'REVIEWED',
  );
  const context =
    contexts.find((doc) => doc.id === contextId) ??
    (contexts.length === 1 ? contexts[0] : undefined);
  const contextDetail = useQuery({
    queryKey: [...key, 'detail', context?.id, context?.subject_hash],
    enabled: kind === 'OPENING' && !!context,
    queryFn: ({ signal }) =>
      foundationReadApi.document(scope, context!, signal),
  });
  const chart = overview.inventory.configurations.find(
    (row) =>
      row.id === contextDetail.data?.payload.chartReleaseId &&
      row.release_hash === contextDetail.data?.payload.chartReleaseHash,
  );
  const accounts = useQuery({
    queryKey: [...key, 'chart', chart?.id, chart?.release_hash],
    enabled: !!chart,
    queryFn: async ({ signal }) =>
      postingAccounts.parse(
        (await setupApi.configuration(scope, chart!, signal)).payload,
      ),
  });
  const copyingRehearsal = kind === 'OPENING' && mode === 'LIVE';
  const openingList = useQuery({
    queryKey: [...key, 'OPENING'],
    enabled: (kind !== 'OPENING' || copyingRehearsal) && !!context,
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'OPENING', signal),
  });
  const openings = (openingList.data ?? []).filter(
    (doc) =>
      doc.state === 'REVIEWED' &&
      doc.parent_id === context?.id &&
      doc.mode === (kind === 'RELEASE' ? 'LIVE' : 'VALIDATION') &&
      (!copyingRehearsal || doc.document_key === from),
  );
  const opening =
    openings.find((doc) => doc.id === openingId) ??
    (openings.length === 1 ? openings[0] : undefined);
  const openingDetail = useQuery({
    queryKey: [...key, 'detail', opening?.id, opening?.subject_hash],
    enabled: (kind === 'RELEASE' || copyingRehearsal) && !!opening,
    queryFn: ({ signal }) =>
      foundationReadApi.document(scope, opening!, signal),
  });
  const acceptanceList = useQuery({
    queryKey: [...key, 'B45_ACCEPTANCE'],
    enabled: kind === 'RELEASE' && !!context,
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'B45_ACCEPTANCE', signal),
  });
  const acceptances = (acceptanceList.data ?? []).filter(
    (doc) => doc.state === 'REVIEWED' && doc.parent_id === context?.id,
  );
  const acceptance =
    acceptances.find((doc) => doc.id === acceptanceId) ??
    (acceptances.length === 1 ? acceptances[0] : undefined);
  const acceptanceDetail = useQuery({
    queryKey: [...key, 'detail', acceptance?.id, acceptance?.subject_hash],
    enabled: !!acceptance,
    queryFn: ({ signal }) =>
      foundationReadApi.document(scope, acceptance!, signal),
  });
  const reviewedThrough = acceptanceDetail.data?.payload.to;
  const to =
    endChoice ?? (typeof reviewedThrough === 'string' ? reviewedThrough : '');
  const chartKey = chart?.id ?? '';
  const rehearsal = rehearsalOpening.safeParse(openingDetail.data?.payload);
  const rehearsalEvidence = documents.find(
    (doc) =>
      rehearsal.success &&
      doc.sha256_hash === rehearsal.data.sourceEvidenceHash,
  );
  const canCopy = !!(
    copyingRehearsal &&
    rehearsalEvidence &&
    rehearsal.success &&
    rehearsal.data.contextHash === context?.subject_hash &&
    rehearsal.data.date === from &&
    accounts.data?.length === rehearsal.data.balances.length &&
    accounts.data.every((account) =>
      rehearsal.data.balances.some(
        (balance) => balance.accountCode === account.code,
      ),
    )
  );
  function copyRehearsal() {
    if (!canCopy || !rehearsal.success || !rehearsalEvidence) return;
    const { balances, explicitZeroReason, sourceReference } = rehearsal.data;
    const zero = balances.every(
      ({ signedBalance }) => !/[1-9]/.test(signedBalance),
    );
    setBalanceSource(zero ? 'ZERO' : 'EXISTING');
    setAmounts((current) => ({
      ...current,
      ...Object.fromEntries(
        balances.map(({ accountCode, signedBalance }) => [
          chartKey + '/' + accountCode,
          signedBalance,
        ]),
      ),
    }));
    setEvidence(rehearsalEvidence.version_id);
    setReference(sourceReference);
    setZeroReason(explicitZeroReason ?? '');
    setImportMessage(
      'Copied the reviewed rehearsal balances and evidence for your review.',
    );
  }
  const balanceRows = (accounts.data ?? []).map((account) => ({
    accountCode: account.code,
    signedBalance:
      balanceSource === 'ZERO'
        ? '0'
        : (amounts[chartKey + '/' + account.code]?.trim() ?? ''),
  }));
  const settings = contextDetail.data?.payload;
  const scales = settings?.currencyScales as
    | Record<string, unknown>
    | undefined;
  const scale =
    typeof settings?.functionalCurrency === 'string'
      ? scales?.[settings.functionalCurrency]
      : undefined;
  const amountIssue =
    typeof scale === 'number' &&
    Number.isInteger(scale) &&
    scale >= 0 &&
    scale <= 12 &&
    balanceRows.length
      ? openingTotal(
          balanceRows.map((row) => row.signedBalance),
          scale,
        )
      : undefined;
  const balanceIssue =
    amountIssue === '' &&
    balanceSource === 'EXISTING' &&
    balanceRows.every((row) => !/[1-9]/.test(row.signedBalance))
      ? 'Choose the zero-balance confirmation and enter the reason.'
      : amountIssue;
  async function importBalances(file: File) {
    setImportMessage('');
    try {
      if (file.size > 1024 * 1024) throw new Error();
      const expected = new Set(
        (accounts.data ?? []).map((account) => account.code),
      );
      const [header, ...rows] = csvRows(
        await file.text(),
        expected.size,
        'posting accounts',
      );
      if (
        header?.map((part) => part.trim()).join(',') !==
          'account_code,signed_balance' ||
        !rows.length
      )
        throw new Error();
      const entries: [string, string][] = [];
      for (const row of rows) {
        const [code, value, ...extra] = row.map((part) => part.trim());
        if (!expected.delete(code))
          throw new Error(
            `Account ${code || '(blank)'} is unknown or appears more than once.`,
          );
        if (!signedBalance.test(value ?? '') || extra.length)
          throw new Error(`Enter a valid signed balance for account ${code}.`);
        entries.push([chartKey + '/' + code, value]);
      }
      setAmounts((current) => ({
        ...Object.fromEntries(
          Object.entries(current).filter(
            ([key]) => !key.startsWith(chartKey + '/'),
          ),
        ),
        ...Object.fromEntries(entries),
      }));
      setImportMessage(
        `Loaded ${entries.length} balances. Review the amounts and enter 0 for any remaining zero balances.`,
      );
    } catch (error) {
      setImportMessage(
        error instanceof Error && error.message
          ? error.message
          : 'Could not import the file. Use account_code,signed_balance and list each posting account at most once.',
      );
    }
  }
  const checks = Object.keys(acceptanceChecks).flatMap((code) => {
    const doc = documents.find((item) => item.version_id === checkIds[code]);
    return doc
      ? [
          {
            code,
            evidenceHash: doc.sha256_hash,
            reference:
              doc.title?.trim() ||
              'Supporting document version ' + doc.version_id,
          },
        ]
      : [];
  });
  const start = kind === 'RELEASE' ? (opening?.document_key ?? '') : from;
  const prepare = () => {
    if (!context || !submit) return;
    const contextPin = {
      contextId: context.id,
      contextHash: context.subject_hash,
    };
    if (kind === 'OPENING' && evidence) {
      submit({
        ...contextPin,
        mode,
        date: from,
        balances: balanceRows,
        sourceReference: reference.trim(),
        sourceEvidenceHash: evidence.sha256_hash,
        explicitZeroReason: balanceSource === 'ZERO' ? zeroReason.trim() : null,
      });
    }
    if (!opening) return;
    const openingPin = {
      openingId: opening.id,
      openingHash: opening.subject_hash,
    };
    if (kind === 'B45_ACCEPTANCE') {
      submit({
        ...contextPin,
        ...openingPin,
        from,
        to,
        checks,
        scopeReference: reference.trim(),
        compatibilityEvidenceHash: checks.find(
          (check) => check.code === 'SOURCE_COMPATIBILITY',
        )?.evidenceHash,
        historicalProtectionHash: checks.find(
          (check) => check.code === 'HISTORICAL_PROTECTION',
        )?.evidenceHash,
      });
    }
    if (
      kind === 'RELEASE' &&
      acceptance &&
      openingDetail.data &&
      acceptanceDetail.data
    ) {
      submit({
        ...contextPin,
        ...openingPin,
        acceptanceId: acceptance.id,
        acceptanceHash: acceptance.subject_hash,
        activeFrom: start,
        activeTo: to,
        authorityReference: reference.trim(),
        sourceReconciliationHash: openingDetail.data.payload.sourceEvidenceHash,
        historicalProtectionHash:
          acceptanceDetail.data.payload.historicalProtectionHash,
      });
    }
  };
  const invalid =
    !context ||
    !start ||
    !reference.trim() ||
    (kind !== 'OPENING' && (!opening || to <= start)) ||
    (kind === 'OPENING' &&
      (!evidence ||
        !balanceRows.length ||
        balanceRows.some((row) => !signedBalance.test(row.signedBalance)) ||
        !!balanceIssue ||
        (balanceSource === 'ZERO' && !zeroReason.trim()))) ||
    (kind === 'B45_ACCEPTANCE' &&
      checks.length !== Object.keys(acceptanceChecks).length) ||
    (kind === 'RELEASE' && (!acceptanceDetail.data || !openingDetail.data));

  return (
    <div className="grid gap-3">
      {!contexts.length && contextList.isSuccess && onCurrencySettings && (
        <div className="flex flex-wrap items-center gap-2">
          <p>
            Review the accounting and currency settings to load the posting
            accounts.
          </p>
          <Button type="button" variant="outline" onClick={onCurrencySettings}>
            Open accounting settings
          </Button>
        </div>
      )}
      <DocumentPicker
        label="Reviewed accounting and currency settings"
        rows={contexts}
        value={context?.id ?? ''}
        onChange={(id) => {
          setContext(id);
          setOpening('');
          setAcceptance('');
        }}
      />
      {kind !== 'OPENING' && (
        <DocumentPicker
          label={
            kind === 'RELEASE'
              ? 'Reviewed live opening balances'
              : 'Reviewed rehearsal opening balances'
          }
          rows={openings}
          value={opening?.id ?? ''}
          onChange={setOpening}
        />
      )}
      {kind === 'RELEASE' && (
        <DocumentPicker
          label="Reviewed acceptance evidence"
          rows={acceptances}
          value={acceptance?.id ?? ''}
          onChange={setAcceptance}
        />
      )}
      {kind === 'RELEASE' ? (
        <p>Posting starts on {start || 'the live opening date'}.</p>
      ) : (
        <label className="finance-field">
          {kind === 'OPENING' ? 'Opening date' : 'Acceptance period starts on'}
          <Input
            type="date"
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
      )}
      {kind !== 'OPENING' && (
        <label className="finance-field">
          Ends before
          <Input
            type="date"
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      )}
      <label className="finance-field">
        {kind === 'RELEASE'
          ? 'Release authority reference'
          : kind === 'OPENING'
            ? 'Opening balance source reference'
            : 'Acceptance scope reference'}
        <Input
          value={reference}
          maxLength={2000}
          onChange={(event) => setReference(event.target.value)}
        />
      </label>
      {kind === 'OPENING' && (
        <>
          <label className="finance-field">
            Balance purpose
            <NativeSelect
              value={mode}
              disabled={lockMode}
              onChange={(event) =>
                setMode(event.target.value === 'LIVE' ? 'LIVE' : 'VALIDATION')
              }
            >
              <option value="VALIDATION">Rehearsal</option>
              <option value="LIVE">Live opening</option>
            </NativeSelect>
          </label>
          {copyingRehearsal && openings.length > 0 && (
            <div className="space-y-2">
              <DocumentPicker
                label="Reviewed rehearsal opening for this date"
                rows={openings}
                value={opening?.id ?? ''}
                onChange={setOpening}
              />
              <Button
                type="button"
                variant="outline"
                disabled={!canCopy}
                onClick={copyRehearsal}
              >
                Copy reviewed balances and evidence
              </Button>
              {rehearsal.success && !rehearsalEvidence && (
                <p role="status">
                  The supporting reconciliation document is unavailable.
                </p>
              )}
            </div>
          )}
          <label className="finance-field">
            Opening balances
            <NativeSelect
              value={balanceSource}
              onChange={(event) =>
                setBalanceSource(
                  event.target.value === 'ZERO' ? 'ZERO' : 'EXISTING',
                )
              }
            >
              <option value="EXISTING">
                Enter balances from the approved trial balance
              </option>
              <option value="ZERO">
                Confirm all opening balances are zero
              </option>
            </NativeSelect>
          </label>
          {balanceSource === 'ZERO' ? (
            <label className="finance-field">
              Why are opening balances zero?
              <Textarea
                value={zeroReason}
                maxLength={2000}
                onChange={(event) => setZeroReason(event.target.value)}
              />
            </label>
          ) : (
            <>
              {accounts.data?.length ? (
                <div className="space-y-2">
                  <a
                    className="underline"
                    download="opening-balances.csv"
                    href={
                      'data:text/csv;charset=utf-8,' +
                      encodeURIComponent(
                        [
                          'account_code,signed_balance',
                          ...accounts.data.map(({ code }) => code + ','),
                        ].join('\r\n'),
                      )
                    }
                  >
                    Download a CSV with the posting accounts
                  </a>
                  <label className="finance-field">
                    Import opening balances (CSV)
                    <Input
                      type="file"
                      accept=".csv,text/csv"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void importBalances(file);
                        event.target.value = '';
                      }}
                    />
                    <span>
                      Use the columns account_code and signed_balance.
                    </span>
                  </label>
                </div>
              ) : null}
              <fieldset className="max-h-80 overflow-auto rounded border p-3">
                <legend>
                  Enter debits as positive and credits as negative. Enter 0 for
                  a zero balance.
                </legend>
                {(accounts.data ?? []).map((account) => {
                  const entryKey = chartKey + '/' + account.code;
                  return (
                    <label className="finance-field" key={account.code}>
                      {account.code} · {account.name}
                      <Input
                        inputMode="decimal"
                        value={amounts[entryKey] ?? ''}
                        onChange={(event) =>
                          setAmounts({
                            ...amounts,
                            [entryKey]: event.target.value,
                          })
                        }
                      />
                    </label>
                  );
                })}
              </fieldset>
            </>
          )}
          {importMessage && <p role="status">{importMessage}</p>}
          {balanceIssue && balanceRows.every((row) => row.signedBalance) && (
            <p role="status" className="finance-form-error">
              {balanceIssue}
            </p>
          )}
          {!!contextDetail.data && !chart && (
            <p>
              The chart linked to these settings is unavailable in this book.
            </p>
          )}
          <LedgerEvidencePicker
            label="Reconciled opening balance evidence"
            overview={overview}
            value={evidenceId}
            onChange={setEvidence}
          />
        </>
      )}
      {kind === 'B45_ACCEPTANCE' &&
        Object.entries(acceptanceChecks).map(([code, label]) => (
          <LedgerEvidencePicker
            key={code}
            label={label}
            overview={overview}
            value={checkIds[code] ?? ''}
            onChange={(id) => setChecks({ ...checkIds, [code]: id })}
          />
        ))}
      {kind === 'B45_ACCEPTANCE' && openValidationPeriod && (
        <Button
          type="button"
          variant="outline"
          disabled={
            !ready ||
            !from ||
            to <= from ||
            !checks.find((check) => check.code === 'PERIOD_FENCES')
          }
          onClick={() => {
            const periodProof = checks.find(
              (check) => check.code === 'PERIOD_FENCES',
            );
            if (periodProof)
              openValidationPeriod(
                { code: 'REHEARSAL-' + from, mode: 'VALIDATION', from, to },
                periodProof.evidenceHash,
              );
          }}
        >
          Open rehearsal period
        </Button>
      )}
      {[
        contextList,
        contextDetail,
        openingList,
        openingDetail,
        acceptanceList,
        acceptanceDetail,
        accounts,
      ].some((query) => query.isError) && (
        <p role="alert">Could not load the reviewed records for this book.</p>
      )}
      {submit && (
        <Button type="button" disabled={!ready || invalid} onClick={prepare}>
          {kind === 'RELEASE'
            ? 'Prepare live release'
            : kind === 'OPENING'
              ? 'Save opening balances for review'
              : 'Save acceptance for review'}
        </Button>
      )}
    </div>
  );
}
