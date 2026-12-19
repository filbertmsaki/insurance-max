import { FINANCE_DOCUMENT_TYPES } from '@insurance-max/contracts';
import type { SetupInput, SetupOverview } from './api';

export const controlNames: Record<string, string> = {
  ACCOUNT_ROLES: 'Chart of accounts',
  DIMENSIONS: 'Branches, products and reporting dimensions',
  POSTING_RULES: 'Premium billing and collection rules',
  TAX_RULES: 'Source tax rules',
  CURRENCY_RULES: 'Currency and exchange rate controls',
  SOURCE_ASSOCIATIONS: 'Company accounting source',
  APPROVAL_RULES: 'Journal approval rules',
  EVENT_CONTRACTS: 'Policy event contract',
  EVENT_ROUTES: 'Policy event routing',
  INTEGRATION_RULES: 'Integration retry settings',
  EXCEPTION_RULES: 'Exception and replay settings',
  QUOTATION_BILLING_RULES: 'Quotation billing controls',
  RECEIVABLE_CONTROLS: 'Receivables and ageing controls',
};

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

export function availableEvidence(overview: SetupOverview) {
  return overview.inventory.documents.filter(
    (doc) => doc.status === 'AVAILABLE' && doc.version_status === 'AVAILABLE',
  );
}

export const guidedStages = [
  {
    title: 'Company and dates',
    steps: [
      'G04-01',
      'G04-02',
      'G04-03',
      'G04-04',
      'G04-05',
      'G04-06',
      'G04-07',
      'G04-08',
    ],
  },
  { title: 'Opening balances', steps: ['G04-09'] },
  { title: 'Review and activate', steps: ['G04-10'] },
] as const;

export const workspaceStages = [
  {
    title: 'Confirm the company and book',
    steps: ['G04-01', 'G04-02', 'G04-03', 'G04-04'],
  },
  {
    title: 'Prepare accounts and opening balances',
    steps: ['G04-05', 'G04-06', 'G04-07', 'G04-08', 'G04-09'],
  },
  { title: 'Review and go live', steps: ['G04-10'] },
] as const;

export const setupTaskSlugs: Record<string, string> = {
  'G04-01': 'company-and-products',
  'G04-02': 'people-and-approvals',
  'G04-03': 'accounting-basis-and-currencies',
  'G04-04': 'financial-calendar',
  'G04-05': 'accounting-sources',
  'G04-06': 'accounts-and-dimensions',
  'G04-07': 'posting-and-controls',
  'G04-08': 'accounting-policies',
  'G04-09': 'opening-balances',
  'G04-10': 'review-and-release',
};

export const guidedEvidencePurpose: Record<string, string> = {
  'G04-02': 'APPOINTMENT',
  'G04-03': 'ACCOUNTING_ASSESSMENT',
  'G04-04': 'CALENDAR',
  'G04-05': 'POPULATION',
  'G04-06': 'CHART',
  'G04-07': 'CONFIGURATION',
  'G04-08': 'POLICY_REVIEW',
  'G04-09': 'RECONCILIATION',
  'G04-10': 'COMPLETION',
};

export function companySetupPeriod(
  overview: SetupOverview,
  saved: SetupInput | undefined,
  productIds: unknown,
): Pick<SetupInput, 'effectiveFrom' | 'effectiveTo'> {
  const suggested = overview.suggestedSetupPeriod;
  const period =
    saved?.effectiveFrom &&
    saved.effectiveTo &&
    (!suggested || saved.effectiveTo > suggested.effectiveFrom)
      ? saved
      : suggested;
  const effectiveFrom = period?.effectiveFrom ?? saved?.effectiveFrom ?? null;
  const productEnds = Array.isArray(productIds)
    ? overview.inventory.products.flatMap((product) =>
        productIds.includes(product.id) &&
        typeof product.effective_to === 'string'
          ? [product.effective_to]
          : [],
      )
    : [];
  const effectiveTo =
    period?.effectiveTo && (!suggested || suggested.effectiveTo)
      ? [
          period.effectiveTo,
          suggested?.effectiveTo ?? period.effectiveTo,
          ...productEnds,
        ].sort()[0]
      : null;
  return {
    effectiveFrom,
    effectiveTo:
      effectiveFrom && effectiveTo && effectiveTo > effectiveFrom
        ? effectiveTo
        : null,
  };
}

