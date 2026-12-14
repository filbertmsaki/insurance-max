import { Checkbox } from '@/components/ui/checkbox';
import { useRef, useState } from 'react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import type { SetupOverview } from './api';
import { chartDraftIssue } from './chartDraftValidation';
import { ChartCsvImport } from './ChartCsvImport';
import { ChartHierarchyPreview } from './ChartHierarchyPreview';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

type AccountType = 'ASSET' | 'LIABILITY' | 'EQUITY' | 'INCOME' | 'EXPENSE';
type Account = {
  code: string;
  name: string;
  type: AccountType | '';
  normalBalance: 'DR' | 'CR' | '';
  posting: boolean;
  control: boolean;
  parentCode: string | null;
};
type Role = {
  code: string;
  accountCode: string | null;
  accountType: AccountType | '';
  dimensionsText: string;
  dependenciesText: string;
};
const types: AccountType[] = [
  'ASSET',
  'LIABILITY',
  'EQUITY',
  'INCOME',
  'EXPENSE',
];
const generalInsurerAccounts = [
  ['111001', 'Bank operating account', 'ASSET', 'CASH'],
  ['111002', 'Cash on hand', 'ASSET', 'TILL'],
  ['111003', 'Mobile money wallet', 'ASSET', 'WALLET'],
  ['111004', 'Cash in transit', 'ASSET', 'TRANSIT'],
  ['112001', 'Receivables control', 'ASSET', 'AR'],
  ['113001', 'Claims recoveries receivable', 'ASSET', 'CLAIMS_RECOVERY'],
  ['113003', 'Reinsurance receivables', 'ASSET', 'CEDED_RECEIVABLE'],
  ['114001', 'Prepaid expenses', 'ASSET', 'PREPAID'],
  ['121001', 'Property and equipment at cost', 'ASSET', 'FIXED_ASSET_COST'],
  [
    '121002',
    'Accumulated depreciation',
    'ASSET',
    'ACCUMULATED_DEPRECIATION',
    'CR',
  ],
  ['211001', 'Trade payables', 'LIABILITY', 'TRADE_AP'],
  ['212001', 'Accrued expenses', 'LIABILITY', 'ACCRUED'],
  ['212002', 'Commissions payable', 'LIABILITY', 'COMMISSION_PAYABLE'],
  ['213001', 'Taxes payable', 'LIABILITY', 'TAX_PAYABLE'],
  ['213002', 'Withholding tax payable', 'LIABILITY', 'WITHHOLDING_PAYABLE'],
  ['213003', 'Insurance levy payable', 'LIABILITY', 'LEVY_PAYABLE'],
  ['221001', 'Liability for remaining coverage', 'LIABILITY', 'LRC'],
  ['221002', 'Liability for incurred claims', 'LIABILITY', 'LIC'],
  ['222001', 'Reinsurance payables', 'LIABILITY', 'CEDED_PAYABLE'],
  ['311001', 'Share capital', 'EQUITY', 'SHARE_CAPITAL'],
  ['312001', 'Retained earnings', 'EQUITY', 'RETAINED'],
  ['411001', 'Insurance revenue', 'INCOME', 'INSURANCE_REVENUE'],
  ['421001', 'Insurance finance income', 'INCOME', 'INSURANCE_FINANCE_INCOME'],
  ['511001', 'Insurance service expenses', 'EXPENSE', 'SERVICE_COST'],
  ['511002', 'Reinsurance service expenses', 'EXPENSE', 'REINS_COST'],
  ['521001', 'Commission expenses', 'EXPENSE', 'COMMISSION_EXPENSE'],
  [
    '521002',
    'Insurance finance expenses',
    'EXPENSE',
    'INSURANCE_FINANCE_EXPENSE',
  ],
  ['531001', 'Depreciation expenses', 'EXPENSE', 'DEPRECIATION_EXPENSE'],
  ['531002', 'Bank charges', 'EXPENSE', 'BANK_FEES'],
] as const;
const reviewedChart = z.object({
  schema: z.literal('FINANCE_CHART_SNAPSHOT_V1'),
  proposal: z.object({
    schema: z.literal('FINANCE_CHART_V1'),
    chartCode: z.string().min(1),
    supportedProfiles: z.array(z.string()),
    accounts: z.array(
      z.object({
        code: z.string(),
        name: z.string(),
        type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE']),
        normalBalance: z.enum(['DR', 'CR']),
        posting: z.boolean(),
        control: z.boolean(),
        parentCode: z.string().nullable(),
      }),
    ),
    roles: z.array(
      z.object({
        code: z.string(),
        accountCode: z.string().nullable(),
        accountType: z.enum([
          'ASSET',
          'LIABILITY',
          'EQUITY',
          'INCOME',
          'EXPENSE',
        ]),
        requiredDimensions: z.array(z.string()),
        dependencyRefs: z.array(z.string()),
      }),
    ),
  }),
});

