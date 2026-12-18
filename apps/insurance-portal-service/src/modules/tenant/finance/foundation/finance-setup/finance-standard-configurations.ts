import { BadRequestException } from '@nestjs/common';
import {
  validateEventContract,
  validateEventRoute,
} from '../../accounting/accounting-events/finance-event.types';
import { candidateCode } from '../../accounting/journal-entries/finance-journal-candidate.types';
import { validateApprovalProfile } from '../../governance/finance-approvals/finance-approval.types';
import { operationsProfile } from '../../governance/financial-controls/finance-operations.types';
import { validateIntegrationProfile } from '../../integrations/finance-events/finance-integration.types';
import { billingProfile } from '../../integrations/quotation-finance/finance-quotation-billing.types';
import { receivableProfile } from '../../receivables/receivable-controls/finance-receivables.types';
import { PORTAL_FINANCE_ACCOUNT_ADAPTER } from '../chart-of-accounts/finance-chart.snapshot';
import {
  isFinanceDate,
  type FinanceConfigurationInput,
} from '../finance-configuration/finance-configuration.types';
import { validateSetupConfiguration } from './finance-setup-configuration';
import { MANUAL_BOOKKEEPING_TAX_CATALOGUE } from './finance-setup-tax';
import { setupHash, setupUuid, type SetupPin } from './finance-setup.types';

export interface StandardFinanceConfigurationInput {
  companyId: string;
  effectiveFrom: string;
  effectiveTo: string;
  sourceMap: SetupPin;
  products?: readonly {
    productId: string;
    productVersionId: string;
    inScope: boolean;
    riskIds: readonly string[];
  }[];
  branchIds: readonly string[];
  tax?: {
    catalogue: 'LEGACY_TAXES' | 'PRODUCT_TAX_RULES';
    ruleIds: readonly string[];
  };
  currencyAssessment: SetupPin & { answers: Readonly<Record<string, unknown>> };
  approval: { roleCode: string; requiredCheckers: 1 | 2 };
  cashAccountId?: string;
  insurerControls?: true;
  manualPosting?: {
    component: string;
    policyCode: string;
    debitRoles: readonly string[];
    creditRoles: readonly string[];
  };
  /** The event route draft needs the already reviewed source and event contract. */
  routing?: { eventContract: SetupPin; sourceAssociation: SetupPin };
}