export function monthlyPeriods(endYear: number, fiscalYearEnd: unknown) {
  const match =
    typeof fiscalYearEnd === 'string'
      ? /^(\d{2})-(\d{2})$/.exec(fiscalYearEnd)
      : null;
  const month = Number(match?.[1]);
  if (
    !Number.isInteger(endYear) ||
    endYear < 1901 ||
    endYear > 9998 ||
    month < 1 ||
    month > 12 ||
    Number(match?.[2]) !== new Date(Date.UTC(endYear, month, 0)).getUTCDate()
  )
    return [];

  const date = (monthOffset: number) =>
    new Date(Date.UTC(endYear - 1, month + monthOffset, 1))
      .toISOString()
      .slice(0, 10);
  return Array.from({ length: 12 }, (_, index) => ({
    code: date(index).slice(0, 7),
    from: date(index),
    to: date(index + 1),
  }));
}

export function periodsForStart(start: string, fiscalYearEnd: string) {
  const year = Number(start.slice(0, 4));
  const endYear = start.slice(5) > fiscalYearEnd ? year + 1 : year;
  return monthlyPeriods(endYear, fiscalYearEnd);
}

const prefixes: Record<(typeof FINANCE_DOCUMENT_TYPES)[number], string> = {
  INVOICE: 'INV',
  RECEIPT: 'RCT',
  PAYMENT_TRANSACTION: 'PAY',
  REFUND: 'RFD',
  COMMISSION_ACCRUAL: 'CMA',
  COMMISSION_PAYMENT: 'CMP',
  JOURNAL: 'JRN',
  RECONCILIATION: 'REC',
  FINANCIAL_REVERSAL: 'REV',
};

