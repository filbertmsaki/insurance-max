import { ConflictException } from '@nestjs/common';
import {
  INSURER_PREMIUM_POSTING_TEMPLATE,
  insurerPremiumPostingComponents,
  insurerPremiumPostingRules as rules,
} from '@insurance-max/contracts';
import type { FinanceChartProposal } from '../chart-of-accounts/finance-chart.types';
import { setupObject } from './finance-setup.types';
import { glComponents } from '../../accounting/general-ledger/finance-gl-release';
import { standardManualRoles } from './finance-standard-ledger';
import type { CurrencyContextInput } from '../../accounting/general-ledger/finance-ledger-foundation.types';

export function insurerLedgerPostingRules(chart: FinanceChartProposal) {
  if (
    !chart.roles.some(
      (role) =>
        role.code === 'INSURANCE_REVENUE' &&
        chart.accounts.some(
          (account) =>
            account.code === role.accountCode &&
            account.type === 'INCOME' &&
            account.posting,
        ),
    )
  )
    throw new ConflictException(
      'Review a posting account for insurance revenue before preparing the PAA release mapping.',
    );
  const roles = standardManualRoles(chart);
  if (!roles.length)
    throw new ConflictException(
      'Review the accounts available for finance journals before preparing the ledger.',
    );
  const held = {
    postingAuthority: 'FINANCE',
    enabled: false,
    financialPosting: true,
    unresolvedDecisions: [],
  };
  return [
    ...glComponents.map((kind) => ({
      ...held,
      economicEffectKey: kind,
      sourceEvent: kind,
      layer: 'OPERATIONAL',
      policyReferences: ['AP-04.02'],
      debitRoles: roles,
      creditRoles: roles,
    })),
    {
      ...held,
      economicEffectKey: 'PAA_RELEASE',
      sourceEvent: 'IFRS17_MEASUREMENT_APPROVED',
      layer: 'IFRS17_MEASUREMENT',
      measurementSource: 'IFRS17_ENGINE',
      policyReferences: ['AP-23.02'],
      debitRoles: ['LRC'],
      creditRoles: ['INSURANCE_REVENUE'],
    },
  ];
}

export function reviewedInsurerLedgerComponents(
  payload: Record<string, unknown>,
): CurrencyContextInput['allowedComponents'] {
  const recorded = Array.isArray(payload.rules)
    ? payload.rules.filter(setupObject)
    : [];
  const vectors = (rule: Record<string, unknown> | undefined) => {
    if (
      !rule ||
      !Array.isArray(rule.debitRoles) ||
      !Array.isArray(rule.creditRoles) ||
      !rule.debitRoles.every((role) => typeof role === 'string') ||
      !rule.creditRoles.every((role) => typeof role === 'string') ||
      !rule.debitRoles.length ||
      !rule.creditRoles.length ||
      !rule.financialPosting ||
      !Array.isArray(rule.unresolvedDecisions) ||
      rule.unresolvedDecisions.length
    )
      throw new ConflictException(
        'Complete the reviewed finance journal and insurance measurement posting rules before preparing the ledger.',
      );
    return {
      debitRoles: rule.debitRoles as string[],
      creditRoles: rule.creditRoles as string[],
    };
  };
  const internal = glComponents.map((kind) => ({
    origin: 'FIN02_GL' as const,
    component: kind,
    owner: 'FINANCE' as const,
    effect: 'ORDINARY' as const,
    policyCode: 'AP-04.02',
    sourceEventType: null,
    factKind: null,
    sourceMapping: null,
    ...vectors(
      recorded.find(
        (rule) =>
          rule.sourceEvent === kind &&
          rule.economicEffectKey === kind &&
          rule.layer === 'OPERATIONAL' &&
          Array.isArray(rule.policyReferences) &&
          rule.policyReferences.includes('AP-04.02'),
      ),
    ),
  }));
  const measurement = recorded
    .filter(
      (rule) =>
        rule.layer === 'IFRS17_MEASUREMENT' &&
        rule.measurementSource === 'IFRS17_ENGINE' &&
        rule.sourceEvent === 'IFRS17_MEASUREMENT_APPROVED' &&
        typeof rule.economicEffectKey === 'string' &&
        Array.isArray(rule.policyReferences) &&
        rule.policyReferences.includes('AP-23.02'),
    )
    .map((rule) => ({
      origin: 'IFRS17_ENGINE' as const,
      component: String(rule.economicEffectKey),
      owner: 'IFRS17_ENGINE' as const,
      effect: 'INSURANCE_MEASUREMENT' as const,
      policyCode: 'AP-23.02',
      sourceEventType: 'IFRS17_MEASUREMENT_APPROVED',
      factKind: 'IFRS17_MEASUREMENT',
      sourceMapping: insurerPremiumPostingComponents[1].sourceMapping,
      ...vectors(rule),
    }));
  if (!measurement.length)
    throw new ConflictException(
      'Complete the reviewed mapping for approved insurance measurement movements before preparing the ledger.',
    );
  return [...internal, ...measurement];
}

