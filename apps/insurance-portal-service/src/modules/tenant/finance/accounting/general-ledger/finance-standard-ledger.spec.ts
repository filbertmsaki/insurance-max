import { randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import type { FinanceChartProposal } from '../../foundation/chart-of-accounts/finance-chart.types';
import {
  standardManualLedgerContext,
  standardManualPolicyDefinitions,
  standardManualRoles,
} from '../../foundation/finance-setup/finance-standard-ledger';
import type { ActivePostingBook } from './finance-book-request';
import {
  glReadiness,
  standardManualSourceExclusions,
} from './finance-gl-release';
import { currencyContextPolicyHash } from './finance-ledger-foundation.types';
import { FinanceOperatingPostingService } from './finance-operating-posting.service';

const hash = 'a'.repeat(64);
const chart: FinanceChartProposal = {
  schema: 'FINANCE_CHART_V1',
  chartCode: 'BOOKKEEPING',
  supportedProfiles: ['GENERAL_INSURER'],
  accounts: [
    {
      code: '1000',
      name: 'Bank',
      type: 'ASSET',
      normalBalance: 'DR',
      posting: true,
      control: false,
      parentCode: null,
    },
    {
      code: '1200',
      name: 'Receivables control',
      type: 'ASSET',
      normalBalance: 'DR',
      posting: true,
      control: true,
      parentCode: null,
    },
    {
      code: '3000',
      name: 'Capital',
      type: 'EQUITY',
      normalBalance: 'CR',
      posting: true,
      control: false,
      parentCode: null,
    },
  ],
  roles: [
    ['EQUITY', '3000', 'EQUITY'],
    ['BANK', '1000', 'ASSET'],
    ['RECEIVABLE', '1200', 'ASSET'],
  ].map(([code, accountCode, accountType]) => ({
    code,
    accountCode,
    accountType: accountType as 'ASSET' | 'EQUITY',
    requiredDimensions: [],
    dependencyRefs: [],
  })),
  legacy: { mode: 'UNBOUND', reason: 'Test chart' },
};

function book(): ActivePostingBook & {
  context: ReturnType<typeof standardManualLedgerContext>;
} {
  const companyId = randomUUID();
  return {
    book_id: randomUUID(),
    company_id: companyId,
    tenant_id: randomUUID(),
    legal_entity_id: randomUUID(),
    release_id: randomUUID(),
    context_id: randomUUID(),
    context_hash: hash,
    company_type: 'INSURANCE_COMPANY',
    book_role: 'PRIMARY',
    timezone: 'Africa/Dar_es_Salaam',
    controls: {
      dimensionReleaseId: randomUUID(),
      dimensionReleaseHash: hash,
      departmentIds: [],
      costCentres: [{ code: 'FINANCE' }],
      configurationPins: [],
      paymentMethods: [],
    },
    context: standardManualLedgerContext({
      sourceCompanyId: companyId,
      effectiveFrom: '2027-01-01',
      effectiveTo: '2028-01-01',
      chartReleaseId: randomUUID(),
      chartReleaseHash: hash,
      roles: standardManualRoles(chart),
      assessmentReference: 'Company currency assessment',
      assessmentEvidenceHash: hash,
    }),
  };
}

function manager(branches: string[] = [randomUUID()], overlaps = 0) {
  return {
    query: jest.fn(async (sql: string) => {
      if (sql.includes('SELECT business_profile'))
        return [{ business_profile: 'GENERAL_INSURER' }];
      if (sql.includes("kind='ACCOUNT_ROLES'"))
        return [{ payload: { proposal: chart } }];
      if (sql.includes('SELECT payload FROM finance_configuration_releases'))
        return [{ payload: { companyMaster: { branchIds: branches } } }];
      if (sql.includes('AS overlaps')) return [{ overlaps }];
      if (sql.includes('::int unposted'))
        return [{ candidates: 0, posted: 0, unposted: 0 }];
      if (sql.includes('to_regclass')) return [{ installed: true }];
      if (sql.includes('finance_gl_deployments')) return [];
      throw new Error('Unexpected readiness query: ' + sql);
    }),
  } as unknown as EntityManager;
}

describe('standard TZS manual ledger scope', () => {
  it('keeps the exact context-bound draft policies for approved voucher roles', () => {
    const context = book().context;
    const configured = standardManualPolicyDefinitions(context, {
      documentId: randomUUID(),
      versionId: randomUUID(),
      hash,
    });
    const pinnedHash = currencyContextPolicyHash({
      ...context,
      policyPins: [{ id: randomUUID(), hash }],
    });
    expect(context.allowedComponents[0].debitRoles).toEqual(['BANK', 'EQUITY']);
    expect(configured).toHaveLength(12);
    expect(configured).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ policyCode: 'AP-04.02' }),
      ]),
    );
    expect(
      configured.every(
        (policy) => policy.configuration.currencyContextHash === pinnedHash,
      ),
    ).toBe(true);
  });

  it('enables a limited readiness path while retaining the source-exclusion list', async () => {
    const result = await glReadiness(manager(), book());
    expect(result.manualOnly).toBe(true);
    expect(result.blockers).toEqual([]);
    expect(
      Object.keys(
        standardManualSourceExclusions(
          'Reconcile source transactions separately using the approved cutover schedule.',
        ),
      ),
    ).toEqual(result.missingNative);
    expect(result.missingNative).toContain('INVOICE');
  });

  it('holds rollout if a marked context adds roles outside the reviewed manual scope', async () => {
    const broadened = book();
    broadened.context.allowedComponents[0].debitRoles.push('RECEIVABLE');
    broadened.context.allowedComponents[0].creditRoles.push('RECEIVABLE');
    const result = await glReadiness(manager(), broadened);
    expect(result.manualOnly).toBe(false);
    expect(result.blockers).toContain(
      'Review the manual journal roles against the current posting chart.',
    );
  });

  it('keeps the reviewed branch, cost-centre and overlap checks for manual rollout', async () => {
    const incomplete = book();
    incomplete.controls.costCentres = [];
    const result = await glReadiness(manager([], 1), incomplete);
    expect(result.blockers).toEqual(
      expect.arrayContaining([
        'Review at least one company branch in the dimension master.',
        'Review an operating expense cost centre.',
        'Reconcile 1 sources with both legacy and canonical accounting.',
      ]),
    );
  });

  it('holds native source posting in a manual book before trying a native mapping', async () => {
    const manual = book();
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('AS present'))
        return [{ present: true, premiums: false }];
      if (sql.includes('finance_fin01_primary')) return [manual];
      if (sql.includes('finance_operating_postings')) return [];
      if (sql.includes('to_regclass')) return [{ installed: true }];
      if (sql.includes('FROM finance_gl_deployments'))
        return [{ action: 'ENABLE', release_id: manual.release_id }];
      throw new Error('Unexpected source-posting query: ' + sql);
    });
    const posting = new FinanceOperatingPostingService(
      undefined!,
      undefined!,
      undefined!,
      undefined!,
    );
    await expect(
      posting.prepare(
        { query } as unknown as EntityManager,
        manual.company_id,
        randomUUID(),
        {
          sourceType: 'INVOICE',
          sourceId: randomUUID(),
          sourceEventId: 'invoice-1',
          currencyCode: 'TZS',
          description: 'Invoice',
          lines: [],
        },
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'FINANCE_POSTING_HELD',
        message: expect.stringContaining('supports manual vouchers'),
      },
    });
  });
});
