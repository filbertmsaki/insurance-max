import { ConflictException } from '@nestjs/common';
import {
  INSURER_PREMIUM_POSTING_TEMPLATE,
  insurerPremiumPostingRules as rules,
} from '@insurance-max/contracts';
import type { FinanceChartProposal } from '../chart-of-accounts/finance-chart.types';
import { setupObject } from './finance-setup.types';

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
    rules: [...oldRules, ...rules],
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
                ]),
              ]
            : [],
        };
      }),
    },
  };
}