/** Prepares a scoped chart proposal; it never approves or activates it. */
export function ChartDraftEditor({
  overview,
  submit,
  loadPredecessor,
  guidedDates,
}: {
  overview: SetupOverview;
  submit: (input: unknown, reason: string) => void;
  loadPredecessor?: (
    row: SetupOverview['inventory']['configurations'][number],
  ) => Promise<{ payload: Record<string, unknown> }>;
  guidedDates?: { effectiveFrom: string | null; effectiveTo: string | null };
}) {
  const [key, setKey] = useState('');
  const [chartCode, setChartCode] = useState('');
  const [version, setVersion] = useState('1');
  const [predecessor, setPredecessor] = useState('');
  const [from, setFrom] = useState(guidedDates?.effectiveFrom ?? '');
  const [to, setTo] = useState(guidedDates?.effectiveTo ?? '');
  const [reason, setReason] = useState('');
  const [source, setSource] = useState('');
  const [sourceReason, setSourceReason] = useState('');
  const [sourceChoices, setSourceChoices] = useState<
    Record<
      string,
      { state: 'HELD' | 'PROPOSED'; roleCode: string | null; reason: string }
    >
  >({});
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const predecessorSequence = useRef(0);
  const updateAccount = (index: number, change: Partial<Account>) =>
    setAccounts((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...change } : row)),
    );
  const updateRole = (index: number, change: Partial<Role>) =>
    setRoles((rows) =>
      rows.map((row, i) => (i === index ? { ...row, ...change } : row)),
    );
  const canLoadStarter =
    !!guidedDates &&
    !accounts.length &&
    !roles.length &&
    !predecessor &&
    !overview.inventory.configurations.some(
      (row) => row.kind === 'ACCOUNT_ROLES',
    );
  function loadStarter() {
    setKey('GENERAL_INSURER_CHART');
    setChartCode('TZ_GENERAL_INSURER');
    setAccounts(
      generalInsurerAccounts.map(([code, name, type, role, normalBalance]) => ({
        code,
        name,
        type,
        normalBalance:
          normalBalance ??
          (type === 'ASSET' || type === 'EXPENSE' ? 'DR' : 'CR'),
        posting: true,
        control: role === 'AR' || role === 'TRADE_AP',
        parentCode: null,
      })),
    );
    setRoles(
      generalInsurerAccounts.map(([accountCode, , accountType, code]) => ({
        code,
        accountCode,
        accountType,
        dimensionsText: 'CURRENCY',
        dependenciesText: 'DEC-05, DEC-15',
      })),
    );
    setError('');
  }
  async function loadReviewedChart() {
    const row = overview.inventory.configurations.find(
      (item) =>
        item.id === predecessor &&
        item.kind === 'ACCOUNT_ROLES' &&
        item.state === 'REVIEWED_INACTIVE',
    );
    if (!row || !loadPredecessor) return;
    const sequence = ++predecessorSequence.current;
    setLoading(true);
    setError('');
    try {
      const snapshot = reviewedChart.parse(
        (await loadPredecessor(row)).payload,
      );
      if (sequence !== predecessorSequence.current) return;
      if (
        !snapshot.proposal.supportedProfiles.includes(
          overview.inventory.book.business_profile,
        )
      )
        throw new Error('Profile mismatch');
      setChartCode(snapshot.proposal.chartCode);
      setAccounts(snapshot.proposal.accounts);
      setRoles(
        snapshot.proposal.roles.map(
          ({ requiredDimensions, dependencyRefs, ...role }) => ({
            ...role,
            dimensionsText: requiredDimensions.join(', '),
            dependenciesText: dependencyRefs.join(', '),
          }),
        ),
      );
      setSource('');
      setSourceChoices({});
      setSourceReason('');
    } catch {
      if (sequence === predecessorSequence.current)
        setError(
          'The reviewed chart could not be loaded for this book. Refresh and select a current version.',
        );
    } finally {
      if (sequence === predecessorSequence.current) setLoading(false);
    }
  }
  function prepare() {
    setError('');
    if (
      !key.trim() ||
      !chartCode.trim() ||
      !from ||
      !reason.trim() ||
      ((!source || !overview.inventory.accounts.length) &&
        !sourceReason.trim()) ||
      !Number.isSafeInteger(Number(version)) ||
      Number(version) < 1 ||
      !accounts.length ||
      !roles.length
    ) {
      setError(
        'Supply the chart identity, dates, reason, source treatment, at least one account and one role.',
      );
      return;
    }
    if (to && to <= from) {
      setError('The end date must be after the start date.');
      return;
    }
    if (
      accounts.some(
        (a) => !a.code.trim() || !a.name.trim() || !a.type || !a.normalBalance,
      ) ||
      roles.some(
        (r) => !r.code.trim() || !r.accountType || !r.dependenciesText.trim(),
      )
    ) {
      setError(
        'Every account and role requires an explicit code, type and account balance direction.',
      );
      return;
    }
    const issue = chartDraftIssue(accounts, roles);
    if (issue) {
      setError(issue);
      return;
    }
    if (
      source &&
      overview.inventory.accounts.some(
        (account) =>
          sourceChoices[account.id]?.state === 'PROPOSED' &&
          !sourceChoices[account.id]?.roleCode,
      )
    ) {
      setError('Select an assigned role for every proposed source mapping.');
      return;
    }
    if (
      source &&
      overview.inventory.accounts.some((account) => {
        const choice = sourceChoices[account.id];
        if (choice?.state !== 'PROPOSED') return false;
        const role = roles.find((value) => value.code === choice.roleCode);
        const target = accounts.find(
          (value) => value.code === role?.accountCode,
        );
        return (
          account.is_active !== true ||
          typeof account.is_control_account !== 'boolean' ||
          ['2100', '4200'].includes(account.account_code) ||
          !role?.accountCode ||
          role.accountType !== account.account_type ||
          !target ||
          target.control !== account.is_control_account
        );
      })
    ) {
      setError(
        'Proposed mappings require an active, non-quarantined source and an assigned same-type role with matching control status.',
      );
      return;
    }
    if (
      source &&
      overview.inventory.accounts.some(
        (account) => !sourceChoices[account.id]?.reason.trim(),
      )
    ) {
      setError('Record a reason for every source-account disposition.');
      return;
    }
    const legacy = source
      ? {
          mode: 'SCOPED_INVENTORY',
          sourceMapId: source,
          dispositions: overview.inventory.accounts.map((account) => ({
            sourceAccountId: account.id,
            state: sourceChoices[account.id]?.state ?? 'HELD',
            roleCode:
              sourceChoices[account.id]?.state === 'PROPOSED'
                ? sourceChoices[account.id].roleCode
                : null,
            reason: sourceChoices[account.id].reason.trim(),
          })),
          emptyInventoryReason: overview.inventory.accounts.length
            ? null
            : sourceReason.trim(),
        }
      : { mode: 'UNBOUND', reason: sourceReason.trim() };
    const split = (text: string) =>
      text
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean);
    const dependencies = [
      ...new Set([
        'DEC-01',
        'DEC-06',
        'DEC-12',
        ...roles.flatMap((role) => split(role.dependenciesText)),
      ]),
    ];
    submit(
      {
        kind: 'ACCOUNT_ROLES',
        key: key.trim(),
        version: Number(version),
        supersedesId: predecessor || null,
        effectiveFrom: from,
        effectiveTo: to || null,
        dependencyRefs: dependencies,
        payload: {
          schema: 'FINANCE_CHART_V1',
          chartCode: chartCode.trim(),
          supportedProfiles: [overview.inventory.book.business_profile],
          accounts,
          roles: roles.map(({ dimensionsText, dependenciesText, ...role }) => ({
            ...role,
            requiredDimensions: split(dimensionsText),
            dependencyRefs: split(dependenciesText),
          })),
          legacy,
        },
      },
      reason.trim(),
    );
  }
  return (
    <details className="finance-form-surface">
      <summary className="cursor-pointer font-semibold">
        Prepare chart of accounts
      </summary>
      <div className="mt-4 space-y-4">
        {canLoadStarter && (
          <Button type="button" variant="outline" onClick={loadStarter}>
            Load general insurer starter accounts
          </Button>
        )}
        <p className="text-sm">
          Creates an inactive, versioned proposal. Source mappings require
          independent review; this does not enable posting.
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="finance-field">
            Supersede reviewed chart (optional)
            <NativeSelect
              containerClassName="finance-select"
              value={predecessor}
              onChange={(event) => {
                const id = event.target.value;
                predecessorSequence.current++;
                setLoading(false);
                setPredecessor(id);
                const previous = overview.inventory.configurations.find(
                  (item) => item.id === id,
                );
                if (previous) {
                  setKey(previous.configuration_key);
                  setVersion(String(previous.version + 1));
                }
              }}
            >
              <option value="">No predecessor</option>
              {overview.inventory.configurations
                .filter(
                  (item) =>
                    item.kind === 'ACCOUNT_ROLES' &&
                    item.state === 'REVIEWED_INACTIVE',
                )
                .map((item) => (
                  <option value={item.id} key={item.id}>
                    {item.configuration_key} / v{item.version}
                  </option>
                ))}
            </NativeSelect>
          </label>
          {predecessor && loadPredecessor && (
            <Button
              type="button"
              variant="outline"
              disabled={loading}
              onClick={loadReviewedChart}
            >
              {loading
                ? 'Loading reviewed chart…'
                : 'Load reviewed chart accounts and roles'}
            </Button>
          )}
          <label className="finance-field">
            Configuration key
            <Input value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <label className="finance-field">
            Chart code
            <Input
              value={chartCode}
              onChange={(e) => setChartCode(e.target.value)}
            />
          </label>
          <label className="finance-field">
            Version
            <Input
              type="number"
              min="1"
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            />
          </label>
          <label className="finance-field">
            Effective from
            <Input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="finance-field">
            Effective until (exclusive)
            <Input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        <div
          className="finance-form-item bg-slate-50"
          aria-label="Draft chart summary"
        >
          <p className="font-semibold">Draft chart summary</p>
          <p className="mt-1 text-sm">
            {accounts.length} accounts ·{' '}
            {accounts.filter((account) => account.posting).length} posting ·{' '}
            {accounts.filter((account) => !account.posting).length} headings ·{' '}
            {accounts.filter((account) => account.control).length} control
            accounts
          </p>
          <p className="mt-1 text-sm text-slate-600">
            These figures describe the current proposal; they do not indicate
            that a chart is active.
          </p>
        </div>
        <ChartCsvImport
          existing={accounts}
          onAdd={(rows) => setAccounts((current) => [...current, ...rows])}
        />
        <ChartHierarchyPreview accounts={accounts} />
        <fieldset className="finance-form-section space-y-3">
          <legend>Accounts</legend>
          {accounts.map((a, i) => (
            <div
              key={i}
              className="grid gap-2 rounded border p-3 sm:grid-cols-2"
            >
              <label className="finance-field">
                Account code
                <Input
                  value={a.code}
                  onChange={(e) => updateAccount(i, { code: e.target.value })}
                />
              </label>
              <label className="finance-field">
                Account name
                <Input
                  value={a.name}
                  onChange={(e) => updateAccount(i, { name: e.target.value })}
                />
              </label>
              <label className="finance-field">
                Account type
                <NativeSelect
                  containerClassName="finance-select"
                  value={a.type}
                  onChange={(e) => {
                    const type = e.target.value as AccountType | '';
                    updateAccount(i, {
                      type,
                      normalBalance:
                        a.normalBalance ||
                        (type === 'ASSET' || type === 'EXPENSE'
                          ? 'DR'
                          : type
                            ? 'CR'
                            : ''),
                    });
                  }}
                >
                  <option value="">Choose…</option>
                  {types.map((type) => (
                    <option key={type}>{type}</option>
                  ))}
                </NativeSelect>
              </label>
              <div>
                <label className="finance-field">
                  Normal balance
                  <NativeSelect
                    containerClassName="finance-select"
                    aria-describedby={`balance-help-${i}`}
                    value={a.normalBalance}
                    onChange={(e) =>
                      updateAccount(i, {
                        normalBalance: e.target.value as 'DR' | 'CR',
                      })
                    }
                  >
                    <option value="">Choose…</option>
                    <option>DR</option>
                    <option>CR</option>
                  </NativeSelect>
                </label>
                <p id={`balance-help-${i}`} className="text-xs text-slate-600">
                  A common default is suggested; change it for contra accounts.
                </p>
              </div>
              <label className="finance-field">
                Parent account code
                <Input
                  value={a.parentCode ?? ''}
                  onChange={(e) =>
                    updateAccount(i, { parentCode: e.target.value || null })
                  }
                />
              </label>
              <label>
                <Checkbox
                  className="finance-choice-control"
                  checked={a.posting}
                  onCheckedChange={(checked) =>
                    updateAccount(i, {
                      posting: checked === true,
                      ...(checked === true ? {} : { control: false }),
                    })
                  }
                />{' '}
                Posting account
              </label>
              <label>
                <Checkbox
                  className="finance-choice-control"
                  checked={a.control}
                  disabled={!a.posting}
                  onCheckedChange={(checked) =>
                    updateAccount(i, { control: checked === true })
                  }
                />{' '}
                Control account
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setAccounts((rows) => rows.filter((_, n) => n !== i))
                }
              >
                Remove account {i + 1}
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setAccounts((rows) => [
                ...rows,
                {
                  code: '',
                  name: '',
                  type: '',
                  normalBalance: '',
                  posting: false,
                  control: false,
                  parentCode: null,
                },
              ])
            }
          >
            Add account
          </Button>
        </fieldset>
        <fieldset className="finance-form-section space-y-3">
          <legend>Account roles</legend>
          {roles.map((r, i) => (
            <div
              key={i}
              className="grid gap-2 rounded border p-3 sm:grid-cols-2"
            >
              <label className="finance-field">
                Role code
                <Input
                  value={r.code}
                  onChange={(e) => updateRole(i, { code: e.target.value })}
                />
              </label>
              <label className="finance-field">
                Role type
                <NativeSelect
                  containerClassName="finance-select"
                  value={r.accountType}
                  onChange={(e) =>
                    updateRole(i, {
                      accountType: e.target.value as AccountType,
                      accountCode: null,
                    })
                  }
                >
                  <option value="">Choose…</option>
                  {types.map((type) => (
                    <option key={type}>{type}</option>
                  ))}
                </NativeSelect>
              </label>
              <label className="finance-field">
                Assigned posting account
                <NativeSelect
                  containerClassName="finance-select"
                  value={r.accountCode ?? ''}
                  onChange={(e) =>
                    updateRole(i, { accountCode: e.target.value || null })
                  }
                >
                  <option value="">Unassigned</option>
                  {accounts
                    .filter(
                      (a) => a.posting && a.type === r.accountType && a.code,
                    )
                    .map((a, n) => (
                      <option key={n} value={a.code}>
                        {a.code} — {a.name}
                      </option>
                    ))}
                </NativeSelect>
              </label>
              <label className="finance-field">
                Required dimensions (comma separated)
                <Input
                  value={r.dimensionsText}
                  onChange={(e) =>
                    updateRole(i, { dimensionsText: e.target.value })
                  }
                />
              </label>
              <label className="finance-field">
                Decision references (comma separated)
                <Input
                  value={r.dependenciesText}
                  onChange={(e) =>
                    updateRole(i, { dependenciesText: e.target.value })
                  }
                />
              </label>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  setRoles((rows) => rows.filter((_, n) => n !== i))
                }
              >
                Remove role {i + 1}
              </Button>
            </div>
          ))}
          <Button
            type="button"
            variant="outline"
            onClick={() =>
              setRoles((rows) => [
                ...rows,
                {
                  code: '',
                  accountCode: null,
                  accountType: '',
                  dimensionsText: '',
                  dependenciesText: '',
                },
              ])
            }
          >
            Add role
          </Button>
        </fieldset>
        <label className="finance-field">
          Source association
          <NativeSelect
            containerClassName="finance-select"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setSourceChoices({});
            }}
          >
            <option value="">Unbound — source not supplied</option>
            {overview.inventory.sourceMaps.map((map) => (
              <option key={map.id} value={map.id}>
                {map.source_system} / {map.legal_role} / v{map.mapping_version}
              </option>
            ))}
          </NativeSelect>
        </label>
        {source &&
          overview.inventory.accounts.map((account) => {
            const choice = sourceChoices[account.id] ?? {
              state: 'HELD' as const,
              roleCode: null,
              reason: '',
            };
            return (
              <div
                className="grid gap-2 rounded border p-3 sm:grid-cols-2"
                key={account.id}
              >
                <p className="sm:col-span-2">
                  {account.account_code} — {account.account_name} (
                  {account.account_type})
                </p>
                <label className="finance-field">
                  Disposition for {account.account_code}
                  <NativeSelect
                    containerClassName="finance-select"
                    value={choice.state}
                    onChange={(e) =>
                      setSourceChoices((current) => ({
                        ...current,
                        [account.id]: {
                          state: e.target.value as 'HELD' | 'PROPOSED',
                          roleCode: null,
                          reason: choice.reason,
                        },
                      }))
                    }
                  >
                    <option value="HELD">Held</option>
                    <option value="PROPOSED">Proposed mapping</option>
                  </NativeSelect>
                </label>
                {choice.state === 'PROPOSED' && (
                  <label className="finance-field">
                    Target role for {account.account_code}
                    <NativeSelect
                      containerClassName="finance-select"
                      value={choice.roleCode ?? ''}
                      onChange={(e) =>
                        setSourceChoices((current) => ({
                          ...current,
                          [account.id]: {
                            state: 'PROPOSED',
                            roleCode: e.target.value || null,
                            reason: choice.reason,
                          },
                        }))
                      }
                    >
                      <option value="">Select a role</option>
                      {roles
                        .filter(
                          (r) =>
                            r.accountCode &&
                            r.accountType === account.account_type,
                        )
                        .map((r, index) => (
                          <option key={index} value={r.code}>
                            {r.code} — {r.accountCode}
                          </option>
                        ))}
                    </NativeSelect>
                  </label>
                )}
                <label className="finance-field sm:col-span-2">
                  Reason for {account.account_code}
                  <Textarea
                    value={choice.reason}
                    onChange={(e) =>
                      setSourceChoices((current) => ({
                        ...current,
                        [account.id]: { ...choice, reason: e.target.value },
                      }))
                    }
                  />
                </label>
              </div>
            );
          })}
        {(!source || !overview.inventory.accounts.length) && (
          <label className="finance-field">
            {source
              ? 'Reason source inventory is empty'
              : 'Reason source is unbound'}
            <Textarea
              value={sourceReason}
              onChange={(e) => setSourceReason(e.target.value)}
            />
          </label>
        )}
        <label className="finance-field">
          Preparation reason
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {error && (
          <p role="alert" className="finance-form-error">
            {error}
          </p>
        )}
        <Button type="button" onClick={prepare}>
          Create inactive chart draft
        </Button>
      </div>
    </details>
  );
}
