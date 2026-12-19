import { randomUUID } from 'node:crypto';
import {
  FINANCE_DOCUMENT_TYPES,
  INSURER_PREMIUM_POSTING_TEMPLATE,
  insurerPremiumPostingComponents,
} from '@insurance-max/contracts';
import type { DataSource } from 'typeorm';
import { isDisposableTestDatabase } from './test-database';
import type { FinanceCompanySession } from './finance-new-company-session';
import {
  currencyContextPolicyHash,
  FOUNDATION_CHECKS,
} from '../../src/modules/tenant/finance/accounting/general-ledger/finance-ledger-foundation.types';

export async function approveTestBook(
  session: FinanceCompanySession,
  options: {
    profile: string;
    assetsOnly?: boolean;
    cashOnly?: boolean;
    cyclesOnly?: boolean;
    planningOnly?: boolean;
    reportingOnly?: boolean;
    includePriorMonth?: boolean;
    operatingJourneys?: boolean;
    additionalPreparers?: string[];
    singleUserReview?: boolean;
    usePremiumPostingTemplate?: boolean;
    useGuidedPremiumContext?: boolean;
    withoutAttachments?: boolean;
  },
) {
  const {
    db,
    call,
    company,
    customer,
    maker,
    checker,
    deputy,
    poster,
    today,
    until,
    document,
  } = session;
  const {
    profile,
    assetsOnly,
    cashOnly,
    cyclesOnly,
    planningOnly,
    reportingOnly,
    operatingJourneys,
    singleUserReview,
    usePremiumPostingTemplate,
    withoutAttachments,
  } = options;
  const insurer = profile === 'INSURER',
    basis = insurer ? 'IFRS' : 'STATUTORY';
  const monthStart = today.slice(0, 7) + '-01';
  const previousMonth = (start: string) =>
    new Date(Date.parse(start + 'T00:00:00Z') - 86400000)
      .toISOString()
      .slice(0, 7) + '-01';
  const priorMonth = previousMonth(monthStart);
  const since =
    !insurer && !cyclesOnly && !options.includePriorMonth
      ? today
      : cyclesOnly
        ? previousMonth(priorMonth)
        : priorMonth;
  const reason = 'Company finance workflow acceptance',
    evidenceHash = document.hash;
  if (!operatingJourneys)
    expect(await call(checker, 'foundation/scopes')).toEqual([]);
  const onboarding = {
    bookCode: 'PRIMARY',
    businessProfile: profile,
    preparerUserId: maker,
    approvalRole: 'FINANCE_REVIEWER',
    singleUserReview,
    limits: {
      TZS: reportingOnly ? '10000000000' : '25000000',
      USD: '100000',
    },
    validUntil: until,
    authorityReference: 'Board appointment 4',
    additionalPreparerUserIds: options.additionalPreparers ?? [],
    additionalCheckerUserIds: singleUserReview
      ? []
      : planningOnly
        ? [deputy, poster]
        : [deputy],
  };
  if (!singleUserReview) await call(maker, 'setup/onboarding', onboarding, 403);
  const book = await call(checker, 'setup/onboarding', onboarding);
  await call(checker, 'setup/onboarding', onboarding, 409);
  const scope = {
    legalEntityId: book.legalEntityId,
    bookId: book.bookId,
  };
  const query = new URLSearchParams(scope).toString();
  const read = () => call(checker, 'setup?' + query);
  const post = (
    user: string,
    path: string,
    body: Record<string, any> = {},
    status?: number,
  ) => call(user, path, { scope, reason, ...body }, status);
  const feeInput = {
    insurer_company_id: company,
    customer_id: customer,
    invoice_type: 'FEE',
    currency: 'TZS',
    items: [
      {
        item_type: 'FEE',
        item_name: 'Service',
        quantity: 1,
        unit_amount: 100,
        total_amount: 100,
      },
    ],
  };
  await expect(
    db.query('SELECT finance_fin01_primary($1)', [company]),
  ).rejects.toMatchObject({ code: 'P0101' });
  expect(await call(maker, 'manual-invoice/options')).toEqual({
    ready: false,
  });
  if (!singleUserReview)
    await call(deputy, 'manual-invoice/customers?search=C1', undefined, 403);
  const held = await call(maker, 'invoices', feeInput, 409);
  expect(held.error.code).toBe('FINANCE_SETUP_REQUIRED');
  expect(
    await db.query(
      'SELECT id FROM invoices WHERE company_id=$1 AND customer_id=$2',
      [company, customer],
    ),
  ).toHaveLength(0);
  const overview = await read();
  const people = overview.inventory.people;
  if (insurer && singleUserReview) {
    expect(overview.appointments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          permission: 'PREPARE_CONFIG',
          reference: onboarding.authorityReference,
        }),
        expect.objectContaining({
          permission: 'REVIEW_CONFIG',
          reference: onboarding.authorityReference,
        }),
      ]),
    );
  }
  const pins: { id: string; hash: string }[] = [],
    configs: { id: string; hash: string }[] = [];
  const step = async (
    code: string,
    answers: Record<string, any>,
    purposes = ['BOARD_DECISION'],
  ) => {
    const body = {
      step: code,
      version: 1,
      purpose: 'COMPANY_SETUP',
      effectiveFrom: since,
      effectiveTo: until,
      answers,
      dependencies: pins,
      evidence: withoutAttachments
        ? []
        : purposes.map((purpose) => ({ ...document, purpose })),
    };
    const submitWithDraft = code === 'G04-01';
    if (submitWithDraft && singleUserReview) {
      const preview = await call(maker, 'setup/preview', {
        scope,
        input: { ...body, evidence: [] },
      });
      expect(preview.issues).toEqual([]);
      expect(
        await call(maker, 'setup/preview', { scope, input: body }),
      ).toEqual({
        issues: [],
      });
      expect((await read()).steps[0].latest).toBeNull();
    }
    const row = await post(maker, 'setup/versions', {
      input: body,
      ...(submitWithDraft
        ? { submitReason: 'Submit company details for review.' }
        : {}),
    });
    const path = 'setup/versions/' + row.id;
    if (submitWithDraft) expect(row.state).toBe('SUBMITTED');
    else await post(maker, path + '/submit', { subjectHash: row.subjectHash });
    if (code === 'G04-01' && !singleUserReview)
      await post(
        maker,
        path + '/review',
        { subjectHash: row.subjectHash, decision: 'REVIEW_INACTIVE' },
        403,
      );
    await post(checker, path + '/review', {
      subjectHash: row.subjectHash,
      decision: 'REVIEW_INACTIVE',
    });
    const pin = { id: row.id, hash: row.subjectHash };
    pins.push(pin);
    return pin;
  };
  const config = async (
    kind: string,
    payload?: any,
    extra: Record<string, any> = {},
  ) => {
    const input = {
      kind,
      key: kind,
      version: 1,
      effectiveFrom: since,
      effectiveTo: until,
      dependencyRefs: Array.from(
        { length: 15 },
        (_, i) => 'DEC-' + String(i + 1).padStart(2, '0'),
      ),
      payload,
      ...extra,
    };
    const row = await post(maker, 'setup/configurations', { input });
    const pin = { id: row.id, hash: row.release_hash };
    await post(maker, 'setup/configurations/' + row.id + '/submit', {
      subjectHash: pin.hash,
    });
    await post(checker, 'setup/configurations/' + row.id + '/review', {
      subjectHash: pin.hash,
      decision: 'REVIEW_INACTIVE',
    });
    configs.push(pin);
    return pin;
  };
  const prepareControls = async (
    section: 'dimensions' | 'controls' | 'routing',
    settings: Record<string, unknown> = {},
  ) => {
    const path = 'setup/configurations/insurer-controls';
    const rows: { id: string; release_hash: string }[] = await post(
      maker,
      path,
      { section, ...settings },
    );
    expect(await post(maker, path, { section, ...settings })).toEqual(rows);
    const items = rows.map((row) => ({ id: row.id, hash: row.release_hash }));
    await post(maker, 'setup/configurations/setup-decisions', {
      items,
      action: 'SUBMIT',
    });
    await post(checker, 'setup/configurations/setup-decisions', {
      items,
      action: 'REVIEW_INACTIVE',
    });
    configs.push(...items);
    return items;
  };
  const products: {
    id: string;
    version: string;
    risks: string[];
    included: boolean;
  }[] = [];
  let taxId: string | undefined;
  if (insurer) {
    const [cat] = await db.query(
      "INSERT INTO insurance_categories(company_id,code,name) VALUES($1,'FIN_QA','Finance acceptance') RETURNING id",
      [company],
    );
    for (const [code, name] of [
      ['PROP', 'Property'],
      ...(reportingOnly && !operatingJourneys ? [['MAR', 'Marine']] : []),
    ]) {
      const [prod] = await db.query(
        "INSERT INTO insurance_products(company_id,category_id,product_code,product_name,lifecycle_status) VALUES($1,$2,$3,$4,'ACTIVE') RETURNING id",
        [company, cat.id, code, name],
      );
      const [v] = await db.query(
        "INSERT INTO insurance_product_versions(company_id,product_id,version_number,status,product_name,business_line,effective_from,effective_to,definition_hash) VALUES($1,$2,1,'PUBLISHED',$3,'GENERAL',$4,$5,$6) RETURNING id",
        [company, prod.id, name, since, until, evidenceHash],
      );
      await db.query(
        'UPDATE insurance_products SET current_version_id=$1 WHERE id=$2',
        [v.id, prod.id],
      );
      products.push({ id: prod.id, version: v.id, risks: [], included: true });
    }
    if (operatingJourneys) {
      const catalogue: {
        id: string;
        version: string;
        code: string;
        risks: string[];
      }[] = await db.query(
        `SELECT p.id,p.product_code code,p.current_version_id version,
                ARRAY(SELECT r.id FROM insurance_risks r WHERE r.company_id=$1 AND r.product_id::text=p.id::text
                      AND r.is_active AND r.lifecycle_status='ACTIVE' AND r.deleted_at IS NULL ORDER BY r.id) risks
         FROM insurance_products p WHERE p.company_id=$1 AND p.is_active AND p.deleted_at IS NULL AND p.lifecycle_status='ACTIVE' ORDER BY p.id`,
        [company],
      );
      for (const row of catalogue.filter(
        (row) => !products.some((p) => p.id === row.id),
      )) {
        products.push({ ...row, included: row.code === 'SP014001000000' });
      }
    }
    const [tax] = await db.query(
      "INSERT INTO taxes(company_id,tax_code,tax_name,tax_rate,is_active) VALUES($1,'TST','Fixture tax',0,true) RETURNING id",
      [company],
    );
    taxId = tax.id;
  }
  const product = products[0],
    productIds = products.filter((p) => p.included).map((p) => p.id);
  await step(
    'G04-01',
    {
      jurisdictionCode: 'TZ',
      productIds,
      noOwnProducts: !product,
      legalScopeReason: product
        ? 'Licensed general insurance product.'
        : 'Licensed broker with no own products.',
    },
    ['LICENCE', 'TIN', 'REGISTRATION', 'ASSOCIATION', 'TIRA_MAINTENANCE'],
  );
  await step('G04-02', {
    preparerBindingId: people.find((p: any) => p.source_user_id === maker)
      .binding_id,
    reviewerBindingId: people.find((p: any) => p.source_user_id === checker)
      .binding_id,
    appointmentReference: 'Board appointment 4',
    segregationOfDuties: reason,
  });
  const currencies = {
    functionalCurrency: 'TZS',
    transactionCurrencies: ['TZS', 'USD'],
    presentationCurrencies: reportingOnly ? ['TZS', 'USD'] : ['TZS'],
    currencyScales: { TZS: 2, USD: 2 },
    maximumRateAgeDays: 1,
    rateSources: ['BANK'],
    roundingMode: 'REJECT_IMBALANCED',
  };
  const assessment = await step('G04-03', {
    ...currencies,
    bookRole: 'PRIMARY',
    accountingBasis: basis,
    functionalCurrencyRationale: reason,
  });
  const closingYear = !!cyclesOnly;
  const priorEnd = new Date(Date.parse(monthStart + 'T00:00:00Z') - 86400000);
  const leapEnd = priorEnd.toISOString().slice(5, 10) === '02-29';
  const calendarUntil = closingYear
    ? new Date(
        Date.UTC(
          priorEnd.getUTCFullYear() + (leapEnd ? 4 : 1),
          priorEnd.getUTCMonth(),
          priorEnd.getUTCDate() + 1,
        ),
      )
        .toISOString()
        .slice(0, 10)
    : until;
  const yearEnd = new Date(Date.parse(calendarUntil + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(5, 10);
  const tomorrow = new Date(Date.parse(today + 'T00:00:00Z') + 86400000)
    .toISOString()
    .slice(0, 10);
  await step('G04-04', {
    calendarCode: 'FIRST',
    fiscalYearEnd: yearEnd,
    timezone: 'Africa/Dar_es_Salaam',
    closeProcedure: reason,
    reopeningProcedure: reason,
    periods: [
      ...(closingYear
        ? [{ code: 'PRECEDING', from: since, to: priorMonth }]
        : []),
      ...(since < monthStart
        ? [
            {
              code: 'PREVIOUS',
              from: closingYear ? priorMonth : since,
              to: monthStart,
            },
          ]
        : []),
      ...(since < monthStart && monthStart < today
        ? [{ code: 'CURRENT', from: monthStart, to: today }]
        : []),
      { code: 'FIRST', from: today, to: tomorrow },
      {
        code: 'YEAR-END-ADJ',
        kind: 'ADJUSTMENT',
        from: today,
        to: tomorrow,
      },
      { code: 'NEXT', from: tomorrow, to: calendarUntil },
    ],
  });
  const map = await post(maker, 'setup/source-maps', {
    input: {
      version: 1,
      legalRole: profile,
      effectiveFrom: since,
      effectiveTo: until,
    },
  });
  await post(checker, 'setup/source-maps/' + map.map.id + '/read-mandate', {
    subjectHash: map.hash,
  });
  await step('G04-05', {
    sourceMapIds: [map.map.id],
    cutoffDate: since,
    ...(withoutAttachments ? {} : { populationEvidenceHash: evidenceHash }),
    reconciliationProcedure: reason,
  });
  const branches = await db.query(
    "INSERT INTO branches(company_id,name,code,status) VALUES($1,'Ledger HQ','GLHQ','active'),($1,'Ledger Coast','GLCOAST','active') RETURNING id",
    [company],
  );
  if (operatingJourneys) {
    const seededBranches = await db.query(
      "SELECT id FROM branches WHERE company_id=$1 AND status='active' AND deleted_at IS NULL AND NOT(id=ANY($2::uuid[])) ORDER BY id",
      [company, branches.map((b: { id: string }) => b.id)],
    );
    branches.push(...seededBranches);
  }
  const accounts = [
    ...(cyclesOnly
      ? [
          ['212001', 'Output tax', 'LIABILITY'],
          ['113991', 'Recoverable input tax', 'ASSET'],
        ]
      : []),
    ...(reportingOnly
      ? [
          ['510001', 'Insurance service costs', 'EXPENSE'],
          ['510002', 'Reinsurance expense', 'EXPENSE'],
          ['412001', 'Investment income', 'INCOME'],
          ['612001', 'Insurance finance expense', 'EXPENSE'],
          ['710001', 'Income tax expense', 'EXPENSE'],
          ['312001', 'Retained earnings', 'EQUITY'],
        ]
      : []),
    ...(cashOnly
      ? [
          ['112004', 'Claims Settlement', 'ASSET'],
          ['112003', 'USD Bank Account', 'ASSET'],
          ['112002', 'NMB Operations', 'ASSET'],
          ['112005', 'Mobile operator wallet', 'ASSET'],
        ]
      : []),
    ['1100', 'Cash', 'ASSET'],
    ['1200', 'Receivables', 'ASSET'],
    ['4100', 'Fees', 'INCOME'],
    ['611004', 'Internet Expense', 'EXPENSE'],
    ['112001', 'CRDB Bank TZS', 'ASSET'],
    ['213001', 'Accrued Expenses', 'LIABILITY'],
    ['114001', 'Prepaid Expenses', 'ASSET'],
    ['113900', 'Branch Clearing', 'ASSET'],
    ['511003', 'Claim Recoveries', 'EXPENSE'],
    ['113003', 'Reinsurance receivables', 'ASSET'],
    ['112009', 'Deposits in transit', 'ASSET'],
    ['121002', 'Computer Equipment', 'ASSET'],
    ['211001', 'Trade Payables', 'LIABILITY'],
    ...(assetsOnly
      ? [
          ['121010', 'Asset cost', 'ASSET'],
          ['119010', 'Asset clearing', 'ASSET'],
          ['129010', 'Accumulated depreciation', 'ASSET'],
          ['611010', 'Depreciation expense', 'EXPENSE'],
          ['129011', 'Accumulated impairment', 'ASSET'],
          ['611011', 'Asset loss', 'EXPENSE'],
          ['412010', 'Asset gain', 'INCOME'],
          ['313001', 'Asset revaluation surplus', 'EQUITY'],
          ['312001', 'Retained earnings', 'EQUITY'],
          ['222010', 'Lease liability', 'LIABILITY'],
          ['611012', 'Lease interest', 'EXPENSE'],
          ['211010', 'Asset purchase offset', 'LIABILITY'],
          ['121011', 'Improved equipment', 'ASSET'],
        ]
      : []),
    ...(insurer
      ? [
          ['221001', 'Insurance contract liabilities', 'LIABILITY'],
          ['411001', 'Insurance revenue', 'INCOME'],
        ]
      : []),
  ];
  const roleCodes = [
    ...(cyclesOnly ? ['VAT_OUTPUT', 'VAT_INPUT'] : []),
    ...(reportingOnly
      ? [
          'SERVICE_COST',
          'REINS_COST',
          'INVEST_INCOME',
          'INS_FINANCE',
          'TAX_COST',
          'RETAINED',
        ]
      : []),
    ...(cashOnly ? ['CLAIMS_BANK', 'USD_BANK', 'NMB', 'WALLET'] : []),
    'CASH',
    'AR',
    'FEES',
    'INTERNET',
    'CRDB',
    'ACCRUED',
    'PREPAID',
    'CLEARING',
    'CLAIM_RECOVERY',
    'CEDED_RECEIVABLE',
    'TRANSIT',
    'COMPUTERS',
    'TRADE_AP',
    ...(assetsOnly
      ? [
          'FA_COST',
          'FA_CLEAR',
          'FA_ACC',
          'FA_EXP',
          'FA_IMPAIR',
          'FA_LOSS',
          'FA_GAIN',
          'FA_SURPLUS',
          'FA_RETAINED',
          'FA_LEASE',
          'FA_INTEREST',
          'FA_OFFSET',
          'FA_IMPROVED',
        ]
      : []),
    ...(insurer ? ['LRC', 'INSURANCE_REVENUE'] : []),
  ];
  const legacyAccounts: { id: string }[] = operatingJourneys
    ? await db.query('SELECT id FROM finance_accounts WHERE company_id=$1', [
        company,
      ])
    : [];
  const chart = await config('ACCOUNT_ROLES', {
    schema: 'FINANCE_CHART_V1',
    chartCode: 'TZ',
    supportedProfiles: [profile],
    accounts: accounts.map(([code, name, type]) => ({
      code,
      name,
      type,
      normalBalance: ['129010', '129011'].includes(code)
        ? 'CR'
        : ['ASSET', 'EXPENSE'].includes(type)
          ? 'DR'
          : 'CR',
      posting: true,
      control: false,
      parentCode: null,
    })),
    roles: accounts.map(([accountCode, , accountType], i) => ({
      accountCode,
      accountType,
      code: roleCodes[i],
      requiredDimensions: ['CURRENCY'],
      dependencyRefs: ['DEC-05', 'DEC-15'],
    })),
    legacy: {
      mode: 'SCOPED_INVENTORY',
      sourceMapId: map.map.id,
      dispositions: legacyAccounts.map(({ id }) => ({
        sourceAccountId: id,
        state: 'HELD',
        roleCode: null,
        reason:
          'Historical account retained. New postings use the approved chart.',
      })),
      emptyInventoryReason: legacyAccounts.length
        ? null
        : 'New company with no legacy accounts.',
    },
  });
  const [itDepartment, operationsDepartment] = await db.query(
    "INSERT INTO departments(company_id,code,name) VALUES($1,'FINQA_IT','Information Technology'),($1,'FINQA_OPS','Operations') RETURNING id",
    [company],
  );
  const dim = usePremiumPostingTemplate
    ? (await prepareControls('dimensions'))[0]
    : await config('DIMENSIONS', {
        schema: 'FINANCE_DIMENSIONS_V1',
        companyMaster: {
          schema: 'FINANCE_COMPANY_DIMENSION_MASTER_V1',
          branchIds: branches.map((x: { id: string }) => x.id),
          productIds,
        },
        activationAuthorized: false,
        definitions: ['TENANT', 'LEGAL_ENTITY', 'BOOK'].map((code) => ({
          code,
          label: code,
          valueType: 'ID',
          required: true,
          source: 'Company scope',
        })),
      });
  await step('G04-06', {
    chartReleaseId: chart.id,
    chartReleaseHash: chart.hash,
    dimensionReleaseId: dim.id,
    dimensionReleaseHash: dim.hash,
    mappingReview: reason,
    businessDimensionsReviewed: true,
    departmentIds: [itDepartment.id, operationsDepartment.id],
    costCentres: [
      { code: 'HQ', name: 'Head office' },
      { code: 'EAST', name: 'Eastern region' },
      { code: 'WEST', name: 'Western region' },
      { code: 'NORTH', name: 'Northern region' },
    ],
  });
  const components = [
    ['INVOICE_ISSUED', 'INVOICE', 'AR', 'FEES'],
    ['RECEIPT_POSTED', 'RECEIPT', 'CASH', 'AR'],
    ['INVOICE_WRITTEN_OFF', 'INVOICE_WRITE_OFF', 'INTERNET', 'AR'],
    ['REFUND_PAID', 'REFUND', 'AR', 'CASH'],
    ['COMMISSION_ACCRUED', 'COMMISSION_ACCRUAL', 'INTERNET', 'ACCRUED'],
    ['COMMISSION_PAYMENT_PAID', 'COMMISSION_PAYMENT', 'ACCRUED', 'CASH'],
    ['CLAIM_DISBURSEMENT_PAID', 'CLAIM_DISBURSEMENT', 'ACCRUED', 'CASH'],
    [
      'RECOVERY_RECEIPT_RECORDED',
      'CLAIM_RECOVERY_RECEIPT',
      'CASH',
      'CLAIM_RECOVERY',
    ],
    [
      'REINSURANCE_SETTLEMENT_PAID',
      'REINSURANCE_SETTLEMENT',
      'ACCRUED',
      'CASH',
    ],
  ];
  const signedComponents = cyclesOnly
    ? [
        ['FINANCE_ACCRETION', 'INS_FINANCE', 'LRC'],
        ['CLAIM_INCURRED', 'SERVICE_COST', 'ACCRUED'],
        ['CEDED_CLAIM', 'CEDED_RECEIVABLE', 'REINS_COST'],
        ['CEDED_PREMIUM', 'REINS_COST', 'TRADE_AP'],
        ['ASSUMED_PREMIUM', 'CEDED_RECEIVABLE', 'LRC'],
      ]
    : [];
  const glKinds = [
    'MANUAL',
    'RECURRING',
    'ACCRUAL',
    'ACCRUAL_SETTLEMENT',
    'PREPAYMENT',
    'PREPAYMENT_RELEASE',
    'INTERBRANCH',
    'ALLOCATION',
    'REVALUATION',
  ];
  const posting = await config('POSTING_RULES', {
    schema: 'FINANCE_POSTING_RULES_V1',
    activationAuthorized: false,
    productMapping: {
      schema: 'FINANCE_PRODUCT_MAPPING_V1',
      activationAuthorized: false,
      entries: products.map((p) => ({
        productId: p.id,
        productVersionId: p.version,
        disposition: p.included ? 'IN_SCOPE' : 'EXCLUDED',
        reason: p.included
          ? reason
          : 'Outside the motor underwriting acceptance case.',
        riskIds: p.included ? p.risks : [],
        ruleKeys: p.included
          ? [
              ...(usePremiumPostingTemplate ? [] : ['PREMIUM_MEMO']),
              'PAA_RELEASE',
              ...signedComponents.map(([component]) => component),
            ]
          : [],
      })),
    },
    rules: [
      ...(insurer
        ? [
            ...(!usePremiumPostingTemplate
              ? [
                  {
                    sourceEvent: 'INVOICE_ISSUED',
                    economicEffectKey: 'PREMIUM_MEMO',
                    layer: 'BILLING_MEMORANDUM',
                    postingAuthority: 'FINANCE',
                    enabled: false,
                    financialPosting: false,
                    policyReferences: ['AP-07.01'],
                    unresolvedDecisions: [],
                  },
                  {
                    sourceEvent: 'PREMIUM_RECEIPT_POSTED',
                    economicEffectKey: 'PREMIUM_COLLECTION',
                    layer: 'OPERATIONAL',
                    postingAuthority: 'FINANCE',
                    enabled: false,
                    financialPosting: true,
                    policyReferences: ['AP-08.01'],
                    unresolvedDecisions: [],
                    debitRoles: [
                      'CASH',
                      ...(cyclesOnly || operatingJourneys ? ['CRDB'] : []),
                    ],
                    creditRoles: ['LRC'],
                  },
                ]
              : []),
            {
              sourceEvent: 'IFRS17_MEASUREMENT_APPROVED',
              economicEffectKey: 'PAA_RELEASE',
              layer: 'IFRS17_MEASUREMENT',
              measurementSource: 'IFRS17_ENGINE',
              postingAuthority: 'FINANCE',
              enabled: false,
              financialPosting: true,
              policyReferences: ['AP-23.02'],
              unresolvedDecisions: [],
              debitRoles: ['LRC'],
              creditRoles: ['INSURANCE_REVENUE'],
            },
            ...signedComponents.map(([economicEffectKey, debit, credit]) => ({
              sourceEvent: 'IFRS17_MEASUREMENT_APPROVED',
              economicEffectKey,
              layer: 'IFRS17_MEASUREMENT',
              measurementSource: 'IFRS17_ENGINE',
              postingAuthority: 'FINANCE',
              enabled: false,
              financialPosting: true,
              policyReferences: ['AP-23.02'],
              unresolvedDecisions: [],
              debitRoles: [debit],
              creditRoles: [credit],
            })),
          ]
        : []),
      ...components.map(([sourceEvent, economicEffectKey, dr, cr]) => ({
        sourceEvent,
        economicEffectKey,
        layer: 'OPERATIONAL',
        postingAuthority: 'FINANCE',
        enabled: false,
        financialPosting: true,
        policyReferences: ['AP-08.01'],
        unresolvedDecisions: [],
        debitRoles:
          operatingJourneys && economicEffectKey === 'REFUND'
            ? [dr, 'LRC']
            : cashOnly && economicEffectKey === 'RECEIPT'
              ? [dr, 'WALLET']
              : economicEffectKey === 'REINSURANCE_SETTLEMENT'
                ? [dr, 'CASH', ...(cyclesOnly ? ['CRDB'] : [])]
                : [dr],
        creditRoles:
          operatingJourneys &&
          ['REFUND', 'CLAIM_DISBURSEMENT'].includes(economicEffectKey)
            ? [cr, 'CRDB']
            : economicEffectKey === 'REINSURANCE_SETTLEMENT'
              ? [cr, 'CEDED_RECEIVABLE']
              : [cr],
      })),
      ...glKinds.map((kind) => ({
        sourceEvent: kind,
        economicEffectKey: kind,
        layer: 'OPERATIONAL',
        postingAuthority: 'FINANCE',
        enabled: false,
        financialPosting: true,
        policyReferences: ['AP-04.02'],
        unresolvedDecisions: [],
        debitRoles: roleCodes,
        creditRoles: roleCodes,
      })),
    ],
  });
  if (usePremiumPostingTemplate) {
    const path = 'setup/configurations/insurer-premium-template';
    const request = options.useGuidedPremiumContext
      ? { scope, includePaaLedger: true }
      : { scope, previous: posting };
    const draft = await call(maker, path, request);
    expect(await call(maker, path, request)).toEqual(draft);
    const draftPath = 'setup/configurations/' + draft.id;
    const prepared = await call(
      maker,
      draftPath + '?' + query + '&subjectHash=' + draft.release_hash,
    );
    expect(prepared).toMatchObject({
      state: 'DRAFT',
      payload: {
        activationAuthorized: false,
        premiumTemplate: {
          version: INSURER_PREMIUM_POSTING_TEMPLATE,
          chartReleaseId: chart.id,
          chartReleaseHash: chart.hash,
          ...(!options.useGuidedPremiumContext && { copiedFrom: posting }),
        },
        rules: expect.arrayContaining([
          expect.objectContaining({
            economicEffectKey: 'PREMIUM_MEMO',
            enabled: false,
            financialPosting: false,
          }),
          expect.objectContaining({
            economicEffectKey: 'PREMIUM_COLLECTION',
            enabled: false,
            financialPosting: true,
          }),
          expect.objectContaining({ economicEffectKey: 'PAA_RELEASE' }),
        ]),
      },
    });
    await post(maker, draftPath + '/submit', {
      subjectHash: draft.release_hash,
    });
    await post(checker, draftPath + '/review', {
      subjectHash: draft.release_hash,
      decision: 'REVIEW_INACTIVE',
    });
    expect(await call(maker, path, request)).toEqual(draft);
    expect(
      await call(
        maker,
        'setup/configurations/' +
          posting.id +
          '?' +
          query +
          '&subjectHash=' +
          posting.hash,
      ),
    ).toMatchObject({ state: 'REVIEWED_INACTIVE' });
    configs[configs.indexOf(posting)] = {
      id: draft.id,
      hash: draft.release_hash,
    };
  }
  if (usePremiumPostingTemplate) {
    await prepareControls('controls', {
      taxCatalogue: 'LEGACY_TAXES',
      taxIds: [taxId],
      role: 'FINANCE_REVIEWER',
      reviewers: singleUserReview ? 1 : 2,
    });
    await prepareControls('routing');
  } else {
    await config('CURRENCY_RULES', {
      schema: 'FINANCE_CURRENCY_RULES_V1',
      activationAuthorized: false,
      ...currencies,
      assessmentReference: assessment.id + '/' + assessment.hash,
      fxOwnership: 'ONE_OWNER_PER_EXPOSURE',
    });
    await config('TAX_RULES', {
      schema: 'FINANCE_TAX_RULES_V1',
      activationAuthorized: false,
      sourceTaxCatalogue: product ? 'LEGACY_TAXES' : 'NO_SOURCE_TAX_RULES',
      applicabilityReason: reason,
      calculationOwner: 'EXISTING_SOURCE_TAX_ENGINE',
      missingBreakdownTreatment: 'BLOCK_POSTING',
      preserveCustomerPayable: true,
      sourceTaxRuleIds: taxId ? [taxId] : [],
    });
    const assoc = await config('SOURCE_ASSOCIATIONS', undefined, {
      sourceMapIds: [map.map.id],
    });
    await config('APPROVAL_RULES', {
      schema: 'FINANCE_APPROVAL_PROFILE_V1',
      purpose: 'JOURNAL_CANDIDATE_ONLY',
      roleCode: 'FINANCE_REVIEWER',
      requiredCheckers: singleUserReview ? 1 : 2,
      ttlSeconds: 86400,
    });
    const contract = await config('EVENT_CONTRACTS', {
      schema: 'FINANCE_EVENT_CONTRACT_V1',
      purpose: 'SOURCE_FACT_REFERENCE',
      eventType: 'source.policy.terms-snapshotted.v1',
      schemaVersion: '1.0.0',
      producerId: 'INSURANCE_PORTAL_FINANCE',
      sourceSystem: 'INSURANCE_PORTAL_FINANCE',
      aggregateType: 'POLICY',
      factKind: 'POLICY_TERMS',
      codec: 'SOURCE_SNAPSHOT_REFERENCE_V1',
    });
    await config('EVENT_ROUTES', {
      schema: 'FINANCE_EVENT_ROUTE_V1',
      contractId: contract.id,
      contractHash: contract.hash,
      sourceAssociationId: assoc.id,
      sourceAssociationHash: assoc.hash,
      sourceMapId: map.map.id,
      sourceMapHash: map.hash,
    });
    await config('INTEGRATION_RULES', {
      schema: 'FINANCE_INTEGRATION_RULES_V1',
      purpose: 'INACTIVE_REFERENCE_ONLY',
      handler: 'HOLD_REFERENCE_V1',
      leaseSeconds: 30,
      maxAttempts: 3,
      retryDelaySeconds: 0,
      consumerId: 'REFERENCE_CONSUMER',
    });
    await config('EXCEPTION_RULES', {
      schema: 'FINANCE_EXCEPTION_RULES_V1',
      purpose: 'INACTIVE_REFERENCE_ONLY',
      replayTtlSeconds: 300,
      additionalAttempts: 1,
      maxReplaysPerItem: 2,
      proposedOwnerDueSeconds: null,
      proposedEscalationSeconds: null,
    });
    await config('QUOTATION_BILLING_RULES', {
      schema: 'FINANCE_QUOTATION_BILLING_RULES_V1',
      purpose: 'MEMORANDUM_ONLY',
      recognition: 'HELD_INACTIVE',
      maxLines: 10,
    });
    await config('RECEIVABLE_CONTROLS', {
      schema: 'FINANCE_RECEIVABLE_CONTROLS_V1',
      purpose: 'INACTIVE_CONTROLS_ONLY',
      recognition: 'HELD_INACTIVE',
      cashAccounts: [
        {
          sourceAccountId: randomUUID(),
          sourceCompanyId: company,
          currency: 'TZS',
          decimalScale: 2,
        },
      ],
      ageingBands: [30, 60, 90],
    });
  }
  await step(
    'G04-07',
    {
      configurationPins: configs,
      consumerVerification: reason,
      numbering: FINANCE_DOCUMENT_TYPES.map((documentType, i) => ({
        documentType,
        prefix: 'D' + i,
        width: 4,
        reset: 'YEAR',
      })),
      paymentTerms: [
        ...['CUSTOMER', 'SUPPLIER'].map((party) => ({
          party,
          code: party,
          label: party,
          days: party === 'SUPPLIER' ? 30 : 15,
          isDefault: true,
        })),
        ...[0, 30, 60, 90, 120].map((days) => ({
          party: 'CUSTOMER',
          code: days ? 'NET' + days : 'DUE_NOW',
          label: 'Due in ' + days + ' days',
          days,
          isDefault: false,
        })),
      ],
      paymentMethods: [
        ...(operatingJourneys
          ? [
              {
                method: 'EFT',
                direction: 'OUTGOING',
                accountCode: '112001',
                referenceRequired: true,
              },
              {
                method: 'MOBILE_MONEY',
                direction: 'INCOMING',
                accountCode: '1100',
                referenceRequired: true,
              },
            ]
          : []),
        ...(cashOnly
          ? [
              {
                method: 'EFT',
                direction: 'OUTGOING',
                accountCode: '112002',
                referenceRequired: true,
              },
              {
                method: 'MOBILE_MONEY',
                direction: 'INCOMING',
                accountCode: '112005',
                referenceRequired: true,
              },
            ]
          : []),
        {
          method: 'CASH',
          direction: 'BOTH',
          accountCode: '1100',
          referenceRequired: false,
        },
        {
          method: 'BANK_TRANSFER',
          direction: operatingJourneys
            ? 'BOTH'
            : cyclesOnly
              ? 'INCOMING'
              : 'OUTGOING',
          accountCode: '112001',
          referenceRequired: true,
        },
      ],
      approvalLimits: [
        'REFUND',
        'COMMISSION_PAYMENT',
        'COMMISSION_ACCRUAL',
        'RECONCILIATION',
        'CLAIM_PAYMENT',
        'REINSURANCE_SETTLEMENT',
      ].flatMap((action) =>
        (operatingJourneys && action === 'CLAIM_PAYMENT'
          ? ['TZS', 'USD']
          : ['TZS']
        ).map((currency) => ({
          action,
          currency,
          role:
            operatingJourneys && action === 'CLAIM_PAYMENT'
              ? 'CLAIMS_MANAGER'
              : insurer
                ? 'INSURANCE_ADMIN'
                : 'BROKER_ADMIN',
          maximum: operatingJourneys ? '1000000000' : '10000',
        })),
      ),
    },
    ['TAX_APPLICABILITY'],
  );
  let ctx: any = {
    schema: 'FINANCE_CURRENCY_CONTEXT_V1',
    version: 1,
    sourceCompanyId: company,
    basis,
    functionalCurrency: 'TZS',
    presentationCurrencies: currencies.presentationCurrencies,
    currencyScales: { TZS: 2, USD: 2 },
    effectiveFrom: since,
    effectiveTo: until,
    rateSources: ['BANK'],
    maxRateAgeDays: 1,
    roundingMode: 'REJECT_IMBALANCED',
    chartReleaseId: chart.id,
    chartReleaseHash: chart.hash,
    policyPins: [],
    unresolvedDecisions: [],
    assessmentReference: reason,
    assessmentEvidenceHash: evidenceHash,
    allowedComponents: components.map(
      ([sourceEventType, component, dr, cr]) => ({
        origin: 'INSURANCE_PORTAL_FINANCE',
        component,
        factKind: component,
        sourceEventType,
        owner: 'FINANCE',
        policyCode: 'AP-08.01',
        effect: ['INVOICE', 'INVOICE_WRITE_OFF', 'COMMISSION_ACCRUAL'].includes(
          component,
        )
          ? 'ORDINARY'
          : 'CASH',
        debitRoles:
          operatingJourneys && component === 'REFUND'
            ? [dr, 'LRC']
            : cashOnly && component === 'RECEIPT'
              ? [dr, 'WALLET']
              : component === 'REINSURANCE_SETTLEMENT'
                ? [dr, 'CASH', ...(cyclesOnly ? ['CRDB'] : [])]
                : [dr],
        creditRoles:
          operatingJourneys &&
          ['REFUND', 'CLAIM_DISBURSEMENT'].includes(component)
            ? [cr, 'CRDB']
            : component === 'REINSURANCE_SETTLEMENT'
              ? [cr, 'CEDED_RECEIVABLE']
              : [cr],
        sourceMapping: {
          amountPath: '/amount',
          currencyPath: '/currency',
          datePath: '/transactionDate',
          companyPath: '/companyId',
          aggregatePath: '/sourceId',
        },
      }),
    ),
  };
  if (insurer)
    ctx.allowedComponents.push(
      ...insurerPremiumPostingComponents.map((component) => ({
        ...component,
        debitRoles: [
          ...component.debitRoles,
          ...(component.effect === 'CASH' && (cyclesOnly || operatingJourneys)
            ? ['CRDB']
            : []),
        ],
        creditRoles: [...component.creditRoles],
      })),
      {
        ...ctx.allowedComponents[0],
        origin: 'IFRS17_ENGINE',
        component: 'PAA_RELEASE',
        effect: 'INSURANCE_MEASUREMENT',
        owner: 'IFRS17_ENGINE',
        policyCode: 'AP-23.02',
        factKind: 'IFRS17_MEASUREMENT',
        sourceEventType: 'IFRS17_MEASUREMENT_APPROVED',
        debitRoles: ['LRC'],
        creditRoles: ['INSURANCE_REVENUE'],
      },
      ...signedComponents.map(([component, debit, credit]) => ({
        ...ctx.allowedComponents[0],
        origin: 'IFRS17_ENGINE',
        component,
        effect: 'INSURANCE_MEASUREMENT',
        owner: 'IFRS17_ENGINE',
        policyCode: 'AP-23.02',
        factKind: 'IFRS17_MEASUREMENT',
        sourceEventType: 'IFRS17_MEASUREMENT_APPROVED',
        debitRoles: [debit],
        creditRoles: [credit],
      })),
    );
  for (const component of glKinds) {
    ctx.allowedComponents.push({
      origin: 'FIN02_GL',
      component,
      owner: 'FINANCE',
      effect: 'ORDINARY',
      policyCode: 'AP-04.02',
      sourceEventType: null,
      factKind: null,
      sourceMapping: null,
      debitRoles: roleCodes,
      creditRoles: roleCodes,
    });
  }
  const guided = usePremiumPostingTemplate
    ? await call(maker, 'setup/premium-ledger-plan?' + query)
    : undefined;
  if (guided) {
    expect(guided).toMatchObject({
      context: {
        functionalCurrency: 'TZS',
        allowedComponents: expect.arrayContaining([
          expect.objectContaining({ component: 'PREMIUM_MEMO' }),
          expect.objectContaining({ component: 'PREMIUM_COLLECTION' }),
        ]),
      },
      required: expect.arrayContaining(['AP-07.01', 'AP-08.01']),
      policies: [],
    });
  }
  if (options.useGuidedPremiumContext) ctx = guided.context;
  const policies = new Map<string, { id: string; hash: string }>();
  const requiredPolicies: string[] = options.useGuidedPremiumContext
    ? guided.required
    : [
        'AP-01.01',
        'AP-02.01',
        'AP-03.01',
        'AP-04.01',
        'AP-04.02',
        'AP-05.01',
        'AP-06.01',
        'AP-06.02',
        'AP-33.01',
        'AP-20.01',
        'AP-20.04',
        'AP-31.01',
        'AP-32.01',
        'AP-08.01',
        ...(insurer ? ['AP-07.01', 'AP-23.02'] : []),
      ];
  for (const policyCode of requiredPolicies) {
    const definition = {
      schema: 'FINANCE_POLICY_V1',
      policyCode,
      version: 1,
      profile,
      description: reason,
      treatment: reason,
      accountingLayer:
        policyCode === 'AP-23.02'
          ? 'IFRS17_MEASUREMENT'
          : policyCode === 'AP-07.01'
            ? 'OPERATIONAL'
            : 'CONTROL',
      effectiveFrom: since,
      effectiveTo: until,
      configuration: {
        currencyContextHash: options.useGuidedPremiumContext
          ? guided.contextHash
          : currencyContextPolicyHash(ctx),
        businessProfile: profile,
      },
      decisionReferences: [],
      unresolvedDecisions: [],
      dependencyPolicyHashes: [],
      evidenceReferences: withoutAttachments
        ? []
        : [
            'document:' +
              document.documentId +
              ':' +
              document.id +
              ':' +
              evidenceHash,
          ],
    };
    const p = await call(maker, 'setup/policies', {
      scope,
      definition,
    });
    const pin = { id: p.id, hash: p.definitionHash };
    policies.set(policyCode, pin);
    ctx.policyPins.push(pin);
    await post(maker, 'setup/policies/' + p.id + '/configure', {
      subjectHash: pin.hash,
      ...(withoutAttachments ? {} : { evidenceHash }),
    });
    for (const action of ['VALIDATE', 'APPROVE'])
      await post(checker, 'setup/policies/' + p.id + '/inactive-decisions', {
        subjectHash: pin.hash,
        ...(withoutAttachments ? {} : { evidenceHash }),
        action,
      });
  }
  const deferred = (a: { id: string }) => ({
    id: a.id,
    reason,
    disposition: 'DEFERRED',
  });
  await step('G04-08', {
    decisionSelections: overview.catalog.decisions.map(deferred),
    policyDecisions: overview.catalog.policies.map((x: { id: string }) => {
      const p = policies.get(x.id);
      return p
        ? {
            id: x.id,
            reason,
            disposition: 'PROPOSED_TREATMENT',
            selection: reason,
            policyVersionId: p.id,
            policyVersionHash: p.hash,
          }
        : deferred(x);
    }),
  });
  const ledgerDoc = async (path: string, input: any) => {
    const d = await post(maker, 'foundation/' + path, {
      input,
      ...(path === 'openings' ? {} : { version: 1 }),
    });
    await post(checker, 'foundation/documents/' + d.id + '/reviews', {
      subjectHash: d.subjectHash,
      evidenceHash: withoutAttachments ? d.subjectHash : evidenceHash,
      decision: 'REVIEWED',
    });
    return d;
  };
  const context = await ledgerDoc('currency-contexts', ctx),
    contextPin = {
      contextId: context.id,
      contextHash: context.subjectHash,
    };
  const openingInput = {
    ...contextPin,
    date: since,
    balances: accounts.map(([accountCode]) => ({
      accountCode,
      signedBalance:
        closingYear && accountCode === '1100'
          ? '300'
          : closingYear && accountCode === '4100'
            ? '-300'
            : reportingOnly
              ? '0'
              : cashOnly && accountCode === '112004'
                ? '155000000'
                : cashOnly && accountCode === '213001'
                  ? '-155000000'
                  : insurer && accountCode === '121010'
                    ? '1000'
                    : insurer && accountCode === '129010'
                      ? '-200'
                      : insurer && accountCode === '211010'
                        ? '-800'
                        : insurer && accountCode === '1200'
                          ? '150000'
                          : insurer && accountCode === '113900'
                            ? '-150000'
                            : insurer && accountCode === '121002'
                              ? '6000'
                              : insurer && accountCode === '211001'
                                ? '-6000'
                                : '0',
    })),
    sourceReference: reason,
    ...(withoutAttachments ? {} : { sourceEvidenceHash: evidenceHash }),
    explicitZeroReason:
      (insurer && !reportingOnly) || cashOnly || closingYear
        ? null
        : 'New company with no historic balances.',
  };
  await post(checker, 'foundation/periods', {
    input: {
      code: 'VALIDATION',
      mode: 'VALIDATION',
      from: since,
      to: until,
    },
    evidenceHash: withoutAttachments ? context.subjectHash : evidenceHash,
  });
  const val = await ledgerDoc('openings', {
    ...openingInput,
    mode: 'VALIDATION',
  });
  const openingSourceHash = withoutAttachments
    ? (
        await call(
          checker,
          'foundation/documents/' +
            val.id +
            '?' +
            query +
            '&subjectHash=' +
            val.subjectHash,
        )
      ).payload.sourceEvidenceHash
    : evidenceHash;
  await step('G04-09', {
    environment: 'ISOLATED_COPY',
    result: 'PASS',
    checksPassed: 9,
    paidInvoicesUnchanged: true,
    existingAccessUnchanged: true,
    policyActivations: 0,
    bookActivations: 0,
    sourceFinancialWrites: 0,
    ...(withoutAttachments
      ? { reviewedOpeningId: val.id, reviewedOpeningHash: val.subjectHash }
      : { reconciliationEvidenceHash: evidenceHash }),
  });
  const final = await step('G04-10', {
    acceptedScope: 'INACTIVE_SETUP_REVIEW',
    activationAuthorized: false,
    completionStatement: reason,
    remainingRestrictions: 'Independent book release required.',
  });
  const accept = await ledgerDoc('acceptances', {
    ...contextPin,
    openingId: val.id,
    openingHash: val.subjectHash,
    from: since,
    to: until,
    checks: FOUNDATION_CHECKS.map((code) => ({
      code,
      evidenceHash: withoutAttachments ? val.subjectHash : evidenceHash,
      reference: reason,
    })),
    compatibilityEvidenceHash: withoutAttachments
      ? val.subjectHash
      : evidenceHash,
    historicalProtectionHash: openingSourceHash,
    scopeReference: reason,
  });
  // Date the insurer's cutover at the start of the prior month. Move the
  // book clock back to the session date before exercising the scheduler.
  const queryDatabase = db.query.bind(db);
  const cutoverClock =
    insurer || cyclesOnly || options.includePriorMonth
      ? jest
          .spyOn(db, 'query')
          .mockImplementation((sql, parameters, runner) =>
            sql === 'SELECT statement_timestamp()::date::text today'
              ? queryDatabase('SELECT $1::date::text today', [since], runner)
              : queryDatabase(sql, parameters, runner),
          )
      : undefined;
  const opening = await ledgerDoc('openings', {
    ...openingInput,
    mode: 'LIVE',
  });
  const release = await post(maker, 'foundation/releases', {
    version: 1,
    input: {
      ...contextPin,
      acceptanceId: accept.id,
      acceptanceHash: accept.subjectHash,
      activeFrom: since,
      activeTo: until,
      sourceReconciliationHash: openingSourceHash,
      openingId: opening.id,
      openingHash: opening.subjectHash,
      historicalProtectionHash: openingSourceHash,
      authorityReference: reason,
    },
  });
  cutoverClock?.mockRestore();
  await post(checker, 'foundation/releases/' + release.id + '/approval', {
    subjectHash: release.subjectHash,
    evidenceHash: withoutAttachments ? release.subjectHash : evidenceHash,
  });
  const activate = () =>
    post(checker, 'setup/operating/activate', {
      setupId: final.id,
      setupHash: final.hash,
      releaseId: release.id,
      releaseHash: release.subjectHash,
    });
  if (!insurer && !assetsOnly && !reportingOnly && !cashOnly) {
    const race = await Promise.allSettled([activate(), activate()]);
    expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(race.find((r) => r.status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({
        message: expect.stringContaining('409'),
      }),
    });
    const [unique] = await db.query(
      "SELECT count(*)::int n FROM finance_operating_setups WHERE company_id=$1 AND book_role='PRIMARY' AND withdrawn_at IS NULL",
      [company],
    );
    expect(unique.n).toBe(1);
  } else await activate();
  for (const p of policies.values())
    await post(checker, 'foundation/policies/' + p.id + '/decisions', {
      action: 'ACTIVATE',
      subjectHash: p.hash,
      evidenceHash: accept.subjectHash,
    });
  await post(checker, 'foundation/releases/' + release.id + '/deployments', {
    subjectHash: release.subjectHash,
    action: 'ENABLE',
  });

  return {
    monthStart,
    since,
    scope,
    query,
    post,
    feeInput,
    tomorrow,
    branches,
    itDepartment,
    contextPin,
    opening,
  };
}

/** Approve the seeded insurer through the same book review used by the new-company acceptance suite. */
export async function approveOperationalInsurer(
  db: DataSource,
  company: string,
  additionalPreparers: string[],
) {
  const [database] = await db.query('SELECT current_database() name');
  if (
    process.env.NODE_ENV !== 'test' ||
    !isDisposableTestDatabase(database.name)
  )
    throw Error(
      'Operating insurer fixtures require a disposable acceptance database.',
    );
  // Load lazily because the finance fixtures depend on each other.
  const { financeSession } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('./finance-new-company-session') as typeof import('./finance-new-company-session');
  const session = await financeSession(db, true, false, false, company);
  try {
    const book = await approveTestBook(session, {
      profile: 'INSURER',
      reportingOnly: true,
      operatingJourneys: true,
      additionalPreparers,
    });
    const { call, maker, checker, document } = session;
    const { post, query } = book;
    const rate = await post(maker, 'foundation/exchange-rates', {
      version: 1,
      input: {
        ...book.contextPin,
        transactionCurrency: 'USD',
        rate: '2600',
        rateDate: session.today,
        validTo: session.until,
        source: 'BANK',
        sourceReference: 'Approved test closing rate',
        evidenceHash: document.hash,
      },
    });
    await post(checker, 'foundation/documents/' + rate.id + '/reviews', {
      subjectHash: rate.subjectHash,
      evidenceHash: document.hash,
      decision: 'REVIEWED',
    });
    const policy = await post(maker, 'customer-accounts', {
      input: {
        kind: 'POLICY',
        reference: 'Issue approved customer credit',
        date: book.since,
        currency: 'TZS',
        requestKey: 'operating-credit',
        evidence: document,
        requireProfile: false,
        roles: {
          ar: 'AR',
          income: 'FEES',
          advance: 'ACCRUED',
          tax: 'TRADE_AP',
          bank: 'CRDB',
          allowance: 'PREPAID',
          expense: 'INTERNET',
          premiumCash: 'LRC',
        },
        lossRates: ['2', '5', '10', '25', '50'],
        reminderDays: [],
      },
    });
    await post(checker, 'customer-accounts/' + policy.id + '/approve', {});
    const { readiness } = await call(checker, 'foundation/gl?' + query);
    expect(readiness.blockers).toEqual([]);
    await post(checker, 'foundation/gl/deployments', {
      input: {
        action: 'ENABLE',
        releaseId: readiness.releaseId,
        previousSequence: null,
        evidence: document,
        excludedSources: Object.fromEntries(
          readiness.missingNative.map((source: string) => [
            source,
            'Outside the approved acceptance scenario.',
          ]),
        ),
      },
    });
    async function approveNative(source: string, type: string) {
      const [pending] = await db.query(
        `SELECT c.id,c.subject_hash hash,j.id journal FROM finance_operating_postings o
        JOIN finance_journal_candidates c ON c.id=o.candidate_id LEFT JOIN finance_foundation_journals j ON j.candidate_id=c.id AND j.mode='LIVE'
        WHERE o.book_id=$1 AND o.source_id=$2 AND o.source_type=$3`,
        [book.scope.bookId, source, type],
      );
      if (!pending) throw Error('Missing ' + type + ' posting for ' + source);
      if (pending.journal) return pending.journal as string;
      const path = 'foundation/operating-postings/' + pending.id + '/approve';
      await post(session.deputy, path, { subjectHash: pending.hash });
      return (await post(session.checker, path, { subjectHash: pending.hash }))
        .journalId as string;
    }
    return { ...book, session, approveNative };
  } catch (err) {
    await session.app.close();
    throw err;
  }
}
