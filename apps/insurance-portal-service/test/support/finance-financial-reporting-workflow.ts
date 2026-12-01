import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { receiveTestReport } from './finance-smtp-fixture';
import { PDFDocument } from 'pdf-lib';
import { Workbook } from 'exceljs';
import type { SupportingFact } from '@insurance-max/contracts';
import { CompaniesService } from '../../src/modules/platform/companies/companies.service';
import { DataAccessScopeService } from '../../src/modules/shared/authorization/data-access-scope.service';
import { FinancialReportingService } from '../../src/modules/tenant/finance/financial-reporting/financial-reporting.service';
import { FinancialReportAutomation } from '../../src/modules/tenant/finance/financial-reporting/report-automation.service';
import type { INestApplication } from '@nestjs/common';
import { FinancialReportDistribution } from '../../src/modules/tenant/finance/financial-reporting/report-distribution.service';
import { FinanceFinancialReporting1800500000000 } from '../../src/database/migrations/1800500000000-FinanceFinancialReporting';
import { FinanceReportingCorrections1800600000000 } from '../../src/database/migrations/1800600000000-FinanceReportingCorrections';
import { activePostingBook } from '../../src/modules/tenant/finance/accounting/general-ledger/finance-book-request';
import { periodRates } from '../../src/modules/tenant/finance/financial-reporting/report-scheduled-inputs';
import { storeVersion } from '../../src/modules/tenant/finance/financial-reporting/report-archive';
import type { exerciseGeneralLedger } from './finance-general-ledger-workflow';
type Fixture = Pick<
  Parameters<typeof exerciseGeneralLedger>[0],
  | 'call'
  | 'post'
  | 'db'
  | 'maker'
  | 'checker'
  | 'deputy'
  | 'scope'
  | 'query'
  | 'today'
  | 'since'
  | 'monthStart'
  | 'document'
  | 'branches'
  | 'company'
  | 'contextPin'
