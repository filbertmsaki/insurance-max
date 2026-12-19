import { BadRequestException } from '@nestjs/common';
import { FINANCE_DOCUMENT_TYPES } from '@insurance-max/contracts';
import { setupObject, setupText, setupUuid } from './finance-setup.types';
import { isFinanceDate } from '../finance-configuration/finance-configuration.types';

export const standardBookReason =
  'Company approval of the standard TZS manual bookkeeping package';
export const standardCostCentre = { code: 'FINANCE', name: 'Finance' };

const accounts = [
  ['1100', 'Bank', 'ASSET', 'CASH'],
  ['1200', 'Trade receivables', 'ASSET', 'TRADE_AR'],
  ['1300', 'Other assets', 'ASSET', 'OTHER_ASSET'],
  ['2100', 'Trade payables', 'LIABILITY', 'TRADE_AP'],
  ['2200', 'Other liabilities', 'LIABILITY', 'OTHER_LIABILITY'],
  ['3100', 'Share capital', 'EQUITY', 'SHARE_CAPITAL'],
  ['3200', 'Retained earnings', 'EQUITY', 'RETAINED_EARNINGS'],
  ['4100', 'Other income', 'INCOME', 'OTHER_INCOME'],
  ['5100', 'Operating expenses', 'EXPENSE', 'OPERATING_EXPENSE'],
] as const;

export const standardBookAccounts = accounts.map(
  ([code, name, type, role]) => ({ code, name, type, role }),
);
export const standardBookRoles = standardBookAccounts.map(({ role }) => role);

export function standardBookChart(
  sourceMapId: string,
  legacyAccounts: { id: string }[],
) {
  return {
    schema: 'FINANCE_CHART_V1',
    chartCode: 'TZ_STANDARD_MANUAL',
    supportedProfiles: ['GENERAL_INSURER'],
    accounts: accounts.map(([code, name, type]) => ({
      code,
      name,
      type,
      normalBalance: type === 'ASSET' || type === 'EXPENSE' ? 'DR' : 'CR',
      posting: true,
      control: false,
      parentCode: null,
    })),
    roles: accounts.map(([accountCode, , accountType, code]) => ({
      accountCode,
      accountType,
      code,
      requiredDimensions: ['CURRENCY'],
      dependencyRefs: ['DEC-05', 'DEC-15'],
    })),
    legacy: {
      mode: 'SCOPED_INVENTORY',
      sourceMapId,
      dispositions: legacyAccounts.map(({ id }) => ({
        sourceAccountId: id,
        state: 'HELD',
        roleCode: null,
        reason:
          'Retain historical account and use the reviewed opening certificate for the cutover.',
      })),
      emptyInventoryReason: legacyAccounts.length
        ? null
        : 'The company account inventory contained no legacy accounts at preparation.',
    },
  };
}

export function standardCalendar(today: string, yearEndMonth: number) {
  const [year, month] = today.split('-').map(Number);
  const endYear = month > yearEndMonth ? year + 1 : year;
  const date = (offset: number) =>
    new Date(Date.UTC(endYear - 1, yearEndMonth + offset, 1))
      .toISOString()
      .slice(0, 10);
  const periods = Array.from({ length: 12 }, (_, index) => ({
    code: date(index).slice(0, 7),
    from: date(index),
    to: date(index + 1),
  }));
  const lastDay = new Date(Date.UTC(endYear, yearEndMonth, 0))
    .toISOString()
    .slice(5, 10);
  return {
    calendarCode: 'MONTHLY',
    fiscalYearEnd: lastDay,
    timezone: 'Africa/Dar_es_Salaam',
    periods,
    closeProcedure:
      'Reconcile account balances and resolve outstanding journals before closing the period.',
    reopeningProcedure:
      'Record a scoped authorization and reason before reopening a closed period.',
  };
}

const prefixes = [
  'INV',
  'RCT',
  'PAY',
  'RFD',
  'CMA',
  'CMP',
  'JRN',
  'REC',
  'REV',
];

