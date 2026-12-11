import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { FoundationActor } from '../../accounting/general-ledger/finance-ledger-foundation.service';
import { receivableProfile } from '../../receivables/receivable-controls/finance-receivables.types';
import { CONFIGURATION_KINDS } from '../finance-configuration/finance-configuration.types';
import {
  buildStandardFinanceConfigurations,
  type StandardFinanceConfigurationInput,
} from './finance-standard-configurations';
import { validateSetupConfiguration } from './finance-setup-configuration';
import { releaseBook } from './finance-operating-book';
import {
  STANDARD_MANUAL_LEDGER,
  standardManualLedgerContext,
} from './finance-standard-ledger';

const pin = () => ({ id: randomUUID(), hash: 'a'.repeat(64) });

function fixture(): StandardFinanceConfigurationInput & {
  products: NonNullable<StandardFinanceConfigurationInput['products']>;
} {
  return {
    companyId: randomUUID(),
    effectiveFrom: '2027-01-01',
    effectiveTo: '2028-01-01',
    sourceMap: pin(),
    products: [
      {
        productId: randomUUID(),
        productVersionId: randomUUID(),
        inScope: true,
        riskIds: [randomUUID()],
      },
      {
        productId: randomUUID(),
        productVersionId: randomUUID(),
        inScope: false,
        riskIds: [randomUUID()],
      },
    ],
    branchIds: [],
    tax: { catalogue: 'PRODUCT_TAX_RULES', ruleIds: [randomUUID()] },
    currencyAssessment: {
      ...pin(),
      answers: {
        functionalCurrency: 'TZS',
        presentationCurrencies: ['TZS'],
        transactionCurrencies: ['TZS'],
        currencyScales: { TZS: 2 },
        rateSources: ['NO_FX'],
        maximumRateAgeDays: 0,
        roundingMode: 'REJECT_IMBALANCED',
      },
    },
    approval: { roleCode: 'FINANCE_REVIEWER', requiredCheckers: 1 },
    manualPosting: {
      component: 'MANUAL',
      policyCode: 'AP-04.02',
      debitRoles: ['BANK'],
      creditRoles: ['CAPITAL'],
    },
  };
}

