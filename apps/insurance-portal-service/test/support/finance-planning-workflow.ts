import type { FinanceBrowserJourney } from './finance-browser-fixture';
import { FinancePlanningAuditStates1800900000000 } from '../../src/database/migrations/1800900000000-FinancePlanningAuditStates';
import { companyEvidence } from './finance-new-company-session';
import { randomUUID } from 'node:crypto';
import { FinanceBudgetAndAssuranceControls1800800000000 } from '../../src/database/migrations/1800800000000-FinanceBudgetAndAssuranceControls';
import { fixtureBank } from './finance-bank-observation-fixture';
import { AssuranceMonitorJob } from '../../src/modules/tenant/finance/planning/assurance-monitor.job';
import { RetentionService } from '../../src/modules/shared/retention/retention.service';
import { DataRetentionPolicy } from '../../src/modules/shared/retention/entities/data-retention-policy.entity';
import { LegalHold } from '../../src/modules/shared/retention/entities/legal-hold.entity';
import { DateTime } from 'luxon';
import { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import type { INestApplication } from '@nestjs/common';
import { RegulatoryCalendarService } from '../../src/modules/tenant/regulatory-compliance/services/regulatory-calendar.service';
import { RegulatoryDueDateService } from '../../src/modules/tenant/regulatory-compliance/services/regulatory-due-date.service';
import { Company } from '../../src/modules/platform/companies/entities/company.entity';
import { CompanyRegulatoryProfile } from '../../src/modules/tenant/regulatory-compliance/entities/company-regulatory-profile.entity';
import { RegulatoryAuthorityProfile } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-authority-profile.entity';
import { RegulatoryObligationDefinition } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-obligation-definition.entity';
import { RegulatoryObligationInstance } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-obligation-instance.entity';
import { RegulatoryReturn } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-return.entity';
import { RegulatoryReturnSubmission } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-return-submission.entity';
import { RegulatoryLevyAssessment } from '../../src/modules/tenant/regulatory-compliance/entities/regulatory-levy-assessment.entity';
import type { exerciseTradePayables } from './finance-trade-payables-workflow';
type Fixture = Parameters<typeof exerciseTradePayables>[0] & {
  app: INestApplication;
  query: string;
  poster: string;
  auditor: string;
  browserJourney: FinanceBrowserJourney;
  otherBranch: string;
  branchPost: (
    branch: string,
    path: string,
    body: unknown,
    status?: number,
    reviewer?: string,
  ) => Promise<any>;
  branchRead: (
    branch: string,
    path: string,
    status?: number,
    reviewer?: string,
  ) => Promise<any>;
};
export async function exercisePlanning(f: Fixture) {
  const {
    post,
    call,
    db,
    maker,
    checker,
    deputy,
    poster,
    today,
    query,
    scope,
    document,
    department,
    branch,
    company,
  } = f;
  const start = today.slice(0, 4) + '-01-01',
    year = Number(start.slice(0, 4)),
    slot = Number(today.slice(5, 7)) - 1;
  const path = (value: string) => 'planning/' + value;
  const prepare = (kind: string, title: string, body: any, date = today) =>
    post(maker, path('documents'), {
      input: { requestKey: randomUUID(), kind, title, body, day: date },
    });
  const submit = (d: any) => post(maker, path('documents/' + d.id + '/submit'));
  const review = (d: any, who = checker, status?: number) =>
    post(
      who,
      path('documents/' + d.id + '/review'),
      {
        input: {
          hash: d.digest,
          decision: 'APPROVED',
          reason: 'Reviewed source documentation',
        },
      },
      status,
    );
  const approve = async (
    kind: string,
    title: string,
    body: any,
    date = today,
  ) => {
    const d = await prepare(kind, title, body, date);
    await submit(d);
    return review(d);
  };
  const work = () => call(checker, 'planning?' + query),
    workspace = () => call(checker, 'planning?area=assurance&' + query);
  const dates = (n: number) =>
    Array.from({ length: 12 }, (_, i) => (i === slot ? String(n) : '0'));
  const cycle = await approve(
    'CYCLE',
    'Annual finance pilot',
    { warning: 80, critical: 90, control: 'ANNUAL', coverage: 'SELECTED' },
    start,
  );
  const dim = { BRANCH: branch, DEPARTMENT: department, COST_CENTRE: 'HQ' };
  const samples = [
    ['Computers', '121002', 'COMPUTERS', 50, 35],
    ['Licenses', '510001', 'SERVICE_COST', 30, 25],
    ['Internet', '611004', 'INTERNET', 24, 20],
    ['Servers', '114001', 'PREPAID', 40, 30],
    ['Maintenance', '612001', 'INS_FINANCE', 15, 12],
    ['Training', '710001', 'TAX_COST', 10, 4],
  ] as const;
  const lines = samples.map(([name, account, , allocated]) => ({
    label: name,
    account,
    category:
      account === '121002' || account === '114001' ? 'CAPITAL' : 'OPERATING',
    dimensions: { DEPARTMENT: department },
    months: dates(allocated * 1000000),
  }));
  const operatingType = await approve('TYPE', 'Departmental operating budget', {
    code: 'DEPT_OPEX',
    category: 'OPERATING',
    description: 'Annual operating plan',
  });
  const template = await approve('TEMPLATE', 'IT planning template', { lines });
  const budget = await prepare('BUDGET', 'IT department', {
    cycle: cycle.id,
    template: template.id,
  });
  await submit(budget);
  await review(budget, maker, 403);
  expect((await work()).budgets).toHaveLength(0);
  await review(budget);
  async function postGL(candidate: string) {
    const [r] = await db.query(
      'SELECT subject_hash FROM finance_journal_candidates WHERE id=$1',
      [candidate],
    );
    const route = 'foundation/operating-postings/' + candidate + '/approve',
      body = { subjectHash: r.subject_hash };
    await post(deputy, route, body);
    const [a, b] = await Promise.all([
      post(checker, route, body),
      post(checker, route, body),
    ]);
    expect(a.journalId).toBe(b.journalId);
    return a.journalId;
  }
  const voucher = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'IT sample actuals',
      description: 'Posted IT costs',
      date: today,
      currency: 'TZS',
      evidence: document,
      lines: [
        ...samples.map(([, , role, , actual]) => ({
          role,
          debit: String(actual * 1000000),
          credit: '0',
          dimensions: dim,
        })),
        { role: 'CRDB', debit: '0', credit: '126000000', dimensions: dim },
      ],
    },
  });
  await postGL(voucher.id);
  const figures = async () => {
    const rows = (await work()).budgets;
    const totals = (k: string) =>
      rows.reduce((n: number, r: any) => n + Number(r[k]), 0);
    return {
      actual: totals('actual'),
      available: totals('available'),
      committed: totals('committed'),
      rows,
    };
  };
  const initial = await figures();
  expect(initial).toMatchObject({
    actual: 126000000,
    available: 43000000,
    committed: 0,
  });
  expect(initial.rows.filter((r: any) => r.warning === 'WARNING')).toHaveLength(
    3,
  );
  const computer = initial.rows.find((r: any) => r.label === 'Computers'),
    internet = initial.rows.find((r: any) => r.label === 'Internet');
  const spending = (w: any) =>
    [...w.budgets, ...w.unbudgetedActuals]
      .filter((r) => r.cycle === cycle.id && r.category !== 'REVENUE')
      .reduce((total, r) => total + Number(r.actual), 0);
  const beforeOffPlan = spending(await work());
  const extra = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'Unbudgeted expense',
      description: 'Company expense outside approved allocations',
      date: today,
      currency: 'TZS',
      evidence: document,
      lines: [
        { role: 'REINS_COST', debit: '1000000', credit: '0', dimensions: dim },
        { role: 'CRDB', debit: '0', credit: '1000000', dimensions: dim },
      ],
    },
  });
  const extraJournal = await postGL(extra.id);
  const [extraLeg] = await db.query(
    'SELECT functional_debit::int AS amount FROM finance_foundation_lines WHERE journal_id=$1 AND account_code=$2',
    [extraJournal, '510002'],
  );
  const afterOffPlan = await work();
  expect(spending(afterOffPlan) - beforeOffPlan).toBe(extraLeg.amount);
  expect(extraLeg.amount).toBe(1000000);
  expect(afterOffPlan.unbudgetedActuals).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        account: '510002',
        allocated: '0',
        actual: '1000000',
        variance: '-1000000',
        dimensions: dim,
      }),
    ]),
  );
  expect(
    (await f.branchRead(f.otherBranch, 'planning?' + query)).unbudgetedActuals,
  ).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ account: '510002', dimensions: dim }),
    ]),
  );
  const dashboardPath =
    'financial-reporting/dashboard?' +
    query +
    '&from=' +
    today +
    '&to=' +
    today;
  const oversight = await call(checker, dashboardPath);
  const monthlyPath =
    'planning?' +
    query +
    '&' +
    new URLSearchParams({ asOf: today, branch, currency: 'TZS' }).toString();
  const datedActuals = await call(checker, monthlyPath);
  const selectedOverview = await call(
    checker,
    dashboardPath + '&branch=' + branch + '&currency=TZS',
  );
  expect([...datedActuals.budgets, ...datedActuals.unbudgetedActuals]).toEqual(
    selectedOverview.budget,
  );
  expect(
    (await f.branchRead(f.otherBranch, monthlyPath)).unbudgetedActuals,
  ).toEqual([]);
  expect(oversight.budget).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        account: '510002',
        unbudgeted: true,
        actual: '1000000',
        warning: 'OVER',
      }),
    ]),
  );
  expect((await f.branchRead(f.otherBranch, dashboardPath)).budget).not.toEqual(
    expect.arrayContaining([
      expect.objectContaining({ account: '510002', dimensions: dim }),
    ]),
  );
  const undo = await post(
    maker,
    'foundation/gl/journals/' + extraJournal + '/reverse',
    {
      input: {
        reference: 'Reverse unbudgeted expense',
        description: 'Cancel test expense',
        date: today,
        evidence: document,
      },
    },
  );
  await postGL(undo.id);
  expect(spending(await work())).toBe(beforeOffPlan);
  const ap = async (
    kind: string,
    reference: string,
    details: any,
    supplierId?: string,
    date = today,
  ) => {
    const doc = await post(maker, 'payables', {
      input: {
        kind,
        reference,
        details,
        date,
        dimensions: dim,
        currency: 'TZS',
        evidence: document,
        requestKey: randomUUID(),
        supplierId,
      },
    });
    return post(checker, 'payables/' + doc.id + '/review', {
      decision: 'APPROVE',
      reason: 'Checked evidence',
    });
  };
  await ap('SETTINGS', 'AP', {
    payableRole: 'TRADE_AP',
    employeePayableRole: 'TRADE_AP',
    advanceRole: 'PREPAID',
    imprestRole: 'CLEARING',
    vatRole: 'AR',
    withholdingRole: 'ACCRUED',
    discountRole: 'FEES',
    bankRole: 'CASH',
    taxRules: [
      {
        supplierClass: 'STANDARD',
        transactionClass: 'GOODS',
        vatBps: 0,
        withholdingBps: 0,
      },
    ],
  });
  const cat = await ap('CATEGORY', 'IT', { name: 'IT', matchOrder: true });
  const vendor = await ap('SUPPLIER', 'SUP-IT', {
    name: 'IT supplier',
    categoryId: cat.id,
    tin: 'TEST-IT',
    address: 'Dar',
    email: 'it@example.invalid',
    taxClass: 'STANDARD',
  });
  const item = {
    item: 'LAPTOP',
    role: 'COMPUTERS',
    description: 'Laptop',
    quantity: '10',
    unitPrice: '1000000',
    transactionClass: 'GOODS',
  };
  const pre = await approve('REQUEST', 'Approved procurement request', {
    line: computer.id,
    amount: '10000000',
    reason: 'Replacement laptops',
  });
  const order = await ap(
    'ORDER',
    'PO-IT',
    { description: 'Computers', budgetRequestId: pre.id, lines: [item] },
    vendor.id,
  );
  expect(await figures()).toMatchObject({
    actual: 126000000,
    available: 33000000,
    committed: 10000000,
  });
  expect(
    await call(
      checker,
      'planning/lines/' +
        computer.id +
        '/preview?' +
        query +
        '&date=' +
        today +
        '&amount=6000000',
    ),
  ).toMatchObject({
    available: '5000000',
    balanceAfter: '-1000000',
    shortfall: '1000000',
    decision: 'OVERRIDE_REQUIRED',
  });
  const excessive = await prepare('REQUEST', 'New computers', {
    line: computer.id,
    amount: '35000000',
    reason: 'Purchase request',
  });
  await submit(excessive);
  expect(JSON.stringify(await review(excessive, checker, 409))).toContain(
    '-2000000',
  );
  await ap(
    'RECEIPT',
    'DEL-IT',
    {
      description: 'Partial delivery',
      orderId: order.id,
      lines: [{ item: 'LAPTOP', quantity: '4' }],
    },
    vendor.id,
  );
  const bill = await ap(
    'BILL',
    'INV-IT',
    {
      description: 'Partial invoice',
      orderId: order.id,
      lines: [{ ...item, quantity: '4' }],
    },
    vendor.id,
  );
  const candidate = await post(maker, 'payables/' + bill.id + '/post');
  await postGL(candidate.candidate_id);
  expect(await figures()).toMatchObject({
    actual: 130000000,
    available: 33000000,
    committed: 6000000,
  });
  const reverse = await ap(
    'REVERSAL',
    'VOID-IT',
    { description: 'Supplier invoice correction', originalId: bill.id },
    vendor.id,
  );
  const reversed = await post(maker, 'payables/' + reverse.id + '/post');
  await postGL(reversed.candidate_id);
  expect(await figures()).toMatchObject({
    actual: 126000000,
    available: 33000000,
    committed: 10000000,
  });
  const pair = await Promise.all(
    ['A', 'B'].map(async (code) => {
      const d = await prepare('REQUEST', 'IT ' + code, {
        line: internet.id,
        amount: '3000000',
        reason: 'Independent requests',
      });
      await submit(d);
      return d;
    }),
  );
  const decisions = await Promise.allSettled(pair.map((d) => review(d)));
  expect(decisions.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
  const winner = pair[decisions.findIndex((v) => v.status === 'fulfilled')];
  await post(maker, path('documents/' + winner.id + '/withdraw'));
  const license = initial.rows.find((r: any) => r.label === 'Licenses');
  await approve('TRANSFER', 'Move 1M', {
    line: license.id,
    to: internet.id,
    version: 1,
    toVersion: 1,
    months: dates(1000000),
    reason: 'Internet capacity',
  });
  expect((await figures()).available).toBe(33000000);
  await approve('REVISION', 'Approved extra capacity', {
    line: internet.id,
    version: 2,
    months: dates(1000000),
    reason: 'New branch',
  });
  const dash = await call(
    checker,
    'financial-reporting/dashboard?' +
      query +
      '&from=' +
      today +
      '&to=' +
      today,
  );
  expect(
    dash.budget.find((r: { label: string }) => r.label === internet.label)
      .allocated,
  ).toBe(
    (await figures()).rows.find((r: { id: string }) => r.id === internet.id)
      .allocated,
  );
  const scenario = await approve('SCENARIO', 'Upside forecast', {
    cycle: cycle.id,
    horizon: 2,
    rates: { OPERATING: '1.1' },
    assumptions: 'Volume growth',
    scenario: 'UPSIDE',
  });
  const evaluated = await call(
    checker,
    'planning/forecasts/' + scenario.id + '?' + query,
  );
  expect(evaluated.current.length).toBe(12);
  expect(evaluated.saved).toEqual(evaluated.current);
  const outstandingRequest = await approve('REQUEST', 'Internet renewal', {
    line: internet.id,
    amount: '1000000',
    reason: 'Pending supplier selection',
  });
  await approve('BUDGET', 'Insurance income target', {
    cycle: cycle.id,
    lines: [
      {
        label: 'Insurance revenue target',
        account: '411001',
        category: 'REVENUE',
        dimensions: { BRANCH: branch },
        months: dates(1000000),
      },
    ],
  });
  const revenue = async () =>
    (await work()).budgets.find(
      (r: any) => r.label === 'Insurance revenue target',
    );
  expect(await revenue()).toMatchObject({
    warning: 'BELOW_TARGET',
    variance: '-1000000',
    available: '1000000',
  });
  const income = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'Revenue target acceptance',
      description: 'Posted insurance revenue',
      date: today,
      currency: 'TZS',
      evidence: document,
      lines: [
        { role: 'CRDB', debit: '1200000', credit: '0', dimensions: dim },
        {
          role: 'INSURANCE_REVENUE',
          debit: '0',
          credit: '1200000',
          dimensions: dim,
        },
      ],
    },
  });
  await postGL(income.id);
  expect(await revenue()).toMatchObject({
    actual: '1200000',
    warning: 'ABOVE_TARGET',
    variance: '200000',
    available: '0',
  });
  const licenseItem = {
    ...item,
    item: 'LICENSE',
    role: 'SERVICE_COST',
    quantity: '1',
  };
  const previous = DateTime.fromISO(today)
      .minus({ months: 1 })
      .startOf('month'),
    previousDay = previous.toISODate()!;
  let historyCycle = cycle;
  if (previousDay < start) {
    historyCycle = await approve(
      'CYCLE',
      'Prior year',
      { warning: 80, critical: 90, control: 'ANNUAL', coverage: 'SELECTED' },
      previous.startOf('year').toISODate()!,
    );
    await approve(
      'BUDGET',
      'Prior year expenses',
      { cycle: historyCycle.id, lines },
      previousDay,
    );
  }
  const purchaseMonth = previousDay,
    closedLine = (await work()).budgets.find(
      (r: any) => r.cycle === historyCycle.id && r.account === '510001',
    );
  const historicPurchase = await ap(
    'ORDER',
    'PO-PRIOR-MONTH',
    { description: 'License ordered before month end', lines: [licenseItem] },
    vendor.id,
    purchaseMonth,
  );
  const priorCommitment = async () =>
    (
      await call(checker, 'planning/lines/' + closedLine.id + '?' + query)
    ).months.find((r: any) => r.month === purchaseMonth.slice(0, 7)).committed;
  expect(await priorCommitment()).toBe('1000000');
  await ap(
    'RECEIPT',
    'DEL-PRIOR-MONTH',
    {
      description: 'License delivered',
      orderId: historicPurchase.id,
      lines: [{ item: 'LICENSE', quantity: '1' }],
    },
    vendor.id,
  );
  const laterBill = await ap(
    'BILL',
    'INV-PRIOR-MONTH',
    {
      description: 'License billed next month',
      orderId: historicPurchase.id,
      lines: [licenseItem],
    },
    vendor.id,
  );
  const billPosting = await post(maker, 'payables/' + laterBill.id + '/post');
  await postGL(billPosting.candidate_id);
  expect(await priorCommitment()).toBe('1000000');
  await ap(
    'ORDER',
    'PO-OPEN-LICENSE',
    { description: 'Open license purchase', lines: [licenseItem] },
    vendor.id,
  );
  const audit = (kind: string, ref: string, parent?: string) =>
    post(maker, path('cases'), {
      input: {
        kind,
        reference: ref,
        title: ref,
        source: bill.id,
        owner: maker,
        due: today,
        details: 'Review procurement evidence',
        parent,
      },
    });
  const risk = await audit('RISK', 'Unapproved supplier payment');
  const control = await audit(
    'CONTROL',
    'Check funding and signed beneficiary',
    risk.id,
  );
  const controlFinding = await audit(
    'FINDING',
    'Unmatched bank instruction',
    control.id,
  );
  const controlAction = await audit(
    'ACTION',
    'Confirm beneficiary with Treasury',
    controlFinding.id,
  );
  const riskTrail = [risk, control, controlFinding, controlAction];
  expect(riskTrail.slice(1).map((d) => d.parent_id)).toEqual(
    riskTrail.slice(0, 3).map((d) => d.id),
  );
  const engagement = await audit('INTERNAL_AUDIT', 'Audit IT'),
    finding = await audit('FINDING', 'Finding IT', engagement.id),
    action = await audit('ACTION', 'Correct IT', finding.id);
  const step = (c: any, s: string, u: string, st?: number) =>
    post(
      u,
      path('cases/' + c.id + '/' + s),
      {
        input: {
          reason: 'Resolved and independently checked',
          evidence: document,
        },
      },
      st,
    );
  await step(engagement, 'resolve', maker, 409);
  await step(control, 'resolve', maker, 409);
  for (const c of [...riskTrail].reverse()) {
    await step(c, 'resolve', maker);
    await step(c, 'verify', checker);
  }
  for (const c of [action, finding, engagement]) {
    await step(c, 'resolve', maker);
    await step(c, 'verify', maker, 403);
    await step(c, 'verify', checker);
  }
  const expire = DateTime.fromISO(today).plus({ months: 1 }).toISODate()!;
  await approve('MANDATE', 'Supervisor appointment', {
    user: deputy,
    role: 'SUPERVISOR',
    maximum: '100000000',
    capability: 'REVIEW',
    until: expire,
    reference: 'Approval committee minute',
  });
  await approve('MANDATE', 'CFO appointment', {
    user: deputy,
    role: 'CFO',
    maximum: '100000000',
    until: expire,
    reference: 'Finance appointment',
  });
  const [marine, property] = await db.query(
    "SELECT id FROM insurance_products WHERE company_id=$1 AND product_code IN ('MAR','PROP') ORDER BY product_code",
    [company],
  );
  const [ops] = await db.query(
    "SELECT id FROM departments WHERE company_id=$1 AND code='FINQA_OPS'",
    [company],
  );
  const productLines = [marine, property].map((p, i) => ({
    label: i ? 'Property cover' : 'Marine cover',
    account: '612001',
    category: 'OPERATING',
    dimensions: { PRODUCT: p.id, DEPARTMENT: ops.id },
    months: dates(1000),
  }));
  const productTemplate = await approve(
    'TEMPLATE',
    'Insurance product budgets',
    { lines: productLines, typeId: operatingType.id },
  );
  await approve('BUDGET', 'Underwriting portfolio', {
    cycle: cycle.id,
    template: productTemplate.id,
  });
  const portfolio = async () =>
    (await work()).budgets.filter(
      (r: any) =>
        r.source && ['Marine cover', 'Property cover'].includes(r.label),
    );
  const productBudget = await portfolio();
  expect(productBudget).toHaveLength(2);
  expect(productBudget.every((r: any) => r.budget_type === 'DEPT_OPEX')).toBe(
    true,
  );
  const [marineLine] = productBudget.filter(
    (r: any) => r.dimensions.PRODUCT === marine.id,
  );
  const prepareReservation = (ref: string) =>
    prepare('REQUEST', ref, {
      line: marineLine.id,
      amount: '750',
      reason: 'Reserve marine survey',
    });
  const competitors = await Promise.all(
    ['Marine survey one', 'Marine survey two'].map(prepareReservation),
  );
  for (const c of competitors) await submit(c);
  const reservationDecisions = await Promise.allSettled(
    competitors.map((c) => review(c)),
  );
  expect(
    reservationDecisions.filter((d) => d.status === 'fulfilled'),
  ).toHaveLength(1);
  const productSpend = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'Marine survey expenditure',
      date: today,
      currency: 'TZS',
      description: 'Post the marine survey expenditure',
      evidence: document,
      lines: [
        {
          role: 'INS_FINANCE',
          debit: '90',
          credit: '0',
          dimensions: { ...dim, PRODUCT: marine.id, DEPARTMENT: ops.id },
        },
        {
          role: 'CRDB',
          debit: '0',
          credit: '90',
          dimensions: { ...dim, PRODUCT: marine.id, DEPARTMENT: ops.id },
        },
      ],
    },
  });
  await postGL(productSpend.id);
  const reservations = await portfolio();
  expect(reservations.find((r: any) => r.id === marineLine.id)).toMatchObject({
    actual: '90',
    committed: '750',
    available: '160',
  });
  expect(
    Number(
      reservations.find((r: any) => r.dimensions.PRODUCT === property.id)
        .actual,
    ),
  ).toBe(0);
  expect(
    Number(
      reservations.find((r: any) => r.dimensions.PRODUCT === property.id)
        .committed,
    ),
  ).toBe(0);
  for (const request of competitors)
    await post(maker, path('documents/' + request.id + '/withdraw'));
  const matrix = await approve('MATRIX', 'Request approval limits', {
    action: 'REQUEST',
    bands: [
      { maximum: '5000000', roles: ['SUPERVISOR', 'FINANCE_REVIEWER'] },
      { maximum: null, roles: ['FINANCE_REVIEWER', 'CFO'] },
    ],
  });
  expect(matrix.state).toBe('APPROVED');
  const capacity = initial.rows.find((r: any) => r.label === 'Servers');
  for (const [cash, first, second] of [
    ['5000000', deputy, checker],
    ['5000001', checker, deputy],
  ]) {
    const req = await prepare('REQUEST', 'Threshold ' + cash, {
      line: capacity.id,
      amount: cash,
      reason: 'Authority boundary',
    });
    await submit(req);
    await review(req, first === deputy ? second : maker, 403);
    expect((await review(req, first)).remaining).toBe(1);
    expect((await review(req, first)).remaining).toBe(1);
    expect((await review(req, second)).state).toBe('APPROVED');
    expect(
      (
        await db.query(
          'SELECT role_code FROM finance_control_steps WHERE source=$1 ORDER BY stage',
          [req.id],
        )
      ).map((v: any) => v.role_code),
    ).toEqual(
      first === deputy
        ? ['SUPERVISOR', 'FINANCE_REVIEWER']
        : ['FINANCE_REVIEWER', 'CFO'],
    );
    await post(maker, path('documents/' + req.id + '/withdraw'));
  }
  const override = await approve('OVERRIDE', 'Authorized capacity shortfall', {
    source: excessive.id,
    line: computer.id,
    amount: '30000000',
    reason: 'Independently approved emergency procurement',
  });
  expect((await review(excessive, checker)).remaining).toBe(1);
  expect((await review(excessive, deputy)).state).toBe('APPROVED');
  expect((await review(excessive, deputy)).state).toBe('APPROVED');
  expect(
    Number(
      (
        await db.query(
          'SELECT used FROM finance_budget_overrides WHERE document=$1',
          [override.id],
        )
      )[0].used,
    ),
  ).toBe(30000000);
  await post(maker, path('documents/' + excessive.id + '/withdraw'));
  const external = await post(maker, path('cases'), {
    input: {
      kind: 'EXTERNAL_AUDIT',
      reference: 'External IT',
      title: 'External audit',
      owner: maker,
      auditor: f.auditor,
      due: today,
      source: bill.id,
      details: 'Independently inspect the IT invoice',
    },
  });
  expect(
    (await call(f.auditor, 'planning/engagements')).map((r: any) => r.id),
  ).toContain(external.id);
  expect(await call(checker, 'planning/engagements')).toHaveLength(0);
  const externalFinding = await audit(
    'FINDING',
    'External engagement observation',
    external.id,
  );
  const externalAction = await audit(
    'ACTION',
    'Correct observed exception',
    externalFinding.id,
  );
  const externalRead = () => call(f.auditor, 'planning/engagements');
  expect((await externalRead()).map((d: any) => d.id).sort()).toEqual(
    [external.id, externalFinding.id, externalAction.id].sort(),
  );
  await f.browserJourney('audit', [f.auditor], {
    reference: external.reference,
    finding: externalFinding.title,
  });
  await step(externalFinding, 'verify', f.auditor, 403);
  await call(f.auditor, 'planning?area=assurance&' + query, undefined, 403);
  for (const d of [externalAction, externalFinding, external]) {
    await step(d, 'resolve', maker);
    await step(d, 'verify', checker);
  }
  expect(
    (await externalRead()).find((d: any) => d.id === external.id).state,
  ).toBe('CLOSED');
  for (const purpose of ['ANOMALY', 'ACCESS_REVIEW'])
    await approve('SCHEDULE', purpose, {
      owner: maker,
      purpose,
      interval: purpose === 'ANOMALY' ? 90 : 7,
      enabled: true,
    });
  await db.query(
    "UPDATE finance_budget_overrides SET last_used_at=now()-interval '66 days' WHERE document=$1",
    [override.id],
  );
  await db.query(
    "UPDATE finance_assurance_schedules SET last_run=$2::date-95,next_run=$2::date-5 WHERE book_id=$1 AND purpose='ANOMALY'",
    [scope.bookId, today],
  );
  const job = new AssuranceMonitorJob(db);
  await Promise.all([job.run(), job.run()]);
  const scheduled = await workspace();
  expect(
    scheduled.schedules.filter(
      (v: any) => v.last_run === today && !v.last_error,
    ),
  ).toHaveLength(2);
  expect(
    scheduled.cases.filter(
      (v: any) => v.kind === 'ANOMALY' && v.source_ref === override.id,
    ),
  ).toHaveLength(1);
  expect(
    scheduled.cases.filter((v: any) => v.reference === 'ACCESS-' + today),
  ).toHaveLength(1);
  const access = await audit(
    'ACCESS_REVIEW',
    'Finance mandate recertification',
  );
  const register = await workspace();
  for (const grant of register.access.filter(
    (r: any) => r.case_id === access.id,
  )) {
    await post(
      grant.person === register.actor ? deputy : checker,
      path('cases/' + access.id + '/access'),
      {
        input: {
          authority: grant.authority_id,
          decision:
            grant.grant_kind === 'MANDATE' &&
            grant.capability.startsWith('CFO /')
              ? 'REVOKE'
              : 'RETAIN',
          reason: 'Current responsibilities confirmed',
        },
      },
    );
  }
  expect(
    (
      await db.query(
        "SELECT state FROM finance_approval_mandates WHERE book_id=$1 AND role_code='CFO'",
        [scope.bookId],
      )
    )[0].state,
  ).toBe('REVOKED');
  await step(access, 'resolve', maker);
  await step(access, 'verify', checker);
  const checkAuditStates = async () => {
    const { events } = await workspace();
    const orderHistory = events.filter(
      (e: any) => e.source === order.id && e.event_id.startsWith('AP-'),
    );
    expect(orderHistory).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          action: 'SUBMIT',
          previous: null,
          next_state: 'PENDING',
        }),
        expect.objectContaining({
          action: 'APPROVED',
          previous: 'PENDING',
          next_state: 'APPROVED',
        }),
      ]),
    );
    const created = events.find(
      (e: any) => e.action === 'CREATED' && e.event_id.startsWith('CFG-'),
    );
    expect(created).toMatchObject({ previous: null, next_state: 'DRAFT' });
    expect(
      events.find(
        (e: any) => e.source === created.source && e.action === 'SUBMITTED',
      ),
    ).toMatchObject({ previous: 'DRAFT', next_state: 'SUBMITTED' });
  };
  await checkAuditStates();
  const invoiceAudit = (await workspace()).events.filter(
    (e: any) => e.source === bill.id && e.reference === 'INV-IT',
  );
  expect(
    invoiceAudit.some((e: any) => e.actor_name && e.actor_name !== e.actor),
  ).toBe(true);
  const reg = new RegulatoryCalendarService(
    db.getRepository(Company),
    db.getRepository(CompanyRegulatoryProfile),
    db.getRepository(RegulatoryAuthorityProfile),
    db.getRepository(RegulatoryObligationDefinition),
    db.getRepository(RegulatoryObligationInstance),
    db.getRepository(RegulatoryReturn),
    db.getRepository(RegulatoryReturnSubmission),
    db.getRepository(RegulatoryLevyAssessment),
    new RegulatoryDueDateService(),
    new ConfigService(),
  );
  await approve(
    'OBLIGATION',
    'Semiannual IT filing',
    {
      code: 'TEST_IT',
      accounts: ['611004'],
      side: 'DEBIT',
      frequency: 'SEMI_ANNUAL',
      dueDay: 15,
      monthsAfter: 1,
      source: 'Test filing schedule',
    },
    start,
  );
  await reg.generateForCompany(company, year, maker);
  const returns = await db.query(
    "SELECT id,obligation_instance_id,period_start::text,period_end::text FROM regulatory_returns WHERE company_id=$1 AND return_code='TEST_IT' ORDER BY regulatory_returns.period_start",
    [company],
  );
  expect(returns).toHaveLength(2);
  const current = returns.find(
    (r: any) => r.period_start <= today && r.period_end >= today,
  );
  expect((await reg.reconcileReturn(company, current.id, maker)).status).toBe(
    'MISSING_EVIDENCE',
  );
  await reg.declareBasis(company, current.id, maker, {
    amount: '20100000',
    documentId: document.documentId,
  });
  expect(await reg.reconcileReturn(company, current.id, maker)).toMatchObject({
    status: 'OUT_OF_BALANCE',
    difference: '100000',
  });
  await reg.declareBasis(company, current.id, maker, {
    amount: '20000000',
    documentId: document.documentId,
  });
  await reg.validateReturn(company, current.id, maker);
  await reg.reconcileReturn(company, current.id, maker);
  await reg.submitForReview(company, current.id, maker);
  const approved = await reg.approveReturn(company, current.id, checker);
  expect(approved.reconciliation_status).toBe('IN_BALANCE');
  const proof = {
    submission_channel: 'MANUAL',
    evidence_document_id: document.documentId,
  };
  const filing = await reg.recordSubmission(
    company,
    current.id,
    checker,
    proof,
  );
  expect(
    (await reg.recordSubmission(company, current.id, checker, proof)).id,
  ).toBe(filing.id);
  const ack = { acknowledgement_reference: 'Regulator test receipt' };
  const acceptedReceipt = await reg.acknowledgeSubmission(
    company,
    filing.id,
    ack,
    current.id,
  );
  const replay = await reg.acknowledgeSubmission(
    company,
    filing.id,
    ack,
    current.id,
  );
  expect(replay.acknowledged_at).toEqual(acceptedReceipt.acknowledged_at);
  const [filingState] = await db.query(
    'SELECT i.status AS calendar,i.completed_at,r.status AS filing FROM regulatory_obligation_instances i JOIN regulatory_returns r ON r.id=i.active_return_id WHERE i.id=$1',
    [current.obligation_instance_id],
  );
  expect(filingState).toMatchObject({
    calendar: 'ACKNOWLEDGED',
    filing: 'ACKNOWLEDGED',
    completed_at: expect.any(Date),
  });
  await expect(
    reg.acknowledgeSubmission(
      company,
      filing.id,
      { acknowledgement_reference: 'Different receipt' },
      current.id,
    ),
  ).rejects.toThrow();
  const corrected = await reg.createCorrection(company, current.id, maker);
  await expect(
    reg.acknowledgeSubmission(company, filing.id, ack, current.id),
  ).rejects.toThrow();
  await reg.generateForCompany(company, year, maker);
  expect(
    (
      await db.query(
        'SELECT active_return_id FROM regulatory_obligation_instances WHERE id=$1',
        [current.obligation_instance_id],
      )
    )[0].active_return_id,
  ).toBe(corrected.id);
  const resource = 'regulatory_return_submissions';
  await db.query(
    "UPDATE regulatory_return_submissions SET submitted_at=now()-interval '3 days' WHERE id=$1",
    [filing.id],
  );
  await approve('RETENTION', 'Test filing retention', {
    resource,
    trigger: 'submitted_at',
    days: 1,
    action: 'DELETE',
    basis: 'Disposable test disposition schedule',
  });
  await approve('HOLD', 'Protect filing', {
    resource,
    record: filing.id,
    operation: 'PLACE',
    reason: 'External audit in progress',
  });
  const retention = new RetentionService(
    db.getRepository(DataRetentionPolicy),
    db.getRepository(LegalHold),
    new ConfigService(),
    db,
  );
  expect(
    (await retention.enforce(company, { dryRun: false })).itemsBlockedByHold,
  ).toBeGreaterThan(0);
  expect(
    await db.query('SELECT id FROM regulatory_return_submissions WHERE id=$1', [
      filing.id,
    ]),
  ).toHaveLength(1);
  await approve('HOLD', 'Release filing', {
    resource,
    record: filing.id,
    operation: 'RELEASE',
    reason: 'Completed external audit',
  });
  expect(
    (await retention.enforce(company, { dryRun: false })).itemsArchived,
  ).toBeGreaterThan(0);
  expect(
    (
      await db.query(
        'SELECT contents FROM finance_retention_archives WHERE company_id=$1 AND record_id=$2',
        [company, filing.id],
      )
    )[0].contents,
  ).toMatchObject({
    id: filing.id,
    submitted_payload_hash: filing.submitted_payload_hash,
  });
  expect(
    await db.query('SELECT id FROM regulatory_return_submissions WHERE id=$1', [
      filing.id,
    ]),
  ).toHaveLength(0);
  const archived = (await workspace()).archives.find(
    (r: any) => r.record_id === filing.id,
  );
  expect(
    (await call(checker, 'planning/archives/' + archived.id + '?' + query))
      .contents.submission_no,
  ).toBe(filing.submission_no);
  await approve('MANDATE', 'Treasury payment executor', {
    user: poster,
    role: 'PAYMENT_EXECUTOR',
    maximum: '10000000',
    capability: 'PREPARE',
    until: expire,
    reference: 'Treasury authorization',
  });
  await approve('MATRIX', 'Supplier advance authorization', {
    action: 'AP_ADVANCE',
    bands: [{ maximum: null, roles: ['FINANCE_REVIEWER'] }],
  });
  const beneficiary = await ap(
    'BANK',
    'Supplier bank',
    {
      bankName: 'Test bank',
      accountName: 'IT supplier',
      accountNumber: '000012345678',
    },
    vendor.id,
  );
  const payment = await ap(
    'ADVANCE',
    'Supplier advance',
    {
      description: 'Approved treasury advance',
      bankId: beneficiary.id,
      amount: '100',
    },
    vendor.id,
  );
  const bank = fixtureBank(db, company, scope.bookId);
  try {
    const observation = await bank.observe('AP_PAYMENT', payment.id),
      settle = 'payables/' + payment.id + '/post';
    await post(maker, settle, { observation }, 403);
    const accepted = await post(poster, settle, { observation });
    expect((await post(poster, settle, { observation })).candidate_id).toBe(
      accepted.candidate_id,
    );
    await postGL(accepted.candidate_id);
  } finally {
    bank.restore();
  }
  await approve('MATRIX', 'Independent journal posting', {
    action: 'GL_JOURNAL',
    bands: [{ maximum: null, roles: ['SUPERVISOR'] }],
  });
  const manual = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'Controlled posting',
      description: 'Office cost',
      date: today,
      currency: 'TZS',
      evidence: document,
      lines: [
        { role: 'INTERNET', debit: '100', credit: '0', dimensions: dim },
        { role: 'CRDB', debit: '0', credit: '100', dimensions: dim },
      ],
    },
  });
  const { subject_hash: subjectHash } = (
    await db.query(
      'SELECT subject_hash FROM finance_journal_candidates WHERE id=$1',
      [manual.id],
    )
  )[0];
  const gate = 'foundation/operating-postings/' + manual.id + '/approve';
  await post(deputy, 'planning/journals/' + manual.id + '/review', {
    input: { hash: subjectHash, reason: 'Authorized by supervisor' },
  });
  await post(deputy, gate, { subjectHash });
  expect((await post(checker, gate, { subjectHash })).state).toBe(
    'AWAITING_POSTING',
  );
  await post(checker, gate, { subjectHash }, 403);
  const posted = await post(poster, gate, { subjectHash });
  expect((await post(poster, gate, { subjectHash })).journalId).toBe(
    posted.journalId,
  );
  const historic = await approve(
    'FORECAST',
    'Rolling past a closed month',
    {
      cycle: historyCycle.id,
      horizon: 2,
      rates: { OPERATING: '1.2' },
      assumptions: 'Unclosed periods follow plan',
    },
    previousDay,
  );
  const periods = await db.query(
    "SELECT id,revision FROM finance_foundation_periods WHERE book_id=$1 AND mode='LIVE' AND period_kind='REGULAR' AND state='OPEN' AND starts_on<=$3 AND ends_before>$2 ORDER BY starts_on",
    [scope.bookId, previousDay, previous.endOf('month').toISODate()],
  );
  expect(periods.length).toBeGreaterThan(0);
  for (const p of periods)
    await post(checker, 'foundation/periods/' + p.id + '/fences', {
      state: 'CLOSED',
      revision: p.revision,
      evidenceHash: document.hash,
    });
  const refreshed = await call(
    checker,
    'planning/forecasts/' + historic.id + '?' + query + '&asOf=' + today,
  );
  expect(
    refreshed.saved.find(
      (r: any) => r.month === previousDay && r.account === '611004',
    ).basis,
  ).toBe('FORECAST');
  expect(
    refreshed.current.find(
      (r: any) => r.month === previousDay && r.account === '611004',
    ),
  ).toMatchObject({ basis: 'ACTUAL', amount: '0' });
  expect(refreshed.rolling[0].month).toBe(today.slice(0, 7) + '-01');
  await approve(
    'OBLIGATION',
    'Monthly IT cost report',
    {
      code: 'IT_MONTHLY_ZERO',
      accounts: ['611004'],
      side: 'DEBIT',
      frequency: 'MONTHLY',
      dueDay: 15,
      monthsAfter: 1,
      source: 'Monthly cost filing policy',
    },
    previousDay,
  );
  await reg.generateForCompany(company, previous.year, maker);
  const [empty] = await db.query(
    "SELECT id FROM regulatory_returns WHERE company_id=$1 AND return_code='IT_MONTHLY_ZERO' AND period_start=$2",
    [company, previousDay],
  );
  await reg.declareBasis(company, empty.id, maker, {
    amount: '0',
    documentId: document.documentId,
  });
  expect(await reg.reconcileReturn(company, empty.id, maker)).toMatchObject({
    status: 'IN_BALANCE',
    financeBasis: '0',
    reportedBasis: '0',
  });
  await reg.validateReturn(company, empty.id, maker);
  await reg.reconcileReturn(company, empty.id, maker);
  await reg.submitForReview(company, empty.id, maker);
  await reg.approveReturn(company, empty.id, checker);
  const codeProof = {
    ...proof,
    acknowledgement_code: ' ACK-42 ',
    acknowledgement_reference: '   ',
  };
  const [receipt, duplicate] = await Promise.all(
    [1, 2].map(() =>
      reg.recordSubmission(company, empty.id, checker, codeProof),
    ),
  );
  expect(receipt).toMatchObject({
    id: duplicate.id,
    status: 'ACKNOWLEDGED',
    acknowledgement_code: 'ACK-42',
    acknowledgement_reference: null,
    acknowledged_at: expect.any(Date),
  });
  const readAck = async () =>
    (
      await db.query(
        `SELECT s.status AS receipt,r.status AS filing,i.status AS calendar,i.completed_at AS completed
    FROM regulatory_return_submissions s JOIN regulatory_returns r ON r.id=s.regulatory_return_id JOIN regulatory_obligation_instances i ON i.active_return_id=r.id WHERE s.id=$1`,
        [receipt.id],
      )
    )[0];
  expect(await readAck()).toMatchObject({
    receipt: 'ACKNOWLEDGED',
    filing: 'ACKNOWLEDGED',
    calendar: 'ACKNOWLEDGED',
    completed: receipt.acknowledged_at,
  });
  const next = DateTime.fromISO(start).plus({ years: 1 }).toISODate()!;
  const forecastAnchor = DateTime.fromISO(today)
    .plus({ years: 1 })
    .startOf('month')
    .toISODate()!;
  const afterYear = () =>
    call(
      checker,
      'planning/forecasts/' +
        scenario.id +
        '?' +
        query +
        '&asOf=' +
        forecastAnchor,
    );
  const beforeOpening = (await afterYear()).rolling;
  expect(beforeOpening.some((r: any) => Number(r.amount) > 0)).toBe(true);
  const nextCycle = await approve(
    'CYCLE',
    'Following financial year',
    { warning: 80, critical: 90, control: 'MONITOR', coverage: 'SELECTED' },
    next,
  );
  expect((await afterYear()).rolling).toEqual(beforeOpening);
  expect(beforeOpening.every((r: any) => r.basis === 'PRIOR_BUDGET')).toBe(
    true,
  );
  await approve(
    'BUDGET',
    'Following year allocations',
    {
      cycle: nextCycle.id,
      lines: [
        lines[0],
        {
          label: 'Branch revenue',
          account: '411001',
          category: 'REVENUE',
          dimensions: { BRANCH: branch },
          months: dates(40000000),
        },
      ],
    },
    next,
  );
  const carry = (await work()).budgets.find(
    (l: any) => l.cycle === nextCycle.id && l.label === 'Computers',
  );
  expect(carry).toMatchObject({
    committed: '10000000',
    actual: '0',
    available: '40000000',
  });
  const strict = await prepare(
    'CONTROL',
    'Enable annual controls',
    {
      cycle: nextCycle.id,
      warning: 80,
      critical: 90,
      control: 'ANNUAL',
      coverage: 'COMPANY',
      reason: 'Verified opening purchase commitments',
    },
    next,
  );
  const withAllocations = (await afterYear()).rolling;
  expect(withAllocations).toHaveLength(beforeOpening.length);
  expect(withAllocations.find((r: any) => r.account === '121002').basis).toBe(
    'FORECAST',
  );
  expect(withAllocations.find((r: any) => r.account === '611004').basis).toBe(
    'PRIOR_BUDGET',
  );
  await submit(strict);
  expect(JSON.stringify(await review(strict, checker, 409))).toContain(
    'Internet renewal',
  );
  await approve(
    'BUDGET',
    'Cover opening requests',
    { cycle: nextCycle.id, lines: [lines[2]] },
    next,
  );
  expect(JSON.stringify(await review(strict, checker, 409))).toContain(
    'PO-OPEN-LICENSE',
  );
  await approve(
    'BUDGET',
    'Cover opening orders',
    { cycle: nextCycle.id, lines: [lines[1]] },
    next,
  );
  expect((await review(strict)).state).toBe('APPROVED');
  const training = initial.rows.find((r: any) => r.label === 'Training');
  expect(
    await call(
      checker,
      'planning/lines/' +
        training.id +
        '/preview?' +
        query +
        '&date=' +
        today +
        '&amount=1000',
    ),
  ).toMatchObject({ decision: 'ALLOCATION_REQUIRED', uncoveredYear: next });
  const unmappedRequest = await prepare('REQUEST', 'Training carry-forward', {
    line: training.id,
    amount: '1000',
    reason: 'Course commitment',
  });
  await submit(unmappedRequest);
  expect((await review(unmappedRequest, deputy)).remaining).toBe(1);
  expect(JSON.stringify(await review(unmappedRequest, checker, 409))).toContain(
    'Training carry-forward',
  );
  const branchTraining = (key: string, amount: string) =>
    approve(
      'BUDGET',
      'Training ' + key,
      {
        cycle: nextCycle.id,
        lines: [
          {
            ...lines[5],
            dimensions: { DEPARTMENT: department, BRANCH: key },
            months: Array(12).fill(amount),
          },
        ],
      },
      next,
    );
  await branchTraining(branch, '3000000');
  const split = await afterYear();
  expect(split.rollingComplete).toBe(false);
  const trainingForecast = (projection: any) =>
    projection.rolling.filter(
      (r: any) => r.account === '710001' && r.month === forecastAnchor,
    );
  expect(trainingForecast(split)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        basis: 'FORECAST',
        amount: '3300000',
        dimensions: { BRANCH: branch, DEPARTMENT: department },
      }),
      expect.objectContaining({
        basis: 'AWAITING_PLAN',
        amount: null,
        priorAllocation: '10000000',
        missingScopes: [{ BRANCH: [f.otherBranch], DEPARTMENT: [department] }],
      }),
    ]),
  );
  await branchTraining(f.otherBranch, '7000000');
  const complete = await afterYear();
  expect(complete.rollingComplete).toBe(true);
  expect(
    trainingForecast(complete).reduce(
      (n: number, r: any) => n + Number(r.amount),
      0,
    ),
  ).toBe(11000000);
  const opening = await work();
  for (const label of ['Licenses', 'Internet'])
    expect(
      opening.budgets.find(
        (r: any) => r.cycle === nextCycle.id && r.label === label,
      ).committed,
    ).toBe('1000000');
  expect(
    opening.commitments.filter(
      (r: any) =>
        r.source === outstandingRequest.id && Number(r.remaining) === 1000000,
    ),
  ).toHaveLength(2);
  await approve(
    'OBLIGATION',
    'Event filing',
    {
      code: 'EVENT_IT',
      authorityCode: 'TEST_AUTH',
      authorityType: 'OTHER',
      authorityName: 'Test financial authority',
      jurisdiction: 'TZ',
      accounts: ['611004'],
      side: 'DEBIT',
      frequency: 'EVENT_DRIVEN',
      periodStart: today,
      periodEnd: today,
      dueMode: 'PERIOD_END_OFFSET',
      offsetUnit: 'WORKING_DAYS',
      offsetValue: 1,
      nonWorkingDates: [],
      source: 'Company test authority notice',
    },
    today,
  );
  await reg.generateForCompany(company, year, maker);
  const onDemand = await db.query(
    "SELECT i.obligation_reference FROM regulatory_obligation_instances i JOIN regulatory_obligation_definitions d ON d.id=i.definition_id WHERE i.company_id=$1 AND d.report_code='EVENT_IT'",
    [company],
  );
  expect(onDemand).toHaveLength(1);
  expect(onDemand[0].obligation_reference).toContain('TEST_AUTH');

  const local = await post(maker, path('documents'), {
    input: {
      kind: 'MATRIX',
      title: 'Head office spending authority',
      day: today,
      requestKey: randomUUID(),
      branch,
      body: {
        action: 'REQUEST',
        bands: [{ maximum: null, roles: ['FINANCE_REVIEWER'] }],
      },
    },
  });
  await submit(local);
  await review(local);
  const branchRequest = {
    kind: 'REQUEST',
    title: 'Branch operating cost',
    day: today,
    requestKey: randomUUID(),
    body: { line: internet.id, amount: '1000', reason: 'Branch operations' },
  };
  await post(maker, path('documents'), { input: branchRequest }, 400);
  const scoped = await post(maker, path('documents'), {
    input: { ...branchRequest, branch },
  });
  await submit(scoped);
  expect((await review(scoped)).state).toBe('APPROVED');
  expect(
    (
      await db.query(
        'SELECT rule_id FROM finance_control_steps WHERE source=$1',
        [scoped.id],
      )
    )[0].rule_id,
  ).toBe(local.id);
  const attachment = await companyEvidence(db, company, 'c'.repeat(64));
  await approve('RETENTION', 'Finance evidence retention', {
    resource: 'documents',
    trigger: 'created_at',
    days: 1,
    action: 'DELETE',
    basis: 'Approved test document schedule',
  });
  await db.query(
    "UPDATE documents SET created_at=now()-interval '3 days',legal_hold=true WHERE id=$1",
    [attachment.documentId],
  );
  expect(
    (await retention.enforce(company, { dryRun: false })).itemsBlockedByHold,
  ).toBeGreaterThan(0);
  const free = await companyEvidence(db, company, 'e'.repeat(64));
  await db.query(
    "UPDATE documents SET created_at=now()-interval '2 days' WHERE id=$1",
    [free.documentId],
  );
  const batch = await retention.enforce(company, { dryRun: false, limit: 1 });
  expect(
    batch.actions.find((a) => a.policyCode === 'FIN09_DOCUMENTS'),
  ).toMatchObject({ itemsDeleted: 1, itemsBlockedByHold: 1 });
  expect(
    (
      await db.query('SELECT status FROM documents WHERE id=$1', [
        free.documentId,
      ])
    )[0].status,
  ).toBe('DELETED');
  expect(
    (
      await db.query('SELECT status FROM documents WHERE id=$1', [
        attachment.documentId,
      ])
    )[0].status,
  ).toBe('AVAILABLE');
  expect(
    (
      await retention.enforce(company, { dryRun: false, limit: 1 })
    ).actions.find((a) => a.policyCode === 'FIN09_DOCUMENTS')?.itemsDeleted,
  ).toBe(0);
  await db.query(
    "UPDATE documents SET legal_hold=false,retention_until=now()+interval '1 day' WHERE id=$1",
    [attachment.documentId],
  );
  await retention.enforce(company, { dryRun: false });
  expect(
    (
      await db.query('SELECT deleted_at FROM documents WHERE id=$1', [
        attachment.documentId,
      ])
    )[0].deleted_at,
  ).toBeNull();
  await db.query('UPDATE documents SET retention_until=null WHERE id=$1', [
    attachment.documentId,
  ]);
  await retention.enforce(company, { dryRun: false });
  const [attachmentArchive] = await db.query(
    "SELECT related,contents FROM finance_retention_archives WHERE resource='public.documents' AND record_id=$1",
    [attachment.documentId],
  );
  expect(attachmentArchive.contents.id).toBe(attachment.documentId);
  expect(attachmentArchive.related.versions[0]).toMatchObject({
    id: attachment.id,
    sha256_hash: attachment.hash,
  });
  expect(
    (
      await db.query('SELECT status FROM documents WHERE id=$1', [
        attachment.documentId,
      ])
    )[0].status,
  ).toBe('DELETED');

  const laterDate = DateTime.fromISO(today).plus({ days: 30 }).toISODate()!;
  const nextRetention = await approve(
    'RETENTION',
    'Future document evidence schedule',
    {
      resource: 'documents',
      trigger: 'created_at',
      days: 10,
      action: 'RETAIN',
      basis: 'Approved future schedule',
    },
    laterDate,
  );
  const states = () =>
    db.query(
      "SELECT policy_name,status FROM data_retention_policies WHERE company_id=$1 AND policy_code='FIN09_DOCUMENTS' ORDER BY version_number",
      [company],
    );
  await retention.enforce(company, { dryRun: true });
  expect((await states()).map((r: any) => r.status)).toEqual([
    'ACTIVE',
    'SCHEDULED',
  ]);
  await db.query(
    "UPDATE data_retention_policies SET finance_effective_from=$2 WHERE rules->>'approval'=$1",
    [nextRetention.id, today],
  );
  await retention.enforce(company, { dryRun: true });
  expect((await states()).map((r: any) => r.status)).toEqual([
    'RETIRED',
    'ACTIVE',
  ]);
  await approve('MATRIX', 'Receivables dual authorization', {
    action: 'AR_CATEGORY',
    bands: [{ maximum: null, roles: ['SUPERVISOR', 'FINANCE_REVIEWER'] }],
  });
  const ar = await post(maker, 'customer-accounts', {
    input: {
      kind: 'CATEGORY',
      reference: 'CONTROLLED-RECEIVABLES',
      currency: 'TZS',
      date: today,
      dimensions: dim,
      evidence: document,
      requestKey: randomUUID(),
    },
  });
  const approveAr = 'customer-accounts/' + ar.id + '/approve';
  await post(checker, approveAr, { reason: 'Wrong stage' }, 403);
  expect(
    (await post(deputy, approveAr, { reason: 'Supervisor review' }))
      .remainingApprovals,
  ).toBe(1);
  expect(
    (await post(checker, approveAr, { reason: 'Final finance review' })).state,
  ).toBe('APPROVED');
  await approve('MATRIX', 'Company allocation limits', {
    action: 'BUDGET',
    bands: [
      { maximum: '500000', roles: ['SUPERVISOR'] },
      { maximum: null, roles: ['FINANCE_REVIEWER'] },
    ],
  });
  const branchMatrix = await post(maker, path('documents'), {
    input: {
      kind: 'MATRIX',
      title: 'Branch allocation limits',
      day: today,
      branch,
      requestKey: randomUUID(),
      body: {
        action: 'BUDGET',
        bands: [
          { maximum: '500000', roles: ['SUPERVISOR'] },
          { maximum: null, roles: ['FINANCE_REVIEWER'] },
        ],
      },
    },
  });
  await submit(branchMatrix);
  await review(branchMatrix);
  const mixed = await prepare('BUDGET', 'Two branch cost plan', {
    cycle: cycle.id,
    lines: [branch, f.otherBranch].map((key, i) => ({
      label: 'Branch service ' + i,
      account: '510002',
      category: 'OPERATING',
      dimensions: { BRANCH: key },
      months: dates(i ? 400000 : 300000),
    })),
  });
  await submit(mixed);
  const regionalApprovals = async (reviewer: string) =>
    (
      await f.branchRead(branch, dashboardPath, undefined, reviewer)
    ).attention.approvals.map((r: { id: string }) => r.id);
  expect(await regionalApprovals(deputy)).toContain(mixed.id);
  expect(await regionalApprovals(checker)).not.toContain(mixed.id);
  const regional = (
    await f.branchRead(branch, 'planning?' + query)
  ).documents.find((r: any) => r.id === mixed.id);
  expect(regional.amount).toBe('300000');
  expect(regional.body.lines).toHaveLength(1);
  expect(regional.approvalRoutes).toEqual([
    { key: branch, amount: '300000', remaining: 1 },
  ]);
  for (const [reviewBranch, approvalScope] of [
    [branch, 'COMPANY'],
    [f.otherBranch, branch],
  ])
    await f.branchPost(
      reviewBranch,
      path('documents/' + mixed.id + '/review'),
      {
        scope,
        input: {
          hash: mixed.digest,
          decision: 'APPROVED',
          approvalScope,
          reason: 'Check branch access',
        },
      },
      403,
    );
  const vote = (who: string, approvalScope: string, status?: number) =>
    post(
      who,
      path('documents/' + mixed.id + '/review'),
      {
        input: {
          hash: mixed.digest,
          decision: 'APPROVED',
          reason: 'Reviewed branch allocations',
          approvalScope,
        },
      },
      status,
    );
  await vote(checker, branch, 403);
  const localDecision = await f.branchPost(
    branch,
    path('documents/' + mixed.id + '/review'),
    {
      scope,
      input: {
        hash: mixed.digest,
        decision: 'APPROVED',
        reason: 'Branch supervisor review',
        approvalScope: branch,
      },
    },
    undefined,
    deputy,
  );
  expect(localDecision).toMatchObject({ state: 'PENDING', remaining: 1 });
  expect(await regionalApprovals(deputy)).not.toContain(mixed.id);
  expect(localDecision).not.toHaveProperty('body');
  expect((await vote(deputy, branch)).state).toBe('PENDING');
  expect(
    (
      await db.query(
        "SELECT next_state FROM finance_control_events WHERE source=$1 AND action='APPROVE'",
        [mixed.id],
      )
    )[0].next_state,
  ).toBe('PENDING');
  expect((await vote(checker, 'COMPANY')).state).toBe('APPROVED');
  expect(
    await db.query(
      'SELECT role_code,amount::int FROM finance_control_steps WHERE source=$1 ORDER BY amount',
      [mixed.id],
    ),
  ).toEqual([
    { role_code: 'SUPERVISOR', amount: 300000 },
    { role_code: 'FINANCE_REVIEWER', amount: 700000 },
  ]);
  const monthlyStart = DateTime.fromISO(next).plus({ years: 1 }).toISODate()!;
  const monthTwo = DateTime.fromISO(monthlyStart)
    .plus({ months: 1 })
    .toISODate()!;
  const monthly = await approve(
    'CYCLE',
    'Monthly branch controls',
    { warning: 80, critical: 90, control: 'MONTHLY', coverage: 'SELECTED' },
    monthlyStart,
  );
  await approve(
    'BUDGET',
    'Monthly licenses',
    {
      cycle: monthly.id,
      lines: [
        {
          label: 'Monthly cover',
          account: '510002',
          category: 'OPERATING',
          dimensions: { BRANCH: branch },
          months: ['5000000', '9000000', ...Array(10).fill('0')],
        },
      ],
    },
    monthlyStart,
  );
  const monthlyLine = (await work()).budgets.find(
    (r: any) => r.cycle === monthly.id,
  );
  const previewFor = (date: string) =>
    call(
      checker,
      'planning/lines/' +
        monthlyLine.id +
        '/preview?' +
        query +
        '&date=' +
        date +
        '&amount=6000000',
    );
  expect(await previewFor(monthlyStart)).toMatchObject({
    period: monthlyStart.slice(0, 7),
    balanceAfter: '-1000000',
    decision: 'OVERRIDE_REQUIRED',
  });
  expect(await previewFor(monthTwo)).toMatchObject({
    period: monthTwo.slice(0, 7),
    balanceAfter: '3000000',
    decision: 'AVAILABLE',
  });
  const reqBody = {
    line: monthlyLine.id,
    amount: '6000000',
    reason: 'Check selected month',
  };
  const monthOneRequest = await prepare(
    'REQUEST',
    'January purchase',
    reqBody,
    monthlyStart,
  );
  await submit(monthOneRequest);
  await review(monthOneRequest, checker, 409);
  expect(
    (await approve('REQUEST', 'February purchase', reqBody, monthTwo)).state,
  ).toBe('APPROVED');
  // Recreate the preceding schema and a missing carry-forward in the isolated company.
  await db.transaction(async (m) => {
    const migration = new FinanceBudgetAndAssuranceControls1800800000000();
    const runner = m.queryRunner!;
    await migration.down(runner);
    await m.query(
      'DELETE FROM finance_budget_reservations WHERE source=$1 AND line_id IN (SELECT id FROM finance_budget_lines WHERE cycle=$2)',
      [outstandingRequest.id, nextCycle.id],
    );
    await migration.up(runner);
    const [restored] = await m.query(
      'SELECT h.open_amount::int AS amount FROM finance_budget_lines l CROSS JOIN LATERAL finance_budget_open_at(ARRAY[l.id],$3) h WHERE l.cycle=$1 AND h.source=$2',
      [nextCycle.id, outstandingRequest.id, next],
    );
    expect(restored.amount).toBe(1000000);
    const [policy] = await m.query(
      "SELECT status FROM data_retention_policies WHERE rules->>'approval'=$1",
      [nextRetention.id],
    );
    expect(policy.status).toBe('SCHEDULED');
    const stateMigration = new FinancePlanningAuditStates1800900000000();
    await stateMigration.down(runner);
    await m.query(
      "UPDATE regulatory_return_submissions SET status='SUBMITTED',acknowledged_at=NULL WHERE id=$1",
      [receipt.id],
    );
    await m.query(
      "UPDATE regulatory_returns SET status='SUBMITTED' WHERE id=$1",
      [empty.id],
    );
    await m.query(
      "UPDATE regulatory_obligation_instances SET status='SUBMITTED',completed_at=NULL WHERE active_return_id=$1",
      [empty.id],
    );
    await stateMigration.up(runner);
  });
  await checkAuditStates();
  expect(await readAck()).toMatchObject({
    receipt: 'ACKNOWLEDGED',
    filing: 'ACKNOWLEDGED',
    calendar: 'ACKNOWLEDGED',
    completed: receipt.submitted_at,
  });
}
