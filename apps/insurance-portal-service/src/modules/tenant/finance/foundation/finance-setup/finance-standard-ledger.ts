import { BadRequestException } from '@nestjs/common';
import {
  currencyContextPolicyHash,
  digest,
  normalizeCurrencyContext,
  uuid,
  type CurrencyContextInput,
  type PolicyPin,
} from '../../accounting/general-ledger/finance-ledger-foundation.types';
import { candidateCode } from '../../accounting/journal-entries/finance-journal-candidate.types';
import {
  policyDefinition,
  type FinancePolicyDefinition,
} from '../../governance/accounting-policies/finance-policy.types';
import type { FinanceChartProposal } from '../chart-of-accounts/finance-chart.types';

export const STANDARD_MANUAL_LEDGER = 'TZS_MANUAL_LEDGER_V1';
const manualPolicyCode = 'AP-04.02';

export const standardManualCurrency = {
  functionalCurrency: 'TZS',
  presentationCurrencies: ['TZS'],
  transactionCurrencies: ['TZS'],
  currencyScales: { TZS: 2 },
  rateSources: ['NO_FX'],
  maximumRateAgeDays: 0,
  roundingMode: 'REJECT_IMBALANCED',
} as const;

export type StandardManualLedgerContext = CurrencyContextInput & {
  starterPackage: typeof STANDARD_MANUAL_LEDGER;
};

export function standardManualRoles(chart: FinanceChartProposal): string[] {
  const postingAccounts = new Set(
    chart.accounts
      .filter((account) => account.posting && !account.control)
      .map((account) => account.code),
  );
  return chart.roles
    .filter((role) => role.accountCode && postingAccounts.has(role.accountCode))
    .map((role) => role.code)
    .sort();
}

function manualRoleList(roles: readonly string[]): string[] {
  if (
    !Array.isArray(roles) ||
    roles.length < 2 ||
    !roles.every(candidateCode) ||
    new Set(roles).size !== roles.length
  )
    throw new BadRequestException(
      'Choose at least two distinct posting roles for manual journals.',
    );
  return [...roles].sort();
}

export function standardManualPostingRule(roles: readonly string[]) {
  const roleList = manualRoleList(roles);
  return {
    economicEffectKey: 'MANUAL',
    sourceEvent: 'MANUAL',
    layer: 'OPERATIONAL',
    postingAuthority: 'FINANCE',
    enabled: false,
    financialPosting: true,
    policyReferences: [manualPolicyCode],
    unresolvedDecisions: [],
    debitRoles: [...roleList],
    creditRoles: [...roleList],
  };
}

export function standardManualLedgerContext(input: {
  sourceCompanyId: string;
  effectiveFrom: string;
  effectiveTo: string;
  chartReleaseId: string;
  chartReleaseHash: string;
  roles: readonly string[];
  assessmentReference: string;
  assessmentEvidenceHash: string;
  version?: number;
  policyPins?: PolicyPin[];
}): StandardManualLedgerContext {
  const roleList = manualRoleList(input.roles);
  const context: StandardManualLedgerContext = {
    schema: 'FINANCE_CURRENCY_CONTEXT_V1',
    starterPackage: STANDARD_MANUAL_LEDGER,
    version: input.version ?? 1,
    sourceCompanyId: input.sourceCompanyId,
    basis: 'OPERATIONAL_BRIDGE',
    functionalCurrency: standardManualCurrency.functionalCurrency,
    presentationCurrencies: [...standardManualCurrency.presentationCurrencies],
    currencyScales: { ...standardManualCurrency.currencyScales },
    effectiveFrom: input.effectiveFrom,
    effectiveTo: input.effectiveTo,
    rateSources: [...standardManualCurrency.rateSources],
    maxRateAgeDays: standardManualCurrency.maximumRateAgeDays,
    roundingMode: standardManualCurrency.roundingMode,
    chartReleaseId: input.chartReleaseId,
    chartReleaseHash: input.chartReleaseHash,
    policyPins: input.policyPins ?? [],
    unresolvedDecisions: [],
    allowedComponents: [
      {
        origin: 'FIN02_GL',
        component: 'MANUAL',
        owner: 'FINANCE',
        policyCode: manualPolicyCode,
        effect: 'ORDINARY',
        sourceEventType: null,
        factKind: null,
        sourceMapping: null,
        debitRoles: [...roleList],
        creditRoles: [...roleList],
      },
    ],
    assessmentReference: input.assessmentReference,
    assessmentEvidenceHash: input.assessmentEvidenceHash,
  };
  return {
    ...normalizeCurrencyContext(context),
    starterPackage: STANDARD_MANUAL_LEDGER,
  };
}

export function standardManualLedgerIsMarked(context: CurrencyContextInput) {
  return Object.hasOwn(context, 'starterPackage');
}