export function guidedDraftDefaults(
  overview: SetupOverview,
  input: SetupInput,
  chart?: Record<string, unknown>,
  primaryTzsPreset = true,
): Record<string, unknown> {
  const { inventory } = overview;
  const from = input.effectiveFrom;
  const to = input.effectiveTo;
  const covers = (start: unknown, end: unknown) =>
    !!from &&
    typeof start === 'string' &&
    start <= from &&
    (end == null || (typeof end === 'string' && !!to && end >= to));
  const uniqueConfig = (kind: string) => {
    const candidates = inventory.configurations.filter(
      (row) =>
        row.kind === kind &&
        row.state === 'REVIEWED_INACTIVE' &&
        covers(row.effective_from, row.effective_to),
    );
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  switch (input.step) {
    case 'G04-01':
      return {
        productIds: inventory.products
          .filter(
            (product) =>
              product.is_active &&
              product.lifecycle_status === 'ACTIVE' &&
              !!product.current_version_id &&
              ['ACTIVE', 'PUBLISHED'].includes(
                String(product.version_status),
              ) &&
              !!from &&
              !!to &&
              covers(product.effective_from ?? from, product.effective_to),
          )
          .map((product) => product.id),
      };
    case 'G04-03':
      return primaryTzsPreset
        ? {
            bookRole: 'PRIMARY',
            functionalCurrency: 'TZS',
            presentationCurrencies: ['TZS'],
            transactionCurrencies: ['TZS'],
            currencyScales: { TZS: 2 },
            roundingMode: 'REJECT_IMBALANCED',
          }
        : {};
    case 'G04-02': {
      const preparers =
        overview.appointments?.filter(
          (row) => row.permission === 'PREPARE_CONFIG',
        ) ?? [];
      const reviewers =
        overview.appointments?.filter(
          (row) => row.permission === 'REVIEW_CONFIG',
        ) ?? [];
      if (preparers.length !== 1 || reviewers.length !== 1) return {};
      return {
        preparerBindingId: preparers[0].bindingId,
        reviewerBindingId: reviewers[0].bindingId,
        ...(preparers[0].reference === reviewers[0].reference
          ? { appointmentReference: reviewers[0].reference }
          : {}),
      };
    }
    case 'G04-04': {
      const timezone = inventory.company.operating_timezone;
      return {
        calendarCode: 'MONTHLY',
        ...(typeof timezone === 'string' && timezone
          ? { timezone }
          : inventory.book.jurisdiction_code === 'TZ'
            ? { timezone: 'Africa/Dar_es_Salaam' }
            : {}),
      };
    }
    case 'G04-05': {
      const sources = inventory.sourceMaps.filter(
        (row) =>
          row.source_company_id === inventory.company.id &&
          row.business_profile === inventory.book.business_profile &&
          row.state === 'DRAFT' &&
          covers(row.valid_from, row.valid_to),
      );
      return {
        ...(sources.length === 1 ? { sourceMapIds: [sources[0].id] } : {}),
      };
    }
    case 'G04-06': {
      const accounts = uniqueConfig('ACCOUNT_ROLES');
      const dimensions = uniqueConfig('DIMENSIONS');
      return {
        ...(accounts
          ? {
              chartReleaseId: accounts.id,
              chartReleaseHash: accounts.release_hash,
            }
          : {}),
        ...(dimensions
          ? {
              dimensionReleaseId: dimensions.id,
              dimensionReleaseHash: dimensions.release_hash,
            }
          : {}),
      };
    }
    case 'G04-07':
      return {
        numbering: FINANCE_DOCUMENT_TYPES.map((documentType) => ({
          documentType,
          prefix: prefixes[documentType],
          reset: 'YEAR',
          width: 6,
        })),
        configurationPins: overview.configurationKinds.flatMap((kind) => {
          const pinned =
            kind === 'ACCOUNT_ROLES'
              ? chart?.chartReleaseId
              : kind === 'DIMENSIONS'
                ? chart?.dimensionReleaseId
                : undefined;
          const row = pinned
            ? inventory.configurations.find(
                (item) =>
                  item.id === pinned &&
                  item.kind === kind &&
                  item.state === 'REVIEWED_INACTIVE' &&
                  covers(item.effective_from, item.effective_to),
              )
            : uniqueConfig(kind);
          return row ? [{ id: row.id, hash: row.release_hash }] : [];
        }),
      };
    case 'G04-08': {
      const profile =
        inventory.book.business_profile === 'GENERAL_INSURER'
          ? 'INSURER'
          : inventory.book.business_profile;
      const current = new Map<
        string,
        SetupOverview['inventory']['policies'][number]
      >();
      for (const policy of inventory.policies) {
        if (policy.profile !== profile) continue;
        if ((current.get(policy.policy_code)?.version ?? 0) < policy.version)
          current.set(policy.policy_code, policy);
      }
      return {
        policyDecisions: overview.catalog.policies.map(({ id }) => {
          const policy = current.get(id);
          if (
            !policy?.definition ||
            !covers(
              policy.definition.effectiveFrom,
              policy.definition.effectiveTo,
            ) ||
            !['APPROVED', 'NOT_APPLICABLE'].includes(policy.state)
          )
            return { id };
          return {
            id,
            disposition:
              policy.state === 'APPROVED'
                ? 'PROPOSED_TREATMENT'
                : 'NOT_APPLICABLE',
            selection:
              policy.state === 'APPROVED' ? policy.definition.treatment : null,
            reason: `Use the reviewed treatment and supporting evidence in policy ${id}, version ${policy.version}.`,
            policyVersionId: policy.id,
            policyVersionHash: policy.definition_hash,
          };
        }),
      };
    }
    default:
      return {};
  }
}
