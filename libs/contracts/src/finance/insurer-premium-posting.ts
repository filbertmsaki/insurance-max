export const INSURER_PREMIUM_POSTING_TEMPLATE = 'INSURER_PREMIUM_POSTING_V1';

const premiumSourceFields = {
  amountPath: '/amount',
  currencyPath: '/currency',
  datePath: '/transactionDate',
  companyPath: '/companyId',
  aggregatePath: '/sourceId',
};

export const insurerPremiumPostingComponents = [
  {
    origin: 'INSURANCE_PORTAL_FINANCE',
    component: 'PREMIUM_MEMO',
    owner: 'FINANCE',
    policyCode: 'AP-07.01',
    effect: 'BILLING_MEMORANDUM',
    sourceEventType: 'INVOICE_ISSUED',
    factKind: 'INVOICE',
    debitRoles: [],
    creditRoles: [],
    sourceMapping: premiumSourceFields,
  },
  {
    origin: 'INSURANCE_PORTAL_FINANCE',
    component: 'PREMIUM_COLLECTION',
    owner: 'FINANCE',
    policyCode: 'AP-08.01',
    effect: 'CASH',
    sourceEventType: 'PREMIUM_RECEIPT_POSTED',
    factKind: 'RECEIPT',
    debitRoles: ['CASH'],
    creditRoles: ['LRC'],
    sourceMapping: premiumSourceFields,
  },
] as const;

export const insurerPremiumPostingRules = insurerPremiumPostingComponents.map(
  (component) => ({
    economicEffectKey: component.component,
    sourceEvent: component.sourceEventType,
    layer:
      component.effect === 'BILLING_MEMORANDUM'
        ? 'BILLING_MEMORANDUM'
        : 'OPERATIONAL',
    postingAuthority: 'FINANCE',
    enabled: false,
    financialPosting: component.effect !== 'BILLING_MEMORANDUM',
    policyReferences: [component.policyCode],
    unresolvedDecisions: [],
    debitRoles: [...component.debitRoles],
    creditRoles: [...component.creditRoles],
  }),
);