describe('Standard bookkeeping configuration drafts', () => {
  it('defers product mappings for manual bookkeeping while holding source posting', () => {
    const input = { ...fixture(), products: undefined };
    expect(() => buildStandardFinanceConfigurations(input)).toThrow(
      /active company products/,
    );
    const configs = buildStandardFinanceConfigurations({
      ...input,
      tax: undefined,
    });
    expect(
      configs.find((config) => config.kind === 'POSTING_RULES')?.payload,
    ).toMatchObject({
      rules: [{ sourceEvent: 'MANUAL', enabled: false }],
    });
    expect(
      configs.find((config) => config.kind === 'POSTING_RULES')?.payload,
    ).not.toHaveProperty('productMapping');
    expect(
      configs.find((config) => config.kind === 'DIMENSIONS')?.payload,
    ).toMatchObject({ companyMaster: { productIds: [] } });
  });

  it('prepares held controls and exactly one disabled manual posting rule without a source cash account', () => {
    const input = fixture();
    const configs = buildStandardFinanceConfigurations({
      ...input,
      tax: undefined,
    });
    const configuration = (kind: string) =>
      configs.find((entry) => entry.kind === kind)!;
    expect(configs).toHaveLength(CONFIGURATION_KINDS.length - 2);
    expect(
      configs.every(
        (entry) =>
          entry.effectiveFrom === input.effectiveFrom &&
          entry.effectiveTo === input.effectiveTo,
      ),
    ).toBe(true);
    expect(configuration('POSTING_RULES').payload).toMatchObject({
      activationAuthorized: false,
      rules: [
        expect.objectContaining({
          economicEffectKey: 'MANUAL',
          enabled: false,
          financialPosting: true,
          policyReferences: ['AP-04.02'],
        }),
      ],
      productMapping: {
        entries: [
          {
            productId: input.products[0].productId,
            productVersionId: input.products[0].productVersionId,
            riskIds: input.products[0].riskIds,
            disposition: 'IN_SCOPE',
            ruleKeys: ['MANUAL'],
          },
          { disposition: 'EXCLUDED', riskIds: [], ruleKeys: [] },
        ],
      },
    });
    expect(configuration('CURRENCY_RULES').payload).toMatchObject({
      ...input.currencyAssessment.answers,
      assessmentReference: `${input.currencyAssessment.id}/${input.currencyAssessment.hash}`,
    });
    const deferredTax = configuration('TAX_RULES');
    expect(deferredTax.payload).toMatchObject({
      sourceTaxCatalogue: 'MANUAL_BOOKKEEPING_ONLY',
      sourceTaxRuleIds: [],
      calculationOwner: 'SOURCE_POSTING_DISABLED',
      missingBreakdownTreatment: 'BLOCK_POSTING',
    });
    expect(deferredTax.payload).not.toHaveProperty('sourceRuleSnapshot');
    expect(deferredTax.payload).not.toHaveProperty('sourceRuleHash');
    expect(() =>
      validateSetupConfiguration({
        ...deferredTax,
        payload: { ...deferredTax.payload, sourceTaxRuleIds: [randomUUID()] },
      }),
    ).toThrow();
    expect(() =>
      validateSetupConfiguration({
        ...deferredTax,
        payload: {
          ...deferredTax.payload,
          calculationOwner: 'EXISTING_SOURCE_TAX_ENGINE',
        },
      }),
    ).toThrow();
    const receivables = configuration('RECEIVABLE_CONTROLS');
    expect(
      receivableProfile(receivables.payload, receivables.dependencyRefs),
    ).toMatchObject({
      cashAccounts: [],
      recognition: 'HELD_INACTIVE',
      scope: 'MANUAL_BOOKKEEPING_ONLY',
    });
    const { scope: _scope, ...withoutManualScope } = receivables.payload!;
    expect(() =>
      receivableProfile(withoutManualScope, receivables.dependencyRefs),
    ).toThrow();
    expect(() =>
      receivableProfile(
        {
          ...receivables.payload,
          cashAccounts: [
            {
              sourceAccountId: randomUUID(),
              sourceCompanyId: input.companyId,
              currency: 'TZS',
              decimalScale: 2,
            },
          ],
        },
        receivables.dependencyRefs,
      ),
    ).toThrow();
  });

  it('pins a reference route only after both reviewed inputs are supplied', () => {
    const input = fixture();
    const routing = { sourceAssociation: pin(), eventContract: pin() };
    const configs = buildStandardFinanceConfigurations({ ...input, routing });
    expect(configs.map((entry) => entry.kind).sort()).toEqual(
      CONFIGURATION_KINDS.filter((kind) => kind !== 'ACCOUNT_ROLES').sort(),
    );
    expect(
      configs.find((entry) => entry.kind === 'EVENT_ROUTES')?.payload,
    ).toMatchObject({
      sourceMapId: input.sourceMap.id,
      sourceMapHash: input.sourceMap.hash,
      contractId: routing.eventContract.id,
      contractHash: routing.eventContract.hash,
      sourceAssociationId: routing.sourceAssociation.id,
      sourceAssociationHash: routing.sourceAssociation.hash,
    });
  });

  it('requires valid explicit tax selections when supplied and a TZS-only assessment', () => {
    const input = fixture();
    expect(() =>
      buildStandardFinanceConfigurations({
        ...input,
        tax: { catalogue: 'PRODUCT_TAX_RULES', ruleIds: [] },
      }),
    ).toThrow(/company tax rules/);
    expect(() =>
      buildStandardFinanceConfigurations({
        ...input,
        currencyAssessment: {
          ...input.currencyAssessment,
          answers: {
            ...input.currencyAssessment.answers,
            transactionCurrencies: ['TZS', 'USD'],
          },
        },
      }),
    ).toThrow(/TZS-only/);
  });

  it.each(['IFRS', 'OPERATIONAL_BRIDGE'] as const)(
    'prevents activating %s with deferred source taxes and an invalid manual release or rehearsal',
    async (basis) => {
      const input = fixture();
      const chart = {
        chartReleaseId: randomUUID(),
        chartReleaseHash: pin().hash,
      };
      const openingEvidence = pin().hash;
      const actor: FoundationActor = {
        kind: 'USER',
        tenantId: randomUUID(),
        subjectId: randomUUID(),
        naturalPersonId: randomUUID(),
        sourceCompanyId: input.companyId,
      };
      const context = {
        ...standardManualLedgerContext({
          sourceCompanyId: input.companyId,
          effectiveFrom: input.effectiveFrom,
          effectiveTo: input.effectiveTo,
          ...chart,
          roles: ['BANK', 'CAPITAL'],
          assessmentReference: 'TZS currency assessment',
          assessmentEvidenceHash: pin().hash,
        }),
        basis,
      };
      const row = (step: string, answers: Record<string, unknown>) => ({
        id: randomUUID(),
        step,
        subject_hash: pin().hash,
        subject: { input: { answers } },
      });
      const query = jest
        .fn()
        .mockResolvedValueOnce([
          {
            maker_subject_id: randomUUID(),
            maker_natural_person_id: randomUUID(),
            payload: {
              sourceReconciliationHash: openingEvidence,
              acceptanceId: randomUUID(),
              acceptanceHash: pin().hash,
              contextHash: pin().hash,
            },
          },
        ])
        .mockResolvedValueOnce([{ payload: context }])
        .mockResolvedValueOnce(
          buildStandardFinanceConfigurations({ ...input, tax: undefined }),
        )
        .mockResolvedValueOnce([
          {
            business_profile: 'GENERAL_INSURER',
            jurisdiction_code: 'TZ',
            company_type: 'INSURANCE_COMPANY',
          },
        ]);
      await expect(
        releaseBook(
          { query } as unknown as EntityManager,
          actor,
          [actor.tenantId, randomUUID(), randomUUID()],
          randomUUID(),
          [
            row('G04-03', {
              ...input.currencyAssessment.answers,
              bookRole: 'PRIMARY',
              accountingBasis: basis,
            }),
            row('G04-04', {}),
            row('G04-05', { populationEvidenceHash: openingEvidence }),
            row('G04-06', chart),
            row('G04-07', {
              standardPackage: STANDARD_MANUAL_LEDGER,
              configurationPins: [pin()],
            }),
            row('G04-08', { policyDecisions: [] }),
            row('G04-09', {
              environment: 'ISOLATED_VALIDATION_LEDGER',
              standardPackage: STANDARD_MANUAL_LEDGER,
              reviewedRehearsalId: randomUUID(),
              reviewedRehearsalHash: pin().hash,
            }),
          ],
          {},
        ),
      ).rejects.toThrow(/exact approved TZS manual bookkeeping release/);
      expect(query).toHaveBeenCalledTimes(4);
      expect(query.mock.calls.some(([sql]) => sql.includes('INSERT'))).toBe(
        false,
      );
    },
  );
});