/** Assemble proposals only. The setup services verify their scoped sources and record decisions. */
export function buildStandardFinanceConfigurations(
  input: StandardFinanceConfigurationInput,
): FinanceConfigurationInput[] {
  const {
    companyId,
    effectiveFrom,
    effectiveTo,
    sourceMap,
    products,
    branchIds,
    tax,
    currencyAssessment,
    approval,
    cashAccountId,
    insurerControls,
    manualPosting,
    routing,
  } = input;
  if (
    !setupUuid(companyId) ||
    (cashAccountId !== undefined && !setupUuid(cashAccountId))
  ) {
    throw new BadRequestException(
      'Select the company and any cash or bank account used in the book.',
    );
  }
  if (
    !isFinanceDate(effectiveFrom) ||
    !isFinanceDate(effectiveTo) ||
    effectiveTo <= effectiveFrom
  ) {
    throw new BadRequestException(
      'Choose a valid start and end date for the book.',
    );
  }
  if (
    ![
      sourceMap,
      currencyAssessment,
      ...(routing ? [routing.eventContract, routing.sourceAssociation] : []),
    ].every((pin) => setupUuid(pin.id) && setupHash(pin.hash))
  ) {
    throw new BadRequestException(
      'Select the current company source and reviewed setup records.',
    );
  }
  if (
    !branchIds.every(setupUuid) ||
    new Set(branchIds).size !== branchIds.length
  )
    throw new BadRequestException('Select distinct company branches.');
  if (
    products
      ? !products.some((product) => product.inScope) ||
        new Set(products.map((product) => product.productId)).size !==
          products.length ||
        products.some(
          (product) =>
            !setupUuid(product.productId) ||
            !setupUuid(product.productVersionId) ||
            !product.riskIds.every(setupUuid) ||
            new Set(product.riskIds).size !== product.riskIds.length,
        )
      : !insurerControls && (tax || cashAccountId)
  ) {
    throw new BadRequestException(
      'Select the active company products and include every current product and risk reference.',
    );
  }
  if (
    (insurerControls && !tax) ||
    (tax &&
      (!['LEGACY_TAXES', 'PRODUCT_TAX_RULES'].includes(tax.catalogue) ||
        !tax.ruleIds.length ||
        !tax.ruleIds.every(setupUuid) ||
        new Set(tax.ruleIds).size !== tax.ruleIds.length))
  ) {
    throw new BadRequestException(
      'Select existing company tax rules that apply to this book.',
    );
  }
  if (
    !insurerControls &&
    (!manualPosting ||
      manualPosting.component !== 'MANUAL' ||
      manualPosting.policyCode !== 'AP-04.02' ||
      [manualPosting.debitRoles, manualPosting.creditRoles].some(
        (roles) =>
          !roles.length ||
          !roles.every(candidateCode) ||
          new Set(roles).size !== roles.length,
      ))
  ) {
    throw new BadRequestException(
      'Select reviewed debit and credit roles for manual journals.',
    );
  }

  const assessment = currencyAssessment.answers;
  const tzsOnly = (value: unknown) =>
    Array.isArray(value) && value.length === 1 && value[0] === 'TZS';
  const scales = assessment.currencyScales as
    | Record<string, unknown>
    | undefined;
  if (
    !insurerControls &&
    (assessment.functionalCurrency !== 'TZS' ||
      !tzsOnly(assessment.presentationCurrencies) ||
      !tzsOnly(assessment.transactionCurrencies) ||
      !scales ||
      Object.keys(scales).length !== 1 ||
      scales.TZS !== 2)
  ) {
    throw new BadRequestException(
      'Standard bookkeeping requires a reviewed TZS-only currency assessment with two decimal places.',
    );
  }

  const record = (
    kind: FinanceConfigurationInput['kind'],
    dependencyRefs: string[],
    payload?: FinanceConfigurationInput['payload'],
  ): FinanceConfigurationInput => ({
    kind,
    key: insurerControls ? 'INSURANCE_BOOK_SETUP' : 'STANDARD_BOOKKEEPING',
    version: 1,
    effectiveFrom,
    effectiveTo,
    dependencyRefs,
    ...(payload ? { payload } : {}),
  });
  const currency = record('CURRENCY_RULES', ['DEC-05'], {
    schema: 'FINANCE_CURRENCY_RULES_V1',
    activationAuthorized: false,
    assessmentReference: `${currencyAssessment.id}/${currencyAssessment.hash}`,
    functionalCurrency: assessment.functionalCurrency,
    presentationCurrencies: assessment.presentationCurrencies,
    transactionCurrencies: assessment.transactionCurrencies,
    currencyScales: assessment.currencyScales,
    rateSources: assessment.rateSources,
    maximumRateAgeDays: assessment.maximumRateAgeDays,
    roundingMode: assessment.roundingMode,
    fxOwnership: 'ONE_OWNER_PER_EXPOSURE',
  });
  const sourceAssociations = {
    ...record('SOURCE_ASSOCIATIONS', ['DEC-02', 'DEC-12', 'DEC-14']),
    sourceMapIds: [sourceMap.id],
  };
  const dimensions = record('DIMENSIONS', ['DEC-02'], {
    schema: 'FINANCE_DIMENSIONS_V1',
    activationAuthorized: false,
    companyMaster: {
      schema: 'FINANCE_COMPANY_DIMENSION_MASTER_V1',
      branchIds: [...branchIds],
      productIds: (products ?? [])
        .filter((product) => product.inScope)
        .map((product) => product.productId),
    },
    definitions: [
      ['TENANT', 'Tenant'],
      ['LEGAL_ENTITY', 'Legal entity'],
      ['BOOK', 'Accounting book'],
    ].map(([code, label]) => ({
      code,
      label,
      valueType: 'ID',
      required: true,
      source: 'Company accounting scope',
    })),
  });
  const posting =
    !insurerControls && manualPosting
      ? record('POSTING_RULES', ['DEC-01', 'DEC-12'], {
          schema: 'FINANCE_POSTING_RULES_V1',
          activationAuthorized: false,
          rules: [
            {
              sourceEvent: manualPosting.component,
              economicEffectKey: manualPosting.component,
              layer: 'OPERATIONAL',
              postingAuthority: 'FINANCE',
              enabled: false,
              financialPosting: true,
              policyReferences: [manualPosting.policyCode],
              unresolvedDecisions: [],
              debitRoles: [...manualPosting.debitRoles],
              creditRoles: [...manualPosting.creditRoles],
            },
          ],
          ...(products && {
            productMapping: {
              schema: 'FINANCE_PRODUCT_MAPPING_V1',
              activationAuthorized: false,
              entries: products.map((product) => ({
                productId: product.productId,
                productVersionId: product.productVersionId,
                disposition: product.inScope ? 'IN_SCOPE' : 'EXCLUDED',
                reason: product.inScope
                  ? 'Included in the manual bookkeeping scope.'
                  : 'Outside the selected scope of this book.',
                riskIds: product.inScope ? [...product.riskIds] : [],
                ruleKeys: product.inScope ? [manualPosting.component] : [],
              })),
            },
          }),
        })
      : undefined;
  const taxRules = record('TAX_RULES', ['DEC-05', 'DEC-12'], {
    schema: 'FINANCE_TAX_RULES_V1',
    activationAuthorized: false,
    sourceTaxCatalogue: tax?.catalogue ?? MANUAL_BOOKKEEPING_TAX_CATALOGUE,
    sourceTaxRuleIds: tax ? [...tax.ruleIds] : [],
    calculationOwner: tax
      ? 'EXISTING_SOURCE_TAX_ENGINE'
      : 'SOURCE_POSTING_DISABLED',
    missingBreakdownTreatment: 'BLOCK_POSTING',
    preserveCustomerPayable: true,
  });
  const approvalRules = record('APPROVAL_RULES', ['DEC-11', 'DEC-14'], {
    schema: 'FINANCE_APPROVAL_PROFILE_V1',
    purpose: 'JOURNAL_CANDIDATE_ONLY',
    roleCode: approval.roleCode,
    requiredCheckers: approval.requiredCheckers,
    ttlSeconds: 86400,
  });
  const eventContract = record('EVENT_CONTRACTS', ['DEC-12', 'DEC-14'], {
    schema: 'FINANCE_EVENT_CONTRACT_V1',
    purpose: 'SOURCE_FACT_REFERENCE',
    eventType: 'source.policy.terms-snapshotted.v1',
    schemaVersion: '1.0.0',
    producerId: PORTAL_FINANCE_ACCOUNT_ADAPTER,
    sourceSystem: PORTAL_FINANCE_ACCOUNT_ADAPTER,
    aggregateType: 'POLICY',
    factKind: 'POLICY_TERMS',
    codec: 'SOURCE_SNAPSHOT_REFERENCE_V1',
  });
  const integration = record('INTEGRATION_RULES', ['DEC-12', 'DEC-14'], {
    schema: 'FINANCE_INTEGRATION_RULES_V1',
    purpose: 'INACTIVE_REFERENCE_ONLY',
    handler: 'HOLD_REFERENCE_V1',
    leaseSeconds: 30,
    maxAttempts: 3,
    retryDelaySeconds: 0,
    consumerId: 'REFERENCE_CONSUMER',
  });
  const exceptions = record('EXCEPTION_RULES', ['DEC-11', 'DEC-12', 'DEC-14'], {
    schema: 'FINANCE_EXCEPTION_RULES_V1',
    purpose: 'INACTIVE_REFERENCE_ONLY',
    replayTtlSeconds: 300,
    additionalAttempts: 1,
    maxReplaysPerItem: 2,
    proposedOwnerDueSeconds: null,
    proposedEscalationSeconds: null,
  });
  const quotation = record(
    'QUOTATION_BILLING_RULES',
    ['DEC-01', 'DEC-12', 'DEC-14'],
    {
      schema: 'FINANCE_QUOTATION_BILLING_RULES_V1',
      purpose: 'MEMORANDUM_ONLY',
      recognition: 'HELD_INACTIVE',
      maxLines: 10,
    },
  );
  const receivables = record(
    'RECEIVABLE_CONTROLS',
    ['DEC-01', 'DEC-02', 'DEC-05', 'DEC-12', 'DEC-14'],
    {
      schema: 'FINANCE_RECEIVABLE_CONTROLS_V1',
      purpose: 'INACTIVE_CONTROLS_ONLY',
      recognition: 'HELD_INACTIVE',
      ...(cashAccountId
        ? {
            cashAccounts: [
              {
                sourceAccountId: cashAccountId,
                sourceCompanyId: companyId,
                currency: 'TZS',
                decimalScale: 2,
              },
            ],
          }
        : {
            scope: insurerControls
              ? 'NATIVE_PREMIUM_COLLECTIONS'
              : 'MANUAL_BOOKKEEPING_ONLY',
            cashAccounts: [],
          }),
      ageingBands: [30, 60, 90],
    },
  );

  [currency, dimensions, ...(posting ? [posting] : []), taxRules].forEach(
    validateSetupConfiguration,
  );
  validateApprovalProfile(approvalRules.payload, approvalRules.dependencyRefs);
  validateEventContract(eventContract.payload, eventContract.dependencyRefs);
  validateIntegrationProfile(integration.payload, integration.dependencyRefs);
  operationsProfile(exceptions.payload, exceptions.dependencyRefs);
  billingProfile(quotation.payload, quotation.dependencyRefs);
  receivableProfile(receivables.payload, receivables.dependencyRefs);

  const configs = [
    sourceAssociations,
    currency,
    dimensions,
    ...(posting ? [posting] : []),
    taxRules,
    approvalRules,
    eventContract,
    integration,
    exceptions,
    quotation,
    receivables,
  ];
  if (routing) {
    const eventRoute = record('EVENT_ROUTES', ['DEC-12', 'DEC-14'], {
      schema: 'FINANCE_EVENT_ROUTE_V1',
      contractId: routing.eventContract.id,
      contractHash: routing.eventContract.hash,
      sourceAssociationId: routing.sourceAssociation.id,
      sourceAssociationHash: routing.sourceAssociation.hash,
      sourceMapId: sourceMap.id,
      sourceMapHash: sourceMap.hash,
    });
    validateEventRoute(eventRoute.payload, eventRoute.dependencyRefs);
    configs.push(eventRoute);
  }
  return configs;
}