export function standardOperatingSettings(role: string, maximum: string) {
  return {
    numbering: FINANCE_DOCUMENT_TYPES.map((documentType, index) => ({
      documentType,
      prefix: prefixes[index],
      reset: 'YEAR',
      width: 6,
    })),
    paymentTerms: ['CUSTOMER', 'SUPPLIER'].map((party) => ({
      code: `${party}_DUE`,
      label: 'Due on receipt',
      party,
      days: 0,
      isDefault: true,
    })),
    paymentMethods: [
      {
        method: 'BANK_TRANSFER',
        direction: 'BOTH',
        accountCode: '1100',
        referenceRequired: true,
      },
    ],
    approvalLimits: [
      'REFUND',
      'COMMISSION_PAYMENT',
      'COMMISSION_ACCRUAL',
      'RECONCILIATION',
    ].map((action) => ({ action, currency: 'TZS', role, maximum })),
    consumerVerification:
      'This package supports manual journal vouchers. Automatic source posting and insurance measurement remain outside this release.',
  };
}

export type StandardBookInput = {
  cutoverDate?: string;
  yearEndMonth: number;
  branchId: string;
  legalDocuments?: Record<string, string>;
  approvalDocument?: string;
  openingDocument?: string;
  opening:
    | { mode: 'ZERO'; reason: string }
    | {
        mode: 'BALANCES';
        balances: { accountCode: string; signedBalance: string }[];
      };
};

export function standardBookInput(value: unknown): StandardBookInput {
  const blank = new BadRequestException(
    'Choose the year-end month and company branch, and provide valid opening details.',
  );
  if (
    !setupObject(value) ||
    Object.keys(value).some(
      (key) =>
        ![
          'yearEndMonth',
          'cutoverDate',
          'branchId',
          'legalDocuments',
          'approvalDocument',
          'openingDocument',
          'opening',
        ].includes(key),
    )
  )
    throw blank;
  if (
    (value.cutoverDate !== undefined && !isFinanceDate(value.cutoverDate)) ||
    !Number.isInteger(value.yearEndMonth) ||
    Number(value.yearEndMonth) < 1 ||
    Number(value.yearEndMonth) > 12 ||
    !setupUuid(value.branchId) ||
    (value.legalDocuments !== undefined &&
      (!setupObject(value.legalDocuments) ||
        Object.keys(value.legalDocuments).length > 20 ||
        !Object.entries(value.legalDocuments).every(
          ([key, id]) => /^[A-Z_]{2,30}$/.test(key) && setupUuid(id),
        ))) ||
    (value.approvalDocument !== undefined &&
      !setupUuid(value.approvalDocument)) ||
    (value.openingDocument !== undefined &&
      !setupUuid(value.openingDocument)) ||
    !setupObject(value.opening)
  )
    throw blank;
  if (
    (value.legalDocuments !== undefined ||
      value.approvalDocument !== undefined ||
      value.openingDocument !== undefined) &&
    (!value.legalDocuments || !value.approvalDocument || !value.openingDocument)
  )
    throw new BadRequestException(
      'Use the complete set of documents from the saved package or review the setup without attachments.',
    );
  const codes = new Set(standardBookAccounts.map(({ code }) => String(code)));
  const opening = value.opening;
  if (
    opening.mode === 'ZERO' &&
    setupText(opening.reason, 2000) &&
    Object.keys(opening).length === 2
  )
    return value as unknown as StandardBookInput;
  if (
    opening.mode !== 'BALANCES' ||
    Object.keys(opening).length !== 2 ||
    !Array.isArray(opening.balances) ||
    opening.balances.length !== codes.size ||
    !opening.balances.every(
      (row) =>
        setupObject(row) &&
        Object.keys(row).length === 2 &&
        typeof row.accountCode === 'string' &&
        codes.delete(row.accountCode) &&
        typeof row.signedBalance === 'string' &&
        /^-?(?:0|[1-9]\d{0,25})(?:\.\d{1,2})?$/.test(row.signedBalance),
    )
  )
    throw new BadRequestException(
      'Supply a signed TZS balance for every standard account, or record why all opening balances are zero.',
    );
  let total = 0n;
  let nonzero = false;
  for (const { signedBalance: balance } of opening.balances as {
    signedBalance: string;
  }[]) {
    const negative = balance.startsWith('-');
    const [whole, cents = ''] = (negative ? balance.slice(1) : balance).split(
      '.',
    );
    const amount = BigInt(whole + cents.padEnd(2, '0'));
    total += negative ? -amount : amount;
    nonzero ||= amount !== 0n;
  }
  if (!nonzero || total !== 0n)
    throw new BadRequestException(
      nonzero
        ? 'Opening debits must equal opening credits.'
        : 'Confirm zero opening balances and record the reason.',
    );
  return value as unknown as StandardBookInput;
}