export function insurerPremiumPostingDraft(
  chart: FinanceChartProposal,
  chartPin: { id: string; hash: string },
  products: readonly {
    id: string;
    current_version_id: string;
    riskIds: string[];
    included: boolean;
  }[],
  previous?: Record<string, unknown>,
  includePaaLedger = false,
) {
  for (const { roleCode, type } of [
    { roleCode: 'CASH', type: 'ASSET' },
    { roleCode: 'LRC', type: 'LIABILITY' },
  ]) {
    const role = chart.roles.find((candidate) => candidate.code === roleCode);
    if (
      !role ||
      !chart.accounts.some(
        (account) =>
          account.code === role.accountCode &&
          account.type === type &&
          account.posting,
      )
    )
      throw new ConflictException(
        'Review the bank and remaining coverage liability roles before preparing premium posting.',
      );
  }
  const oldRules = Array.isArray(previous?.rules)
    ? previous.rules.filter(setupObject)
    : [];
  const ledgerRules = includePaaLedger ? insurerLedgerPostingRules(chart) : [];
  if (
    oldRules.some((old) =>
      rules.some(
        (rule) =>
          old.economicEffectKey === rule.economicEffectKey ||
          (old.sourceEvent === rule.sourceEvent && old.layer === rule.layer),
      ),
    )
  )
    throw new ConflictException(
      'The selected configuration already defines premium posting. Use its existing rules or review a replacement.',
    );
  const oldMapping = previous?.productMapping;
  const oldEntries =
    setupObject(oldMapping) && Array.isArray(oldMapping.entries)
      ? oldMapping.entries.filter(setupObject)
      : [];
  return {
    ...previous,
    schema: 'FINANCE_POSTING_RULES_V1',
    activationAuthorized: false,
    premiumTemplate: {
      version: INSURER_PREMIUM_POSTING_TEMPLATE,
      chartReleaseId: chartPin.id,
      chartReleaseHash: chartPin.hash,
    },
    rules: [...oldRules, ...rules, ...ledgerRules],
    productMapping: {
      schema: 'FINANCE_PRODUCT_MAPPING_V1',
      activationAuthorized: false,
      entries: products.map((product) => {
        const existing = oldEntries.find(
          (entry) =>
            entry.productId === product.id &&
            entry.productVersionId === product.current_version_id,
        );
        return {
          productId: product.id,
          productVersionId: product.current_version_id,
          disposition: product.included ? 'IN_SCOPE' : 'EXCLUDED',
          reason: product.included
            ? 'Included in the reviewed insurer product scope.'
            : 'Outside the reviewed insurer product scope.',
          riskIds: product.included ? product.riskIds : [],
          ruleKeys: product.included
            ? [
                ...new Set([
                  ...(Array.isArray(existing?.ruleKeys)
                    ? existing.ruleKeys
                    : []),
                  ...rules.map((rule) => rule.economicEffectKey),
                  ...ledgerRules
                    .filter((rule) => rule.layer === 'IFRS17_MEASUREMENT')
                    .map((rule) => rule.economicEffectKey),
                ]),
              ]
            : [],
        };
      }),
    },
  };
}
