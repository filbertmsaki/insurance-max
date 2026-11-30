import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import type { Evidence } from '../../src/modules/tenant/finance/accounting/general-ledger/finance-gl-program';

type Request = (
  user: string,
  path: string,
  body?: Record<string, any>,
) => Promise<any>;

export async function exerciseRevaluationControls(f: {
  call: Request;
  post: Request;
  maker: string;
  checker: string;
  deputy: string;
  db: DataSource;
  query: string;
  today: string;
  tomorrow: string;
  until: string;
  document: Evidence;
  contextPin: { contextId: string; contextHash: string };
  feeInput: Record<string, unknown>;
  branches: { id: string }[];
}) {
  const { call, post, maker, checker, today, tomorrow, document } = f;
  const [hq, coast] = f.branches.map(({ id }) => ({
    BRANCH: id,
    COST_CENTRE: 'HQ',
  }));
  const approve = async (id: string) => {
    const [candidate] = await f.db.query(
      'SELECT subject_hash FROM finance_journal_candidates WHERE id=$1',
      [id],
    );
    const path = 'foundation/operating-postings/' + id + '/approve';
    const body = { subjectHash: candidate.subject_hash };
    await post(f.deputy, path, body);
    return (await post(checker, path, body)).journalId as string;
  };
  const rate = async (version: number, amount: string) => {
    const r = await post(maker, 'foundation/exchange-rates', {
      version,
      input: {
        ...f.contextPin,
        transactionCurrency: 'USD',
        rate: amount,
        rateDate: today,
        validTo: f.until,
        source: 'BANK',
        sourceReference: 'Closing quote ' + version,
        evidenceHash: document.hash,
      },
    });
    await post(checker, 'foundation/documents/' + r.id + '/reviews', {
      subjectHash: r.subjectHash,
      evidenceHash: document.hash,
      decision: 'REVIEWED',
    });
  };
  const valuation = async (code: string, role: string, dimensions = hq) => {
    const program = await post(maker, 'foundation/gl/programs', {
      input: {
        code,
        kind: 'REVALUATION',
        definition: {
          start: today,
          end: f.until,
          currency: 'USD',
          owner: 'FINANCE_IAS21',
          monetaryRole: role,
          gainRole: 'FEES',
          lossRole: 'INTERNET',
          openingForeign: '0',
          openingFunctional: '0',
          description: 'Month-end monetary position',
          dimensions,
          evidence: document,
        },
      },
    });
    const path = 'foundation/gl/programs/' + program.id;
    await post(checker, path + '/decisions', {
      action: 'APPROVE',
      subjectHash: program.subject_hash,
    });
    return (
      await post(maker, path + '/occurrences', {
        input: {
          subjectHash: program.subject_hash,
          date: today,
          stage: 'REVALUE',
        },
      })
    ).id as string;
  };
  const ar = async (currency: string, to = today) => {
    const { control } = await call(
      checker,
      'customer-accounts/reports?' +
        f.query +
        '&from=' +
        today +
        '&to=' +
        to +
        '&currency=' +
        currency,
    );
    return {
      ledger: Number(control.ledger),
      fx: Number(control.fx_revaluation),
      customer: Number(control.customer_net),
      expected: Number(control.control_expected),
      difference: Number(control.difference),
      status: control.status,
    };
  };
  const ap = async (to = today) => {
    const report = await call(
      checker,
      'payables/reports?' +
        f.query +
        '&from=' +
        today +
        '&to=' +
        to +
        '&currency=USD',
    );
    const control = report.controls.find(
      (row: { account: string }) => row.account === '211001',
    );
    expect(report.functionalCurrency).toBe('TZS');
    expect(control.unresolvedConversion).toBe(false);
    return {
      gl: Number(control.generalLedger),
      historical: Number(control.supplierAtPostingRates),
      fx: Number(control.exchangeRevaluation),
      carrying: Number(control.supplierLedger),
      difference: Number(control.difference),
      statementUSD: Number(report.closing),
    };
  };
  const apRecord = async (
    kind: string,
    reference: string,
    details: Record<string, unknown>,
    currency = 'TZS',
    supplierId?: string,
    dimensions: Record<string, string> = hq,
  ) => {
    const r = await post(
      maker,
      kind === 'OPENING_IMPORT' ? 'payables/opening-imports' : 'payables',
      {
        input: {
          kind,
          reference,
          details,
          currency,
          supplierId,
          date: today,
          dimensions,
          evidence: document,
          requestKey: randomUUID(),
        },
      },
    );
    await post(checker, 'payables/' + r.id + '/review', {
      decision: 'APPROVE',
      reason: 'Reviewed source record',
    });
    return r.id as string;
  };
  const manual = async (
    currency: string,
    amount: string,
    dimensions = coast,
  ) => {
    const c = await post(maker, 'foundation/gl/vouchers', {
      input: {
        reference: 'FX-CONTROL-' + currency + '-' + dimensions.BRANCH,
        date: today,
        currency,
        description: 'Unmatched entry on the control accounts',
        evidence: document,
        lines: [
          { role: 'AR', debit: amount, credit: '0', dimensions },
          { role: 'TRADE_AP', debit: '0', credit: amount, dimensions },
        ],
      },
    });
    return approve(c.id);
  };
  const reverse = (journal: string, date: string) =>
    post(maker, 'foundation/gl/journals/' + journal + '/reverse', {
      input: {
        reference: 'CORRECT-' + journal,
        date,
        description: 'Reverse the reviewed posting',
        evidence: document,
      },
    });

  await rate(1, '2500');
  const policy = await post(maker, 'customer-accounts', {
    input: {
      kind: 'POLICY',
      reference: 'USD receivables',
      date: today,
      currency: 'USD',
      requestKey: randomUUID(),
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
      },
      lossRates: ['2', '5', '10', '25', '50'],
      reminderDays: [],
    },
  });
  await post(checker, 'customer-accounts/' + policy.id + '/approve', {
    reason: 'Review USD receivables policy',
  });
  const invoice = await call(maker, 'invoices', {
    ...f.feeInput,
    currency: 'USD',
    items: [
      {
        item_type: 'FEE',
        item_name: 'USD service',
        quantity: 1,
        unit_amount: 10,
        total_amount: 10,
      },
    ],
  });
  const issued = await call(maker, 'invoices/' + invoice.id + '/issue', {
    expected_state_version: invoice.state_version,
    idempotency_key: randomUUID(),
    finance_dimensions: hq,
  });
  await approve(issued.journal_candidate_id);
  const local = {
    ledger: 0,
    fx: 0,
    customer: 0,
    expected: 0,
    difference: 0,
    status: 'MATCHED',
  };
  const foreign = { ...local, ledger: 10, customer: 10, expected: 10 };
  await rate(2, '2600');
  const arCandidate = await valuation('HQ-AR-CLOSE', 'AR');
  expect(await ar('TZS')).toEqual(local);
  expect(await ar('USD')).toEqual(foreign);
  const arJournal = await approve(arCandidate);
  expect(await ar('TZS')).toEqual({ ...local, fx: 1000 });
  expect(await ar('USD')).toEqual(foreign);

  await apRecord('SETTINGS', 'AP', {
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
        transactionClass: 'SERVICE',
        vatBps: 0,
        withholdingBps: 0,
      },
    ],
  });
  const categoryId = await apRecord('CATEGORY', 'SERVICES', {
    name: 'Services',
  });
  const supplier = await apRecord(
    'SUPPLIER',
    'USD-SUPPLIER',
    {
      name: 'USD supplier',
      tin: 'TEST-100',
      address: 'Dar es Salaam',
      email: 'accounts@example.invalid',
      taxClass: 'STANDARD',
      categoryId,
    },
    'USD',
  );
  const bill = async (reference: string, amount: string, dimensions = hq) => {
    const id = await apRecord(
      'BILL',
      reference,
      {
        description: 'USD service',
        lines: [
          {
            item: 'SERVICE',
            description: 'Service',
            quantity: '1',
            unitPrice: amount,
            role: 'INTERNET',
            transactionClass: 'SERVICE',
          },
        ],
      },
      'USD',
      supplier,
      dimensions,
    );
    await approve((await post(maker, 'payables/' + id + '/post')).candidate_id);
  };
  await bill('HQ-USD-10', '10');
  await rate(3, '2700');
  const apCandidate = await valuation('HQ-AP-CLOSE', 'TRADE_AP');
  expect(await ap()).toEqual({
    gl: 26000,
    historical: 26000,
    fx: 0,
    carrying: 26000,
    difference: 0,
    statementUSD: 10,
  });
  const apJournal = await approve(apCandidate);
  expect(await ap()).toEqual({
    gl: 27000,
    historical: 26000,
    fx: 1000,
    carrying: 27000,
    difference: 0,
    statementUSD: 10,
  });

  // The second branch has USD 2 in AP and an extra USD 1 posted directly to the GL.
  await bill('COAST-USD-2', '2', coast);
  const unmatchedUsd = await manual('USD', '1');
  const unmatchedHq = await manual('USD', '1', hq);
  const importUnmatched = (
    amount: string,
    carrying: string,
    branchCode?: string,
  ) =>
    apRecord(
      'OPENING_IMPORT',
      'CUTOVER-' + carrying,
      {
        description: 'Unpaid external invoice',
        controlRole: 'TRADE_AP',
        lines: [
          {
            supplierCode: 'USD-SUPPLIER',
            reference: 'OLD-' + carrying,
            invoiceDate: today,
            dueDate: tomorrow,
            currency: 'USD',
            amount,
            functionalAmount: carrying,
            branchCode,
          },
        ],
      },
      'TZS',
      undefined,
      {},
    );
  const voidImport = (id: string) =>
    post(checker, 'payables/' + id + '/void-opening', {
      reason: 'Correct unused cutover breakdown',
      evidence: document,
    });
  // The older import format identified the supplier, amount and currency only.
  const oldImport = await importUnmatched('2', '5400');
  await rate(4, '2400');
  const coastJournal = await approve(
    await valuation('COAST-AP-CLOSE', 'TRADE_AP', coast),
  );
  expect(await ap()).toEqual({
    gl: 36900,
    historical: 36800,
    fx: 100,
    carrying: 36900,
    difference: 0,
    statementUSD: 14,
  });
  await voidImport(oldImport);
  // This cutover already includes the coastal revaluation. Replacing the HQ close
  // must value only its share of the older, unbranched supplier import.
  const revaluedImport = await importUnmatched('2', '5100');
  await approve((await reverse(apJournal, today)).id);
  await rate(5, '2700');
  const replacement = await approve(
    await valuation('HQ-AP-RECLOSE', 'TRADE_AP'),
  );
  expect(await ap()).toEqual({
    gl: 36900,
    historical: 36500,
    fx: 400,
    carrying: 36900,
    difference: 0,
    statementUSD: 14,
  });
  await voidImport(revaluedImport);
  await approve((await reverse(unmatchedHq, today)).id);
  expect(await ap()).toEqual({
    gl: 34200,
    historical: 31400,
    fx: 400,
    carrying: 31800,
    difference: 2400,
    statementUSD: 12,
  });
  expect(await ar('USD')).toEqual({
    ...foreign,
    ledger: 11,
    difference: 1,
    status: 'DIFFERENCE',
  });
  const reviewedImport = await importUnmatched('1', '2400', 'GLCOAST');
  expect(await ap()).toEqual({
    gl: 34200,
    historical: 33800,
    fx: 400,
    carrying: 34200,
    difference: 0,
    statementUSD: 13,
  });
  const [imported] = await f.db.query(
    `SELECT i.data->'dimensions'->>'BRANCH' branch FROM finance_ap_opening_items o
    JOIN finance_ap_records i ON i.id=o.item_id WHERE o.import_id=$1`,
    [reviewedImport],
  );
  expect(imported.branch).toBe(coast.BRANCH);
  await voidImport(reviewedImport);
  // A bill posted after the close, even on the same day, keeps its own carrying amount.
  await rate(6, '2500');
  await bill('COAST-LATE-USD-1', '1', coast);
  const unmatchedTzs = await manual('TZS', '37');
  const todayAp = {
    gl: 36737,
    historical: 33900,
    fx: 400,
    carrying: 34300,
    difference: 2437,
    statementUSD: 13,
  };
  const todayAr = {
    ...local,
    ledger: 37,
    fx: 1000,
    difference: 37,
    status: 'DIFFERENCE',
  };
  expect(await ap()).toEqual(todayAp);
  expect(await ar('TZS')).toEqual(todayAr);

  for (const journal of [
    arJournal,
    replacement,
    coastJournal,
    unmatchedUsd,
    unmatchedTzs,
  ]) {
    const reversal = await reverse(journal, tomorrow);
    if (journal === arJournal)
      expect(await ar('TZS', tomorrow)).toEqual(todayAr);
    await approve(reversal.id);
  }
  expect(await ar('TZS', tomorrow)).toEqual(local);
  expect(await ar('USD', tomorrow)).toEqual(foreign);
  expect(await ap(tomorrow)).toEqual({
    gl: 33900,
    historical: 33900,
    fx: 0,
    carrying: 33900,
    difference: 0,
    statementUSD: 13,
  });
  expect(await ap()).toEqual(todayAp);
  expect(await ar('TZS')).toEqual(todayAr);
}