/** This scope can use the manual voucher rollout with its own reviewed coverage. */
export function isStandardManualLedger(
  context: CurrencyContextInput,
): context is StandardManualLedgerContext {
  const marker = (context as Partial<StandardManualLedgerContext>)
    .starterPackage;
  const [component] = context.allowedComponents;
  return (
    marker === STANDARD_MANUAL_LEDGER &&
    context.basis === 'OPERATIONAL_BRIDGE' &&
    context.functionalCurrency === 'TZS' &&
    context.presentationCurrencies.length === 1 &&
    context.presentationCurrencies[0] === 'TZS' &&
    Object.keys(context.currencyScales).length === 1 &&
    context.currencyScales.TZS === 2 &&
    context.rateSources.length === 1 &&
    context.rateSources[0] === standardManualCurrency.rateSources[0] &&
    context.maxRateAgeDays === 0 &&
    context.roundingMode === 'REJECT_IMBALANCED' &&
    context.effectiveTo !== null &&
    context.unresolvedDecisions.length === 0 &&
    context.allowedComponents.length === 1 &&
    component.origin === 'FIN02_GL' &&
    component.component === 'MANUAL' &&
    component.owner === 'FINANCE' &&
    component.policyCode === manualPolicyCode &&
    component.effect === 'ORDINARY' &&
    component.sourceEventType === null &&
    component.factKind === null &&
    component.sourceMapping === null &&
    component.debitRoles.length >= 2 &&
    component.debitRoles.length === component.creditRoles.length &&
    component.debitRoles.every(
      (role, index) => role === component.creditRoles[index],
    )
  );
}

const manualPolicyTreatments = [
  [
    'AP-01.01',
    'Entity, book and accounting basis',
    'Use the selected company and legal entity for TZS manual operations. This operational book covers explicitly approved manual voucher postings.',
  ],
  [
    'AP-02.01',
    'Account recognition and mapping',
    'Post manual journals to the reviewed chart roles assigned to eligible posting accounts. Changes to the chart require review before use.',
  ],
  [
    'AP-03.01',
    'Financial dimensions',
    'Record the reviewed company branch on each voucher line and apply the required dimensions for the chosen account role.',
  ],
  [
    'AP-04.01',
    'Balanced and immutable journals',
    'Post balanced positive debit and credit entries using exact decimal amounts. Use an independently approved, linked reversal for corrections.',
  ],
  [
    manualPolicyCode,
    'Manual journal vouchers',
    'Prepare each manual journal with a source reference and supporting information. Apply the book’s separately authorized approval and posting controls to the exact voucher.',
  ],
  [
    'AP-05.01',
    'Posting rules',
    'Post through the reviewed manual-voucher rule, restricted to the exact approved debit and credit roles. Use the voucher reference as the source identity.',
  ],
  [
    'AP-06.01',
    'Posting dates and open periods',
    'Use the approved accounting calendar and an open period for the chosen voucher date. Apply reviewed period controls for later corrections.',
  ],
  [
    'AP-06.02',
    'Period close and reopening',
    'Reconcile the ledger and preserve support for period close. Use the separately authorized close and reopening decisions.',
  ],
  [
    'AP-20.01',
    'Functional currency',
    'Record and balance the manual ledger in TZS with two decimal places. The approved scope covers TZS vouchers.',
  ],
  [
    'AP-31.01',
    'Approval and audit',
    'Keep an audit trail for each exact voucher and use the assigned preparation, approval and posting authorities and limits.',
  ],
  [
    'AP-32.01',
    'Transaction identity',
    'Identify each manual voucher by its scoped source reference. Reuse the original request for retries and resolve a conflicting reference before posting.',
  ],
  [
    'AP-33.01',
    'Opening balances',
    'Use the independently reviewed opening balances and reconciled cutover dates. Keep source evidence and follow the approved linked adjustment process for any later change.',
  ],
] as const;

export const standardManualPolicySummary: readonly {
  title: string;
  treatment: string;
}[] = manualPolicyTreatments.map(([, title, treatment]) => ({
  title,
  treatment,
}));

export function standardBookAssessmentReference(assessment: PolicyPin) {
  return `setup:${assessment.id}:${assessment.hash}`;
}

export function standardManualPolicyDefinitions(
  context: StandardManualLedgerContext,
  evidence: { documentId: string; versionId: string; hash: string } | PolicyPin,
): FinancePolicyDefinition[] {
  if (!isStandardManualLedger(context))
    throw new BadRequestException('Use the prepared TZS manual ledger scope.');
  digest(evidence.hash);
  const contextHash = currencyContextPolicyHash(context);
  let evidenceReference: string;
  if ('documentId' in evidence) {
    uuid(evidence.documentId);
    uuid(evidence.versionId);
    evidenceReference = `document:${evidence.documentId}:${evidence.versionId}:${evidence.hash}`;
  } else {
    uuid(evidence.id);
    evidenceReference = standardBookAssessmentReference(evidence);
  }
  return manualPolicyTreatments.map(([policyCode, description, treatment]) =>
    policyDefinition({
      schema: 'FINANCE_POLICY_V1',
      policyCode,
      version: 1,
      profile: 'INSURER',
      description,
      treatment,
      accountingLayer: 'CONTROL',
      effectiveFrom: context.effectiveFrom,
      effectiveTo: context.effectiveTo,
      configuration: {
        currencyContextHash: contextHash,
        businessProfile: 'GENERAL_INSURER',
      },
      decisionReferences: [],
      unresolvedDecisions: [],
      dependencyPolicyHashes: [],
      evidenceReferences: [evidenceReference],
    }),
  );
}