> & {
  app: INestApplication;
  tomorrow: string;
  department: string;
  branchRead: (b: string, p: string, status?: number) => Promise<any>;
};
export async function verifySubledgerStatements(
  f: Pick<
    Fixture,
    'db' | 'call' | 'post' | 'maker' | 'checker' | 'query' | 'since' | 'today'
  >,
  section: 'assets' | 'payables',
) {
  const { call, post, maker, checker, query, since, today } = f,
    prefix = 'financial-reporting';
  const w = await call(checker, prefix + '?' + query);
  const mapping = await post(maker, prefix + '/mappings', {
    input: {
      basis: 'Book financial statements',
      effective: since,
      accounts: w.accounts.map((a: any) => ({ ...a, flow: 'OPERATING' })),
    },
  });
  await post(checker, prefix + '/versions/' + mapping.id + '/review', {
    input: {
      decision: 'APPROVED',
      hash: mapping.subject_hash,
      reason: 'Reviewed source schedule test',
    },
  });
  const pack = await post(maker, prefix + '/statements', {
    input: {
      from: since,
      to: today,
      notes: [],
      comparisonReason: 'First reporting period',
    },
  });
  const archived = (
    await call(
      checker,
      prefix + '/versions/' + pack.id + '/report?' + query + '&section=all',
    )
  ).tables;
  const params = query + '&from=' + since + '&to=' + today + '&currency=TZS';
  const posted = new Set(archived.ledger.map((r: any) => r.reference));
  const [{ facts }]: { facts: SupportingFact[] }[] = await f.db.query(
    "SELECT payload#>'{pack,supportingFacts}' facts FROM finance_fr_documents WHERE id=$1",
    [pack.id],
  );
  for (const key of section === 'assets'
    ? ['assets']
    : ['payables', 'receivables']) {
    const activity = archived[key].filter((r: any) =>
      r.key.startsWith('activity/'),
    );
    expect(
      activity.some((r: any) => r.journals?.some((j: string) => posted.has(j))),
    ).toBe(true);
    expect(
      activity.every(
        (r: any) =>
          r.currency &&
          r.reportingCurrency === 'TZS' &&
          (r.currency !== 'TZS' ||
            Number(r.amount) === Number(r.reportingAmount)),
      ),
    ).toBe(true);
    const unknown = await call(
      checker,
      prefix +
        '/versions/' +
        pack.id +
        '/report?' +
        query +
        '&section=' +
        key +
        '&dimension=BRANCH&value=' +
        randomUUID(),
    );
    expect(unknown.tables[key]).toEqual([]);
    // A single settlement or certified opening journal can contain several branches.
    // The owning document determines which supporting schedule contains its activity.
    const entries = facts.filter(
      (source) =>
        source.section === key &&
        source.day >= since &&
        source.day <= today &&
        !(source.opening && source.day === since) &&
        source.dimensions.BRANCH &&
        source.journals.some((j) => posted.has(j)),
    );
    expect(entries.map((source) => source.section)).toContain(key);
    for (const branch of new Set(
      entries.map((source) => source.dimensions.BRANCH!),
    )) {
      const sliced = await call(
        checker,
        prefix +
          '/versions/' +
          pack.id +
          '/report?' +
          query +
          '&section=' +
          key +
          '&dimension=BRANCH&value=' +
          branch,
      );
      const scoped = sliced.tables[key].filter((r: any) =>
        r.key.startsWith('activity/'),
      );
      expect(scoped.every((r: any) => r.dimensions.BRANCH === branch)).toBe(
        true,
      );
      for (const source of entries.filter(
        (e) => e.dimensions.BRANCH === branch,
      )) {
        expect(scoped).toContainEqual(
          expect.objectContaining({
            reference: source.reference,
            amount: source.amount,
            journals: source.journals,
          }),
        );
      }
    }
  }
  if (section === 'assets') {
    const register = await call(checker, 'fixed-assets/reports?' + params);
    expect(register.assets.length).toBeGreaterThan(0);
    expect(
      archived.assets.filter((r: any) => r.key.startsWith('asset/')),
    ).toHaveLength(register.assets.length);
    expect(archived.assets.find((r: any) => r.key === 'closing').amount).toBe(
      register.closing,
    );
  } else {
    const ap = await call(checker, 'payables/reports?' + params);
    expect(ap.entries.length).toBeGreaterThan(0);
    expect(
      archived.payables.filter((r: any) => r.key.startsWith('activity/TZS/')),
    ).toHaveLength(ap.entries.length);
    const ar = await call(checker, 'customer-accounts/reports?' + params);
    expect(ar.lines.length).toBeGreaterThan(0);
    expect(
      archived.receivables.filter((r: any) =>
        r.key.startsWith('activity/TZS/'),
      ),
    ).toHaveLength(ar.lines.length);
    for (const item of ar.aging)
      expect(
        archived.receivables.find(
          (r: any) => r.key === 'TZS/' + item.customer_id,
        ).amount,
      ).toBe(item.outstanding);
  }
}
export async function exerciseFinancialReporting(f: Fixture) {
  const { call, post, maker, checker, deputy, scope, db } = f,
    base = 'financial-reporting/',
    periodEnd = DateTime.fromISO(f.today).endOf('month').toISODate()!;
  const submit = (path: string, input: any, who = maker, status?: number) =>
    post(who, base + path, { input }, status);
  const approve = (v: any, who = checker, status?: number) =>
    submit(
      'versions/' + v.id + '/review',
      {
        hash: v.subject_hash,
        decision: 'APPROVED',
        reason: 'Finance verified the figures and evidence',
      },
      who,
      status,
    );
  const workspace = () => call(checker, 'financial-reporting?' + f.query);
  const view = (v: any, section = 'all', extra = '') =>
    call(
      checker,
      base +
        'versions/' +
        v.id +
        '/report?' +
        f.query +
        '&section=' +
        section +
        extra,
    );
  await db.transaction(async (m) => {
    const runner = m.queryRunner!,
      initial = new FinanceFinancialReporting1800500000000(),
      corrections = new FinanceReportingCorrections1800600000000();
    await corrections.down(runner);
    await initial.down(runner);
    await initial.up(runner);
    await corrections.up(runner);
  });
  const quote = await post(maker, 'foundation/exchange-rates', {
    version: 1,
    input: {
      ...f.contextPin,
      transactionCurrency: 'USD',
      rate: '2500',
      rateDate: f.today,
      validTo: f.tomorrow,
      source: 'BANK',
      sourceReference: 'Reviewed test quotation',
      evidenceHash: f.document.hash,
    },
  });
  await post(checker, 'foundation/documents/' + quote.id + '/reviews', {
    subjectHash: quote.subjectHash,
    evidenceHash: f.document.hash,
    decision: 'REVIEWED',
  });
  await db.transaction(async (m) => {
    const book = (await activePostingBook(
      m,
      f.company,
      'SHARE',
      scope.bookId,
    ))!;
    const actual = await periodRates(m, book, f.today, f.today, 'TZS', 'USD');
    expect([
      actual.openingRate,
      actual.averageRate,
      actual.closingRate,
    ]).toEqual(['0.0004', '0.0004', '0.0004']);
    await expect(
      periodRates(m, book, f.today, f.tomorrow, 'TZS', 'USD'),
    ).rejects.toThrow('covering the period');
  });
  const w = await workspace();
  expect(w.accounts.find((a: any) => a.account === '1100').section).toBe(
    'CASH',
  );
  await submit(
    'mappings',
    {
      effective: f.since,
      basis: 'Test rejection',
      accounts: w.accounts.map((a: any) =>
        a.account === '1100' ? { ...a, section: 'ASSET' } : a,
      ),
    },
    maker,
    400,
  );
  const classification: Record<string, string> = {
    '1100': 'CASH',
    '112001': 'CASH',
    '411001': 'INSURANCE_REVENUE',
    '510001': 'INSURANCE_EXPENSE',
    '510002': 'REINSURANCE',
    '412001': 'INVESTMENT',
    '612001': 'INSURANCE_FINANCE',
    '710001': 'TAX_EXPENSE',
    '312001': 'RETAINED',
  };
  const mapping = await submit('mappings', {
    effective: f.since,
    basis: 'IFRS fixture',
    accounts: w.accounts.map((a: any) => ({
      ...a,
      section: classification[a.account] ?? a.section,
      flow: a.account === '412001' ? 'INVESTING' : 'OPERATING',
      category:
        a.account === '710001'
          ? 'INCOME_TAX'
          : a.account === '412001'
            ? 'INVESTING'
            : a.category,
      tax: a.account === '710001' ? 'INCOME_TAX' : 'NONE',
    })),
  });
  await approve(mapping, maker, 403);
  await approve(mapping);
  const priorEnd = DateTime.fromISO(f.monthStart)
    .minus({ days: 1 })
    .toISODate()!;
  const prior = await submit('statements', {
    from: f.since,
    to: priorEnd,
    comparisonReason: 'First reporting period',
    notes: [],
  });
  expect((await view(prior)).issues).toEqual([]);
  await approve(prior);
  const [product, secondProduct] = await db.query(
    "SELECT id FROM insurance_products WHERE company_id=$1 AND product_code IN ('PROP','MAR') ORDER BY product_code DESC",
    [f.company],
  );
  const [secondDepartment] = await db.query(
    "SELECT id FROM departments WHERE company_id=$1 AND code='FINQA_OPS'",
    [f.company],
  );
  const dim = {
    BRANCH: f.branches[0].id,
    COST_CENTRE: 'HQ',
    PRODUCT: product.id,
    DEPARTMENT: f.department,
  };
  async function voucher(
    ref: string,
    amounts: [string, number][],
    date = f.today,
    accept = true,
    dimensions = dim,
  ) {
    const candidate = await post(maker, 'foundation/gl/vouchers', {
      input: {
        reference: ref,
        date,
        currency: 'TZS',
        description: ref,
        evidence: f.document,
        lines: amounts.map(([role, n]) => ({
          role,
          debit: String(Math.max(n, 0)),
          credit: String(Math.max(-n, 0)),
          dimensions,
        })),
      },
    });
    if (!accept) return candidate;
    const url = 'foundation/operating-postings/' + candidate.id + '/approve',
      body = { subjectHash: candidate.hash };
    await post(deputy, url, body);
    return (await post(checker, url, body)).journalId;
  }
  const allocation = await post(maker, 'foundation/gl/vouchers', {
    input: {
      reference: 'FR portfolio cost split',
      description: 'Allocate shared IT cost to Marine operations',
      date: f.today,
      currency: 'TZS',
      evidence: f.document,
      lines: [
        {
          role: 'INTERNET',
          debit: '1000',
          credit: '0',
          dimensions: {
            ...dim,
            PRODUCT: secondProduct.id,
            DEPARTMENT: secondDepartment.id,
            COST_CENTRE: 'WEST',
          },
        },
        { role: 'INTERNET', debit: '0', credit: '1000', dimensions: dim },
      ],
    },
  });
  const allocatePath =
    'foundation/operating-postings/' + allocation.id + '/approve';
  await post(deputy, allocatePath, { subjectHash: allocation.hash });
  const allocated = await post(checker, allocatePath, {
    subjectHash: allocation.hash,
  });
  expect(allocated.journalId).toBeTruthy();
  const j = await voucher('FR sample insurer posting', [
    ['INSURANCE_REVENUE', -2500000000],
    ['SERVICE_COST', 1600000000],
    ['REINS_COST', 200000000],
    ['INVEST_INCOME', -120000000],
    ['INS_FINANCE', 40000000],
    ['INTERNET', 350000000],
    ['TAX_COST', 129000000],
    ['FEES', 100],
    ['CRDB', 300999900],
  ]);
  await voucher('FR internal transfer', [
    ['CRDB', 50],
    ['CASH', -50],
  ]);
  await voucher(
    'FR unapproved journal',
    [
      ['INTERNET', 900],
      ['CRDB', -900],
    ],
    f.today,
    false,
  );
  const selection = {
    from: f.monthStart,
    to: periodEnd,
    comparisonId: prior.id,
    comparisonReason: 'First partial comparative period after book activation.',
    notes: [
      {
        title: 'Tax charge',
        text: 'Illustrative posted expense',
        accounts: ['710001'],
      },
    ],
  };
  const held = await submit('statements', selection);
  expect((await view(held)).issues.join(' ')).toContain('Classify');
  await approve(held, checker, 409);
  const input = {
    ...selection,
    flows: [
      {
        journal: j,
        operating: '180999900',
        investing: '120000000',
        financing: '0',
        exchange: '0',
        reason: 'Reviewed period cash split',
      },
    ],
  };
  const [pack, again] = await Promise.all([
    submit('statements', input),
    submit('statements', input),
  ]);
  expect(again.id).toBe(pack.id);
  const report = await view(pack);
  expect(report.identity).toMatchObject({
    legalEntityId: scope.legalEntityId,
    bookId: scope.bookId,
    bookCode: 'PRIMARY',
  });
  expect(report.versionHash).toBe(pack.subject_hash);
  expect(report.issues).toEqual([]);
  const amount = (section: string, key: string) =>
    report.tables[section].find((r: any) => r.key === key)?.amount;
  expect([
    amount('profit', 'INSURANCE_REVENUE'),
    amount('profit', 'SERVICE_RESULT'),
    amount('profit', 'BEFORE_TAX'),
    amount('profit', 'PROFIT'),
  ]).toEqual(['2500000000', '700000000', '430000000', '301000000']);
  expect([
    amount('position', 'POSITION_DIFFERENCE'),
    amount('cash', 'CASH_DIFFERENCE'),
    amount('cash', 'CLOSING_CASH'),
    amount('equity', 'TOTAL_EQUITY'),
  ]).toEqual(['0', '0', '301000000', '301000000']);
  expect(
    report.tables.ledger.some((r: any) => r.label === 'FR unapproved journal'),
  ).toBe(false);
  expect(amount('product', product.id)).toBe('301000900');
  expect(amount('product', secondProduct.id)).toBe('-1000');
  expect(amount('department', secondDepartment.id)).toBe('-1000');
  expect(amount('costCentre', 'WEST')).toBe('-1000');
  expect(
    report.tables.department.find((r: any) => r.key === f.department),
  ).toBeDefined();
  expect(
    report.tables.costCentre.find((r: any) => r.key === 'HQ'),
  ).toBeDefined();
  expect(
    report.tables.branch.find((r: any) => r.key === f.branches[0].id),
  ).toBeDefined();
  expect(amount('tax', '710001')).toBe('129000000');
  expect(amount('insurance', 'SERVICE_RESULT')).toBe('700000000');
  expect(
    report.tables.profit.find((r: any) => r.key === 'PROFIT').previous,
  ).toBe('0');
  const beforeDay = DateTime.fromISO(f.today).minus({ days: 1 }).toISODate()!;
  const earlier = await submit('statements', {
    from: f.since,
    to: beforeDay,
    comparisonReason: 'Daily cutoff control',
    notes: [],
  });
  expect(
    (await view(earlier, 'ledger')).tables.ledger.some(
      (r: any) => r.reference === j,
    ),
  ).toBe(false);
  await approve(pack);
  await approve(pack);
  await expect(
    db.query(
      "UPDATE finance_fr_documents SET payload='{}'::jsonb WHERE id=$1",
      [pack.id],
    ),
  ).rejects.toThrow('immutable');
  const presentation = {
    currency: 'USD',
    openingRate: '0.0004',
    closingRate: '0.0004',
    averageRate: '0.0004',
    equityRate: '0.0004',
    rateEvidence: 'Fixture board-approved presentation rates',
  };
  const usdPrior = await submit('statements', {
    from: f.since,
    to: priorEnd,
    comparisonReason: 'First comparative in USD',
    notes: [],
    presentation,
  });
  await approve(usdPrior);
  const usd = await submit('statements', {
    ...input,
    comparisonId: usdPrior.id,
    presentation,
  });
  await approve(usd);
  const translated = await view(usd, 'profit');
  expect(translated.currency).toBe('USD');
  expect(
    translated.tables.profit.find((r: any) => r.key === 'PROFIT').amount,
  ).toBe('120400');
  const custom = await submit('templates', {
    name: 'Insurance service result',
    rows: [
      {
        key: 'revenue',
        label: 'Revenue',
        accounts: ['411001'],
        terms: [],
        measure: 'NET',
        sign: -1,
      },
      {
        key: 'cost',
        label: 'Service cost',
        accounts: ['510001', '510002'],
        terms: [],
        measure: 'NET',
        sign: 1,
      },
      {
        key: 'result',
        label: 'Insurance service result',
        accounts: [],
        terms: [
          { row: 'revenue', weight: '1' },
          { row: 'cost', weight: '-1' },
        ],
        measure: 'NET',
        sign: 1,
      },
    ],
    groupBy: 'PRODUCT',
    filters: {},
    columns: ['amount', 'previous', 'variance'],
  });
  await approve(custom);
  expect(
    (await view(pack, 'custom', '&templateId=' + custom.id)).tables.custom.find(
      (r: any) => r.key === product.id + '/result',
    ).amount,
  ).toBe('700000000');
  const readPath = base + 'versions/' + pack.id;
  await f.branchRead(
    f.branches[1].id,
    readPath + '/report?' + f.query + '&section=all',
    403,
  );
  const scoped = await f.branchRead(
    f.branches[1].id,
    readPath + '/report?' + f.query + '&section=custom&templateId=' + custom.id,
  );
  expect(
    scoped.tables.custom.find((r: any) => Number(r.amount) !== 0),
  ).toBeUndefined();
  const restricted = await f.branchRead(
    f.branches[1].id,
    readPath + '/export?' + f.query + '&section=ledger&format=CSV',
  );
  expect(restricted.toString()).not.toContain('FR sample insurer posting');
  const file = (format: string) =>
    call(
      checker,
      readPath + '/export?' + f.query + '&section=profit&format=' + format,
    );
  expect((await file('CSV')).toString()).toContain('301000000');
  expect(
    (await PDFDocument.load(await file('PDF'))).getPageCount(),
  ).toBeGreaterThan(0);
  const workbook = new Workbook();
  await workbook.xlsx.load(await file('XLSX'));
  expect(workbook.worksheets[0].getSheetValues().flat()).toContain(301000000);
  const schedule = await submit('schedules', {
    section: 'custom',
    templateId: custom.id,
    firstPeriod: f.monthStart,
    format: 'PDF',
    frequency: 'MONTHLY',
    recipients: [checker],
  });
  const messages: Buffer[] = [];
  const mail = {
      sendMail: jest.fn(async (options: any) => {
        messages.push(await receiveTestReport(options));
      }),
    },
    dist = new FinancialReportDistribution(
      db,
      mail as any,
      { get: () => 'https://insurance.example' } as any,
      new FinancialReportAutomation(
        db,
        f.app.get(CompaniesService),
        f.app.get(FinancialReportingService),
        f.app.get(DataAccessScopeService),
      ),
    );
  const due = DateTime.fromISO(periodEnd, { zone: 'Africa/Dar_es_Salaam' })
    .plus({ days: 1 })
    .startOf('day')
    .plus({ hours: 1 })
    .toJSDate();
  await Promise.all([dist.run(due), dist.run(due)]);
  await dist.run(due);
  expect(mail.sendMail).toHaveBeenCalledTimes(1);
  expect(mail.sendMail.mock.calls[0][0].text).toContain(pack.id);
  expect(messages[0].toString()).toContain(
    'Approved financial report available',
  );
  expect(
    (await workspace()).deliveries.find(
      (r: any) => r.schedule_id === schedule.id,
    ).status,
  ).toBe('DELIVERED');
  const duplicate = await submit('schedules', {
    section: 'custom',
    templateId: custom.id,
    firstPeriod: f.monthStart,
    format: 'PDF',
    frequency: 'MONTHLY',
    recipients: [checker],
  });
  expect(duplicate.id).toBe(schedule.id);
  const delayed = await submit('schedules', {
    section: 'profit',
    firstPeriod: f.monthStart,
    format: 'CSV',
    frequency: 'MONTHLY',
    recipients: [checker],
  });
  mail.sendMail.mockRejectedValueOnce(
    Object.assign(new Error('No transport confirmation'), {
      code: 'ETIMEDOUT',
    }),
  );
  await dist.run(due);
  await dist.run(due);
  expect(mail.sendMail).toHaveBeenCalledTimes(2);
  const uncertain = (await workspace()).deliveries.find(
    (r: any) => r.schedule_id === delayed.id,
  );
  expect(uncertain.status).toBe('UNCERTAIN');
  await submit(
    'deliveries/' + uncertain.id + '/resolve',
    {
      delivered: false,
      reason: 'Transport verified the message was never accepted',
    },
    checker,
  );
  await dist.run(due);
  expect(mail.sendMail).toHaveBeenCalledTimes(3);
  await submit('schedules/' + delayed.id + '/stop', {});
  const stale = await submit('statements', {
    ...input,
    notes: [
      ...input.notes,
      { title: 'Pending release', text: 'Before adjusting', accounts: [] },
    ],
  });
  await voucher('FR adjusting journal', [
    ['INTERNET', 1],
    ['CRDB', -1],
  ]);
  await approve(stale, checker, 409);
  const revision = await submit('statements', input);
  expect(revision.version).toBeGreaterThan(pack.version);
  await approve(revision);
  expect(
    (await view(pack, 'profit')).tables.profit.find(
      (r: any) => r.key === 'PROFIT',
    ).amount,
  ).toBe('301000000');
  expect(
    (await view(revision, 'profit')).tables.profit.find(
      (r: any) => r.key === 'PROFIT',
    ).amount,
  ).toBe('300999999');
  await Promise.all([dist.run(due), dist.run(due)]);
  expect(
    mail.sendMail.mock.calls.filter(([msg]) => msg.text.includes(revision.id)),
  ).toHaveLength(1);
  expect(
    mail.sendMail.mock.calls.find(([msg]) =>
      msg.text.includes(revision.id),
    )?.[0].subject,
  ).toContain('Corrected financial report');
  const receipts = (await workspace()).deliveries.filter(
    (d: any) => d.schedule_id === schedule.id,
  );
  expect(receipts.map((d: any) => d.report_id).sort()).toEqual(
    [revision.id, pack.id].sort(),
  );
  const quarterly = await submit('schedules', {
    section: 'profit',
    firstPeriod: f.since,
    format: 'XLSX',
    frequency: 'QUARTERLY',
    recipients: [checker],
    autoPrepare: true,
  });
  const quarterDue = DateTime.fromISO(f.since, {
      zone: 'Africa/Dar_es_Salaam',
    }).plus({ months: 3, hours: 1 }),
    quarterEnd = quarterDue.minus({ days: 1 }).toISODate();
  await Promise.all([
    dist.run(quarterDue.toJSDate()),
    dist.run(quarterDue.toJSDate()),
  ]);
  const after = await workspace();
  expect(
    after.schedules.find((s: any) => s.id === quarterly.id).preparation_error,
  ).toBeNull();
  expect(
    after.documents.filter(
      (v: any) =>
        v.starts === f.since && v.ends === quarterEnd && v.state === 'PENDING',
    ),
  ).toHaveLength(1);
  expect(
    after.deliveries.some((d: any) => d.schedule_id === quarterly.id),
  ).toBe(false);
  const foreignSchedule = await submit('schedules', {
    section: 'profit',
    currency: 'USD',
    firstPeriod: f.since,
    format: 'PDF',
    frequency: 'QUARTERLY',
    recipients: [checker],
    autoPrepare: true,
  });
  const fxInstruction = await submit(
    'schedules/' + foreignSchedule.id + '/inputs',
    {
      from: f.since,
      to: quarterEnd,
      notes: [],
      flows: input.flows,
      presentation,
      comparisonReason: 'First foreign quarter',
    },
  );
  await approve(fxInstruction, maker, 403);
  await approve(fxInstruction);
  await dist.run(quarterDue.toJSDate());
  const fxState = await workspace();
  expect(
    fxState.schedules.find((s: any) => s.id === foreignSchedule.id)
      .preparation_error,
  ).toBeNull();
  const fxDraft = fxState.documents.find(
    (d: any) =>
      d.kind === 'PACK' &&
      d.name.includes('USD') &&
      d.starts === f.since &&
      d.ends === quarterEnd,
  );
  expect(fxDraft.state).toBe('PENDING');
  await approve(fxDraft);
  await Promise.all([
    dist.run(quarterDue.toJSDate()),
    dist.run(quarterDue.toJSDate()),
  ]);
  expect(
    (await workspace()).deliveries.filter(
      (d: any) => d.schedule_id === foreignSchedule.id,
    ),
  ).toHaveLength(1);
  // A separately issued member version exercises cross-entity authorization, rates and eliminations.
  const foreign = await db.transaction(async (m) => {
    const [entity] = await m.query(
      "INSERT INTO finance_legal_entities(tenant_id,entity_code,legal_name,business_profile,state) VALUES($1,'MEMBER','Member Company','INSURER','ACTIVE') RETURNING id",
      [randomUUID()],
    );
    const [book] = await m.query(
      "INSERT INTO finance_accounting_books(tenant_id,legal_entity_id,book_code,state) SELECT tenant_id,id,'PRIMARY','ACTIVE' FROM finance_legal_entities WHERE id=$1 RETURNING id",
      [entity.id],
    );
    const [record] = await m.query(
      'SELECT payload FROM finance_fr_documents WHERE id=$1',
      [pack.id],
    );
    record.payload.pack.currency = 'USD';
    const doc = await storeVersion(
      m,
      book.id,
      randomUUID(),
      'PACK',
      'Member financials',
      record.payload,
      selection.from,
      selection.to,
    );
    await m.query(
      "UPDATE finance_fr_documents SET state='APPROVED',reviewer=$2,reason='Audited source',reviewed_at=now() WHERE id=$1",
      [doc.id, randomUUID()],
    );
    return { book: book.id, doc };
  });
  const member = (reportId: string, label: string, rate: string) => ({
    reportId,
    label,
    openingRate: rate,
    closingRate: rate,
    averageRate: rate,
    equityRate: rate,
    ownership: '100',
    rateEvidence: 'Approved fixture FX rates',
    accountMap: {},
  });
  const outgoing = await submit('shares', {
    targetBook: foreign.book,
    sourceReport: pack.id,
    label: 'Parent approved pack',
  });
  await approve(outgoing, maker, 403);
  await approve(outgoing);
  const group = {
    name: 'Insurance group',
    members: [
      member(revision.id, 'Parent', '1'),
      member(foreign.doc.id, 'Member', '2'),
    ],
    notes: [],
    eliminations: [],
  };
  await submit('groups', group, maker, 403);
  // Independently authorize the precise member version for the parent.
  await db.transaction(async (m) => {
    const grant = await storeVersion(
      m,
      foreign.book,
      randomUUID(),
      'SHARE',
      'Group permission',
      {
        targetBook: scope.bookId,
        sourceReport: foreign.doc.id,
        label: 'Member',
      },
    );
    await m.query(
      "UPDATE finance_fr_documents SET state='APPROVED',reviewer=$2,reason='Group mandate',reviewed_at=now() WHERE id=$1",
      [grant.id, randomUUID()],
    );
  });
  const consolidated = await submit('groups', group);
  await approve(consolidated);
  const g = await view(consolidated);
  expect(g.tables.profit.find((r: any) => r.key === 'PROFIT').amount).toBe(
    '902999999',
  );
  expect(
    g.tables.position.find((r: any) => r.key === 'POSITION_DIFFERENCE').amount,
  ).toBe('0');
  const scheduledGroupName = 'Scheduled consolidation';
  const gSchedule = await submit('schedules', {
    section: 'group',
    currency: 'TZS',
    groupName: scheduledGroupName,
    firstPeriod: f.monthStart,
    format: 'XLSX',
    frequency: 'MONTHLY',
    recipients: [checker],
    autoPrepare: true,
  });
  const gInputs = await submit('schedules/' + gSchedule.id + '/inputs', {
    ...group,
    name: scheduledGroupName,
    notes: [
      {
        title: 'Member basis',
        text: 'Members use the same book policy.',
        accounts: [],
      },
      {
        title: 'Income',
        text: 'Approved mapped income',
        accounts: ['411001'],
        measure: 'MOVEMENT',
        sign: -1,
      },
    ],
  });
  await approve(gInputs);
  await dist.run(due);
  const preparedGroup = (await workspace()).documents.find(
    (d: any) => d.kind === 'GROUP' && d.name.startsWith(scheduledGroupName),
  );
  expect(preparedGroup.state).toBe('PENDING');
  expect((await view(preparedGroup, 'notes')).tables.notes).toHaveLength(2);
  await approve(preparedGroup);
  await dist.run(due);
  expect(
    (await workspace()).deliveries.find(
      (d: any) => d.schedule_id === gSchedule.id,
    ).status,
  ).toBe('DELIVERED');
  const waitingGroup = await submit('groups', {
    ...group,
    name: 'Group pending member restatement',
  });
  const approvedMapping = await call(
    checker,
    base + 'versions/' + mapping.id + '?' + f.query,
  );
  const required = await submit('mappings', {
    ...approvedMapping.payload,
    requiredNotes: ['Insurance contracts'],
  });
  await approve(required);
  const incomplete = await submit('statements', input);
  expect((await view(incomplete)).issues).toContain(
    'Complete required disclosure: Insurance contracts.',
  );
  await approve(incomplete, checker, 409);
  const disclosed = await submit('statements', {
    ...input,
    notes: [
      ...input.notes,
      {
        title: 'Insurance contracts',
        text: 'Measurement and accounting policy evidence',
        accounts: ['411001'],
        measure: 'MOVEMENT',
        sign: -1,
      },
    ],
  });
  await approve(disclosed);
  await approve(waitingGroup, checker, 409);
  await submit('groups', group, maker, 409);
  expect(
    (await view(disclosed, 'notes')).tables.notes.find(
      (r: any) => r.label === 'Insurance contracts',
    ).amount,
  ).toBe('2500000000');
}
