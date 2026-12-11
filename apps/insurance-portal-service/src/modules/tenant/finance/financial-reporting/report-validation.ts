import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import {
  FLOW_CLASSES,
  REPORT_CLASSES,
  REPORT_DIMENSIONS,
  TAX_CLASSES,
  type AccountMapping,
  type CustomDefinition,
  type FinancialAccount,
  type PeriodRequest,
  type ReportMapping,
} from '@insurance-max/contracts';
import { FINANCE_UUID } from '../foundation/finance-configuration/finance-configuration.types';
import type { FinanceChartProposal } from '../foundation/chart-of-accounts/finance-chart.types';
import { DateTime } from 'luxon';

export const Money = Decimal.clone({ precision: 80 });
export function invalid(message: string): never {
  throw new BadRequestException(message);
}
export function textValue(v: unknown, max = 140): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    invalid('Enter text between 1 and ' + max + ' characters.');
  return v.trim();
}
export function id(v: unknown): string {
  if (typeof v !== 'string' || !FINANCE_UUID.test(v))
    invalid('Select a valid record.');
  return v.toLowerCase();
}
export function day(v: unknown): string {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(v) ||
    DateTime.fromISO(v, { zone: 'utc' }).toISODate() !== v
  )
    invalid('Choose a valid accounting date.');
  return v;
}
export function money(v: unknown): string {
  if (typeof v !== 'string' || !/^-?\d{1,28}(?:\.\d{1,12})?$/.test(v))
    invalid('Enter a decimal amount with at most twelve decimal places.');
  return new Money(v).toFixed();
}
export const measureClasses = [
  'INSURANCE_REVENUE',
  'INSURANCE_EXPENSE',
  'REINSURANCE',
  'INVESTMENT',
  'INSURANCE_FINANCE',
  'OTHER_INCOME',
  'OPERATING_EXPENSE',
  'FINANCE',
  'TAX_EXPENSE',
  'DISCONTINUED',
] as const;
export function cashMappingIssues(
  accounts: AccountMapping[],
  cash: ReadonlySet<string>,
) {
  return [...cash]
    .filter(
      (code) => accounts.find((a) => a.account === code)?.section !== 'CASH',
    )
    .map(
      (code) =>
        'Classify registered cash or bank account ' +
        code +
        ' as cash and cash equivalents.',
    );
}
export function mapAccounts(
  input: ReportMapping,
  chart: FinanceChartProposal,
  cash: ReadonlySet<string> = new Set(),
) {
  const basis = textValue(input?.basis),
    effective = day(input?.effective);
  if (!Array.isArray(input.accounts)) invalid('Map the posting accounts.');
  const available = chart.accounts.filter((a) => a.posting),
    lookup = new Map(available.map((a) => [a.code, a]));
  if (
    input.accounts.length !== available.length ||
    new Set(input.accounts.map((a) => a?.account)).size !== available.length
  )
    invalid('Map every posting account exactly once.');
  const accounts: FinancialAccount[] = input.accounts
    .map((a) => {
      const item = lookup.get(a?.account);
      if (
        !item ||
        !Object.hasOwn(REPORT_CLASSES, a.section) ||
        !FLOW_CLASSES.includes(a.flow) ||
        !TAX_CLASSES.includes(a.tax)
      )
        invalid(
          'Choose a valid account, statement line, cash flow and tax classification.',
        );
      const valid =
        item.type === 'ASSET'
          ? ['CASH', 'ASSET', 'CONTRACT_ASSET', 'REINSURANCE_ASSET']
          : item.type === 'LIABILITY'
            ? ['LIABILITY', 'CONTRACT_LIABILITY', 'REINSURANCE_LIABILITY']
            : item.type === 'EQUITY'
              ? ['EQUITY', 'RETAINED', 'RESERVE', 'OCI']
              : [...measureClasses, 'OCI'];
      if (!valid.includes(a.section))
        invalid(
          'Statement classification is incompatible with ' + item.code + '.',
        );
      const category = [
        'OPERATING',
        'INVESTING',
        'FINANCING',
        'INCOME_TAX',
        'DISCONTINUED',
      ];
      if (
        measureClasses.some((k) => k === a.section)
          ? !category.includes(a.category)
          : a.category !== ''
      )
        invalid(
          'Choose the presentation category for income and expense accounts only.',
        );
      return {
        account: item.code,
        ...(a.supporting &&
        ['receivables', 'payables', 'assets'].includes(a.supporting)
          ? { supporting: a.supporting }
          : {}),
        name: item.name,
        type: item.type,
        section: a.section,
        ...(a.intercompany === true ? { intercompany: true } : {}),
        flow: a.flow,
        tax: a.tax,
        category: a.category,
      };
    })
    .sort((a, b) => a.account.localeCompare(b.account));
  const gaps = cashMappingIssues(accounts, cash);
  if (gaps.length) invalid(gaps.join(' '));
  if (!Array.isArray(input.requiredNotes ?? []))
    invalid('Provide a list of required disclosure titles.');
  const requiredNotes = (input.requiredNotes ?? []).map((n) => textValue(n));
  if (new Set(requiredNotes).size !== requiredNotes.length)
    invalid('Give each required note a distinct title.');
  return { basis, effective, accounts, requiredNotes };
}
export function periodInput(
  input: PeriodRequest,
  accounts: FinancialAccount[],
): PeriodRequest {
  const from = day(input?.from),
    to = day(input?.to);
  if (from > to) invalid('The end must follow the start.');
  const codes = new Set(accounts.map((a) => a.account));
  if (!Array.isArray(input.notes)) invalid('Provide the statement notes.');
  const notes = input.notes.map((n) => {
    if (
      !Array.isArray(n?.accounts) ||
      n.accounts.some((c) => !codes.has(c)) ||
      new Set(n.accounts).size !== n.accounts.length
    )
      invalid('Choose distinct note accounts from this book.');
    if (
      (n.measure !== undefined &&
        !['CLOSING', 'MOVEMENT'].includes(n.measure)) ||
      (n.sign !== undefined && ![1, -1].includes(n.sign))
    )
      invalid('Choose a note measurement and sign.');
    return {
      title: textValue(n.title),
      text: textValue(n.text, 16000),
      accounts: [...n.accounts].sort(),
      ...(n.measure ? { measure: n.measure } : {}),
      ...(n.sign ? { sign: n.sign } : {}),
    };
  });
  if (
    new Set(notes.map((n) => n.title)).size !== notes.length ||
    !Array.isArray(input.flows ?? [])
  )
    invalid(
      'Use distinct statement note titles and valid cash classifications.',
    );
  const flows = (input.flows ?? []).map((f) => ({
    journal: id(f.journal),
    operating: money(f.operating),
    investing: money(f.investing),
    financing: money(f.financing),
    exchange: money(f.exchange),
    reason: textValue(f.reason, 1000),
  }));
  if (new Set(flows.map((f) => f.journal)).size !== flows.length)
    invalid('Classify each cash journal once.');
  return {
    from,
    to,
    notes,
    flows,
    ...(input.presentation ? { presentation: input.presentation } : {}),
    ...(input.comparisonId ? { comparisonId: id(input.comparisonId) } : {}),
    ...(input.positionComparisonId
      ? { positionComparisonId: id(input.positionComparisonId) }
      : {}),
    ...(!input.comparisonId || input.comparisonReason
      ? { comparisonReason: textValue(input.comparisonReason, 1000) }
      : {}),
  };
}
export function template(
  input: CustomDefinition,
  accounts: { account: string }[],
): CustomDefinition {
  const name = textValue(input?.name),
    codes = new Set(accounts.map((a) => a.account)),
    seen = new Set<string>();
  if (
    !Array.isArray(input.rows) ||
    !input.rows.length ||
    input.rows.length > 200 ||
    !Array.isArray(input.columns) ||
    !input.columns.length ||
    new Set(input.columns).size !== input.columns.length ||
    input.columns.some((c) => !['amount', 'previous', 'variance'].includes(c))
  )
    invalid('Choose report rows and distinct value columns.');
  if (input.groupBy !== '' && !REPORT_DIMENSIONS.includes(input.groupBy))
    invalid('Choose a report dimension.');
  const filters = { ...input.filters };
  for (const [k, v] of Object.entries(filters))
    if (!REPORT_DIMENSIONS.some((d) => d === k) || !textValue(v))
      invalid('Choose a valid dimension filter.');
  const rows = input.rows.map((r) => {
    if (
      !r ||
      !Array.isArray(r.accounts) ||
      !Array.isArray(r.terms) ||
      !!r.accounts.length === !!r.terms.length ||
      r.accounts.some((a) => !codes.has(a)) ||
      new Set(r.accounts).size !== r.accounts.length ||
      !['NET', 'DEBIT', 'CREDIT', 'CLOSING'].includes(r.measure) ||
      ![1, -1].includes(r.sign)
    )
      invalid(
        'Each row must select accounts or a formula built from earlier rows.',
      );
    const key = textValue(r.key, 64),
      label = textValue(r.label);
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(key) || seen.has(key))
      invalid('Give each row a unique letter-led key.');
    const terms = r.terms.map((t) => {
      if (!seen.has(t?.row))
        invalid('Formulas may reference earlier rows only.');
      return { row: t.row, weight: money(t.weight) };
    });
    seen.add(key);
    return {
      key,
      label,
      accounts: [...r.accounts],
      terms,
      measure: r.measure,
      sign: r.sign,
    };
  });
  return {
    name,
    rows,
    groupBy: input.groupBy,
    filters,
    columns: [...input.columns],
  };
}
export function suggestMapping(
  a: FinanceChartProposal['accounts'][number],
  cash: ReadonlySet<string> = new Set(),
  roles: readonly string[] = [],
  insuranceMeasurement = false,
): AccountMapping {
  const section = (
    {
      ASSET: 'ASSET',
      LIABILITY: 'LIABILITY',
      EQUITY: 'EQUITY',
      INCOME: 'OTHER_INCOME',
      EXPENSE: 'OPERATING_EXPENSE',
    } as const
  )[a.type];
  const anyRole = (roleCodes: readonly string[]) =>
    roleCodes.some((code) => roles.includes(code));
  let classified: AccountMapping['section'] = section;
  let supporting: AccountMapping['supporting'];
  if (a.type === 'ASSET') {
    if (cash.has(a.code)) classified = 'CASH';
    else if (anyRole(['AR'])) supporting = 'receivables';
    else if (anyRole(['FIXED_ASSET_COST', 'ACCUMULATED_DEPRECIATION']))
      supporting = 'assets';
    else if (insuranceMeasurement && anyRole(['INSURANCE_CONTRACT_ASSET']))
      classified = 'CONTRACT_ASSET';
    else if (insuranceMeasurement && anyRole(['REINSURANCE_CONTRACT_ASSET']))
      classified = 'REINSURANCE_ASSET';
  } else if (a.type === 'LIABILITY') {
    if (insuranceMeasurement && anyRole(['LRC', 'LIC']))
      classified = 'CONTRACT_LIABILITY';
    else if (anyRole(['TRADE_AP'])) supporting = 'payables';
    else if (
      insuranceMeasurement &&
      anyRole(['REINSURANCE_CONTRACT_LIABILITY'])
    )
      classified = 'REINSURANCE_LIABILITY';
  } else if (a.type === 'EQUITY') {
    if (anyRole(['RETAINED'])) classified = 'RETAINED';
  } else if (insuranceMeasurement) {
    if (anyRole(['INSURANCE_FINANCE_INCOME', 'INSURANCE_FINANCE_EXPENSE']))
      classified = 'INSURANCE_FINANCE';
    else if (a.type === 'INCOME' && anyRole(['INSURANCE_REVENUE']))
      classified = 'INSURANCE_REVENUE';
    else if (a.type === 'EXPENSE' && anyRole(['SERVICE_COST']))
      classified = 'INSURANCE_EXPENSE';
    else if (a.type === 'EXPENSE' && anyRole(['REINS_COST']))
      classified = 'REINSURANCE';
  }
  return {
    account: a.code,
    section: classified,
    ...(supporting ? { supporting } : {}),
    flow: 'REVIEW',
    tax: 'NONE',
    category: ['INCOME', 'EXPENSE'].includes(a.type) ? 'OPERATING' : '',
  };
}
