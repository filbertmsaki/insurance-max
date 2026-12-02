import type { FinanceBrowserJourney } from './finance-browser-fixture';
import { ReinsuranceBankEvidence1801100000000 } from '../../src/database/migrations/1801100000000-ReinsuranceBankEvidence';
import { closingCheck } from './finance-close-check-fixture';
import { FinanceCashBankControls1800200000000 } from '../../src/database/migrations/1800200000000-FinanceCashBankControls';
import { FinanceCashBankSplitMatches1800300000000 } from '../../src/database/migrations/1800300000000-FinanceCashBankSplitMatches';
import { FinanceCashOpeningCounts1800400000000 } from '../../src/database/migrations/1800400000000-FinanceCashOpeningCounts';
import { randomUUID } from 'node:crypto';
import { fixtureBank } from './finance-bank-observation-fixture';
import type { DataSource } from 'typeorm';
import type { CashBankKind } from '@insurance-max/contracts';
type Request = (
  user: string,
  path: string,
  body?: any,
  status?: number,
) => Promise<any>;
export async function exerciseCashBank(f: {
  browserJourney: FinanceBrowserJourney;
  call: Request;
  post: Request;
  maker: string;
  checker: string;
  deputy: string;
  query: string;
  today: string;
  document: { id: string; hash: string; documentId: string };
  branch: string;
  otherBranch: string;
  db: DataSource;
  bookId: string;
  company: string;
  feeInput: Record<string, unknown>;
  customer: string;
  contextPin: { contextId: string; contextHash: string };
  until: string;
}) {
  const { maker, checker, deputy, today, post, call } = f;
  const workspace = () => call(checker, 'cash-bank?' + f.query);
  const forecastRange = (day: string, through = day) =>
    call(
      checker,
      'cash-bank/forecast?' + f.query + '&from=' + day + '&to=' + through,
    );
  const forecastDay = async (day: string, through = day, currency = 'TZS') =>
    (await forecastRange(day, through)).totals.find(
      (x: any) => x.currency === currency,
    );
  let seq = 0;
  const input = (
    kind: CashBankKind,
    fields: Record<string, string>,
    reference?: string,
    date = today,
  ) => ({
    requestKey: randomUUID(),
    kind,
    fields,
    reference: reference || 'CB-TEST-' + ++seq,
    date,
    evidence: f.document,
    dimensions: { BRANCH: f.branch, COST_CENTRE: 'HQ' },
  });
  async function run(
    kind: CashBankKind,
    fields: Record<string, string>,
    reference?: string,
    date = today,
  ) {
    const v = input(kind, fields, reference, date),
      r = await post(maker, 'cash-bank', { input: v });
    expect((await post(maker, 'cash-bank', { input: v })).id).toBe(r.id);
    const review = 'cash-bank/' + r.id + '/review';
    await post(maker, review, { decision: 'approve' }, 403);
    const checked = await post(checker, review, { decision: 'approve' });
    if (checked.state === 'APPROVED') {
      const sent = await post(maker, 'cash-bank/' + r.id + '/post');
      const w = await workspace(),
        req = w.documents.find((x: any) => x.id === sent.id);
      const path =
          'foundation/operating-postings/' + sent.candidate_id + '/approve',
        body = { subjectHash: req.candidate_hash };
      await post(deputy, path, body);
      const [j, retry] = await Promise.all([
        post(checker, path, body),
        post(checker, path, body),
      ]);
      expect(j.journalId).toBe(retry.journalId);
    }
    return r.id;
  }
  const bank = await run(
      'BANK',
      { name: 'CRDB', branchName: 'Head Office' },
      'CRDB',
    ),
    office = await run(
      'OFFICE',
      { name: 'Head Office', branch: f.branch },
      'HQ',
    );
  const common = {
    name: 'Collections',
    currency: 'TZS',
    branch: f.branch,
    purpose: 'Company cash',
    opening: '0',
  };
  await run('AMEND_BANK', {
    master: bank,
    name: 'CRDB Bank',
    branchName: 'Head Office',
  });
  await run('AMEND_OFFICE', {
    master: office,
    name: 'Head Office Cash Desk',
    branch: f.branch,
  });
  const retired = await run(
    'BANK',
    { name: 'Previous bank', branchName: 'Main' },
    'OLD-BANK',
  );
  await run('CLOSE_MASTER', { master: retired });
  expect(
    (await workspace()).masters.find((x: any) => x.id === retired).active,
  ).toBe(false);
  const bankAccount = await run(
    'ACCOUNT',
    { ...common, type: 'BANK', institution: bank, number: '001', role: 'CRDB' },
    'COLLECTIONS',
  );
  const other = await run(
    'ACCOUNT',
    {
      ...common,
      branch: f.otherBranch,
      type: 'BANK',
      institution: bank,
      number: '002',
      role: 'NMB',
    },
    'OPERATIONS',
  );
  const closeActive = await post(maker, 'cash-bank', {
    input: input('CLOSE_MASTER', { master: bank }),
  });
  await post(
    checker,
    'cash-bank/' + closeActive.id + '/review',
    { decision: 'approve' },
    409,
  );
  await post(maker, 'cash-bank/' + closeActive.id + '/cancel');
  const preview = await call(
    checker,
    'cash-bank/cutover?' +
      f.query +
      '&role=CLAIMS_BANK&currency=TZS&date=' +
      today,
  );
  expect(Number(preview.opening)).toBe(155000000);
  expect(preview.pendingReceipts).toBe(0);
  const priorMonthEnd = new Date(
    Date.parse(today.slice(0, 7) + '-01') - 86400000,
  )
    .toISOString()
    .slice(0, 10);
  const beforeCutover = await forecastDay(priorMonthEnd, today);
  const beforeDayOne = await forecastDay(today);
  const claims = await run(
    'ACCOUNT',
    {
      ...common,
      type: 'BANK',
      institution: bank,
      number: '004',
      role: 'CLAIMS_BANK',
      opening: '155000000',
      openItems: 'OLD-DEPOSIT|10000000\nOLD-PAYMENT|-5000000',
    },
    'CLAIMS',
  );
  const withCutover = await forecastRange(priorMonthEnd, today);
  const scopedForecast = (through: string, branch: string, currency: string) =>
    call(
      checker,
      'cash-bank/forecast?' +
        f.query +
        '&' +
        new URLSearchParams({
          from: priorMonthEnd,
          to: through,
          branch,
          currency,
        }).toString(),
    );
  const treasury = await scopedForecast(today, f.branch, 'TZS');
  expect(treasury.accounts.map((r: { id: string }) => r.id)).toContain(claims);
  expect(
    treasury.accounts.every(
      (r: { branch: string; currency: string }) =>
        r.branch === f.branch && r.currency === 'TZS',
    ),
  ).toBe(true);
  expect(treasury.totals.map((r: { currency: string }) => r.currency)).toEqual([
    'TZS',
  ]);
  expect(
    (await scopedForecast(priorMonthEnd, f.branch, 'TZS')).accounts.map(
      (r: { id: string }) => r.id,
    ),
  ).not.toContain(claims);
  expect((await scopedForecast(today, randomUUID(), 'TZS')).totals).toEqual([]);
  const throughCutover = withCutover.totals.find(
    (x: any) => x.currency === 'TZS',
  );
  expect(
    Number(throughCutover.accountOpenings) -
      Number(beforeCutover.accountOpenings),
  ).toBe(155000000);
  expect(Number(throughCutover.closing) - Number(beforeCutover.closing)).toBe(
    155000000,
  );
  expect(throughCutover.opening).toBe(beforeCutover.opening);
  expect(throughCutover.actualInflow).toBe(beforeCutover.actualInflow);
  const months = withCutover.periods.filter((x: any) => x.currency === 'TZS');
  expect(months[0].accountOpenings).toBe('0');
  expect(months[1].opening).toBe(months[0].closing);
  expect(months[1].accountOpenings).toBe(throughCutover.accountOpenings);
  expect(months[1].closing).toBe(throughCutover.closing);
  const onCutover = await forecastDay(today);
  expect(Number(onCutover.opening) - Number(beforeDayOne.opening)).toBe(
    155000000,
  );
  expect(onCutover.accountOpenings).toBe('0');
  const example = await run('STATEMENT', {
    account: claims,
    from: today,
    to: today,
    opening: '150000000',
    closing: '150000000',
    csv: 'date,reference,amount',
  });
  const comparison = await call(
    checker,
    'cash-bank/statements/' + example + '?' + f.query,
  );
  expect(
    Object.fromEntries(
      [
        'statement',
        'deposits',
        'outstanding',
        'adjusted',
        'ledger',
        'difference',
      ].map((k) => [k, Number(comparison[k])]),
    ),
  ).toEqual({
    statement: 150000000,
    deposits: 10000000,
    outstanding: 5000000,
    adjusted: 155000000,
    ledger: 155000000,
    difference: 0,
  });
  await run('SIGNOFF', { statement: example });
  const usd = await run(
    'ACCOUNT',
    {
      ...common,
      type: 'BANK',
      institution: bank,
      number: '003',
      role: 'USD_BANK',
      currency: 'USD',
    },
    'USD',
  );
  const wallet = await run(
    'ACCOUNT',
    {
      ...common,
      type: 'WALLET',
      institution: bank,
      number: 'WALLET-1',
      role: 'WALLET',
    },
    'MOBILE',
  );
  const till = await run(
    'ACCOUNT',
    {
      ...common,
      type: 'TILL',
      office,
      manager: checker,
      maximum: '2000000',
      minimum: '300000',
      limit: '200000',
      role: 'CASH',
    },
    'TILL',
  );
  await run('CASHIER', { account: till, cashier: maker });
  const cash = async () =>
    Number(
      (await workspace()).accounts.find((x: any) => x.id === till).balance,
    );
  const start = await cash();
  const openedByCashier = await f.browserJourney('cash', [maker, checker], {
    bookId: f.bookId,
    till,
    float: String(start),
    evidence: f.document.id,
  });
  if (!openedByCashier)
    await run('OPEN', { account: till, amount: String(start) });
  const closeEvidence = await closingCheck(f, f.query, today, {
    BRANCH: f.branch,
    COST_CENTRE: 'HQ',
  });
  const tillEvidence = async () =>
    (await closeEvidence.section('CASH')).evidence.find(
      (r: any) => r.id === till,
    );
  expect((await tillEvidence()).open_shift).toBe(true);
  await closeEvidence.blocked(
    'CASH',
    new RegExp((await tillEvidence()).code + ' needs'),
  );
  await post(
    maker,
    'cash-bank',
    {
      input: input('PAYMENT', {
        account: till,
        role: 'INTERNET',
        amount: String(start + 1),
      }),
    },
    409,
  );
  async function approveJournal(id: string) {
    const [candidate] = await f.db.query(
      'SELECT subject_hash hash FROM finance_journal_candidates WHERE id=$1',
      [id],
    );
    const path = 'foundation/operating-postings/' + id + '/approve',
      body = { subjectHash: candidate.hash };
    await post(deputy, path, body);
    return (await post(checker, path, body)).journalId;
  }
  async function customerReceipt(method: string, accountId: string) {
    const invoice = await call(maker, 'invoices', f.feeInput);
    const issue = await call(maker, 'invoices/' + invoice.id + '/issue', {
      expected_state_version: invoice.state_version,
      idempotency_key: randomUUID(),
      finance_dimensions: { COST_CENTRE: 'HQ', BRANCH: f.branch },
    });
    await approveJournal(issue.journal_candidate_id);
    const horizon = new Date(Date.parse(today) + 365 * 86400000)
      .toISOString()
      .slice(0, 10);
    const expected = await forecastDay(today, horizon);
    const payment = await call(maker, 'payment-transactions/manual', {
      invoice_id: invoice.id,
      customer_id: f.customer,
      provider_code: 'MANUAL',
      payment_reference: 'FIN06-' + method,
      payment_method: method,
      currency_code: 'TZS',
      amount: 100,
      payer_name: 'Customer One',
      idempotency_key: randomUUID(),
    });
    const body = {
      payment_transaction_id: payment.id,
      invoice_id: invoice.id,
      allocation_amount: 100,
      idempotency_key: randomUUID(),
    };
    const [receipt, retry] = await Promise.all([
      call(maker, 'receipts/post', body),
      call(maker, 'receipts/post', body),
    ]);
    expect(retry.id).toBe(receipt.id);
    const journal = await approveJournal(receipt.journal_candidate_id);
    const entries = (await workspace()).entries.filter(
      (e: any) => e.journal_id === journal && e.account_id === accountId,
    );
    expect(entries).toHaveLength(1);
    expect(Number(entries[0].amount)).toBe(100);
    const collected = await forecastDay(today, horizon);
    expect(
      Number(expected.expectedInflow) - Number(collected.expectedInflow),
    ).toBe(100);
    expect(Number(collected.actualInflow) - Number(expected.actualInflow)).toBe(
      100,
    );
    expect(collected.closing).toBe(expected.closing);
  }
  await customerReceipt('CASH', till);
  await customerReceipt('MOBILE_MONEY', wallet);
  const walletSettlement = await run('WALLET_SETTLE', {
    account: wallet,
    destination: other,
    role: 'TRANSIT',
    amount: '100',
  });
  await run('RECEIVE', { target: walletSettlement });
  await run(
    'RECEIPT',
    { account: till, role: 'FEES', amount: '1000000' },
    'GENERAL-RECEIPT',
  );
  expect(await cash()).toBe(start + 1000100);
  const apInput = (
    kind: string,
    ref: string,
    details: object,
    party: { supplierId?: string; employeeId?: string } = {},
  ) => ({
    kind,
    reference: ref,
    details,
    date: today,
    currency: 'TZS',
    dimensions: { BRANCH: f.branch, COST_CENTRE: 'HQ' },
    evidence: f.document,
    requestKey: randomUUID(),
    ...party,
  });
  const apReview = async (v: ReturnType<typeof apInput>) => {
    const d = await post(maker, 'payables', { input: v });
    await post(checker, 'payables/' + d.id + '/review', {
      decision: 'APPROVE',
      reason: 'Check source evidence and cash custody',
    });
    return d;
  };
  await apReview(
    apInput('SETTINGS', 'AP', {
      payableRole: 'TRADE_AP',
      employeePayableRole: 'TRADE_AP',
      advanceRole: 'PREPAID',
      imprestRole: 'COMPUTERS',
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
    }),
  );
  const category = await apReview(
    apInput('CATEGORY', 'LOCAL', { name: 'Local suppliers' }),
  );
  const supplier = await apReview(
    apInput('SUPPLIER', 'CASH-SUPPLIER', {
      name: 'Workshop',
      categoryId: category.id,
      tin: 'TEST-100',
      address: 'Dar es Salaam',
      email: 'cash@example.invalid',
      taxClass: 'STANDARD',
    }),
  );
  const advance = await apReview(
    apInput(
      'ADVANCE',
      'Supplier petty cash',
      {
        description: 'Workshop advance',
        amount: '500',
        scheduledDate: today,
        tillId: till,
      },
      { supplierId: supplier.id },
    ),
  );
  await post(maker, 'payables/' + advance.id + '/instructions', {}, 409);
  const native = await post(maker, 'payables/' + advance.id + '/post');
  const nativeJournal = await approveJournal(native.candidate_id);
  expect(
    (await workspace()).entries.filter(
      (e: any) => e.journal_id === nativeJournal && e.account_id === till,
    ),
  ).toHaveLength(1);
  expect(await cash()).toBe(start + 999600);
  await post(
    maker,
    'cash-bank',
    {
      input: input('PAYMENT', {
        account: till,
        role: 'INTERNET',
        amount: '200001',
      }),
    },
    409,
  );
  await run('PAYMENT', { account: till, role: 'INTERNET', amount: '100000' });
  const dispatch = await run('DEPOSIT', {
    account: till,
    destination: bankAccount,
    role: 'TRANSIT',
    amount: '500000',
  });
  expect(
    Number(
      (await workspace()).accounts.find((x: any) => x.id === till).in_transit,
    ),
  ).toBe(500000);
  await run('RECEIVE', { target: dispatch }, 'CRDB-DEPOSIT');
  const beforeReservation = await cash();
  expect(beforeReservation).toBeGreaterThan(300000);
  const reservedDeposit = await post(maker, 'cash-bank', {
    input: input('DEPOSIT', {
      account: till,
      destination: bankAccount,
      role: 'TRANSIT',
      amount: String(beforeReservation - 300000),
    }),
  });
  await post(checker, 'cash-bank/' + reservedDeposit.id + '/review', {
    decision: 'approve',
  });
  const tillPosition = async () =>
    (await workspace()).accounts.find((x: any) => x.id === till);
  const held = await tillPosition();
  expect(Number(held.balance)).toBe(beforeReservation);
  expect(Number(held.available)).toBe(300000);
  expect(held.low_balance).toBe(true);
  await post(maker, 'cash-bank/' + reservedDeposit.id + '/cancel');
  const released = await tillPosition();
  expect(Number(released.available)).toBe(beforeReservation);
  expect(released.low_balance).toBe(false);
  const closingByBranch = async (branch: string) =>
    Number((await scopedForecast(today, branch, 'TZS')).totals[0].closing);
  const beforeDispatch = [
    await closingByBranch(f.branch),
    await closingByBranch(f.otherBranch),
  ];
  const transfer = await run(
    'TRANSFER',
    {
      account: bankAccount,
      destination: other,
      role: 'TRANSIT',
      amount: '50000',
    },
    'NMB-TRANSFER',
  );
  expect(await closingByBranch(f.branch)).toBe(beforeDispatch[0]);
  await run('RECEIVE', { target: transfer }, 'NMB-ARRIVAL');
  expect(await closingByBranch(f.branch)).toBe(beforeDispatch[0] - 50000);
  expect(await closingByBranch(f.otherBranch)).toBe(beforeDispatch[1] + 50000);
  const rate = await post(maker, 'foundation/exchange-rates', {
    version: 1,
    input: {
      ...f.contextPin,
      transactionCurrency: 'USD',
      rate: '2500',
      rateDate: today,
      validTo: f.until,
      source: 'BANK',
      sourceReference: 'Agreed transfer value',
      evidenceHash: f.document.hash,
    },
  });
  await post(checker, 'foundation/documents/' + rate.id + '/reviews', {
    decision: 'REVIEWED',
    subjectHash: rate.subjectHash,
    evidenceHash: f.document.hash,
  });
  const beforeConversion = await forecastDay(today);
  const beforeUsd = await forecastDay(today, today, 'USD');
  const exchange = {
    account: other,
    destination: usd,
    role: 'TRANSIT',
    amount: '2500',
    destinationAmount: '0.99',
  };
  const cancelledConversion = await run('TRANSFER', exchange);
  await run('REVERSE', { target: cancelledConversion });
  expect((await forecastDay(today)).closing).toBe(beforeConversion.closing);
  expect((await forecastDay(today, today, 'USD')).currencyExchange).toBe('0');
  const converted = await run('TRANSFER', exchange);
  expect((await forecastDay(today)).closing).toBe(beforeConversion.closing);
  await run('RECEIVE', { target: converted }, 'USD-ARRIVAL');
  const afterConversion = await forecastDay(today);
  const afterUsd = await forecastDay(today, today, 'USD');
  expect(
    Number(afterConversion.closing) - Number(beforeConversion.closing),
  ).toBe(-2500);
  expect(Number(afterUsd.closing) - Number(beforeUsd.closing)).toBeCloseTo(
    0.99,
  );
  expect(afterConversion.currencyExchange).toBe('-2500');
  expect(afterUsd.currencyExchange).toBe('0.99');
  expect(afterConversion.actualOutflow).toBe(beforeConversion.actualOutflow);
  expect(afterUsd.actualInflow).toBe(beforeUsd.actualInflow);
  expect(
    Number(
      (await workspace()).transfers.find((t: any) => t.id === converted)
        .fx_difference,
    ),
  ).toBe(25);
  await run('FX_SETTLE', { target: converted, role: 'INTERNET' });
  const usdStatement = await run('STATEMENT', {
    account: usd,
    from: today,
    to: today,
    opening: '0',
    closing: '0.99',
    csv: 'date,reference,amount\n' + today + ',USD-ARRIVAL,0.99',
  });
  await run('AUTO_MATCH', { statement: usdStatement });
  expect(
    Number(
      (
        await call(
          checker,
          'cash-bank/statements/' + usdStatement + '?' + f.query,
        )
      ).difference,
    ),
  ).toBe(0);
  await run('SIGNOFF', { statement: usdStatement });
  const withdrawal = await run('REPLENISH', {
    account: other,
    destination: till,
    role: 'TRANSIT',
    amount: '10000',
  });
  await run('RECEIVE', { target: withdrawal });
  const bankWithdrawal = await run('WITHDRAW', {
    account: other,
    destination: till,
    role: 'TRANSIT',
    amount: '500',
  });
  await run('RECEIVE', { target: bankWithdrawal });
  const physical = await cash();
  const count = await run('COUNT', {
    account: till,
    amount: String(physical - 100),
  });
  await run('SHORTAGE', {
    account: till,
    amount: '100',
    target: count,
    role: 'INTERNET',
  });
  await run('CLOSE', { account: till, amount: String(physical - 100) });
  expect((await tillEvidence()).open_shift).toBe(false);
  await post(
    maker,
    'cash-bank',
    {
      input: input('PAYMENT', { account: till, role: 'INTERNET', amount: '2' }),
    },
    403,
  );
  const book = await run('CHEQUEBOOK', {
    account: bankAccount,
    first: '100',
    last: '110',
  });
  const cheque = await run(
    'CHEQUE',
    {
      account: bankAccount,
      chequebook: book,
      serial: '100',
      payee: 'Test supplier',
      role: 'INTERNET',
      amount: '5000',
    },
    'CHQ100',
  );
  await run('PRESENT', { target: cheque });
  await run('STOP', { target: cheque });
  const clearedCheque = await run(
    'CHEQUE',
    {
      account: bankAccount,
      chequebook: book,
      serial: '101',
      payee: 'Network supplier',
      role: 'INTERNET',
      amount: '1000',
    },
    'CHQ101',
  );
  const eft = await run(
    'EFT',
    {
      account: bankAccount,
      payee: 'Test supplier',
      bank: 'NMB',
      beneficiary: '12345',
      amount: '5000',
      role: 'INTERNET',
    },
    'EFT-1',
  );
  expect(
    (await call(maker, 'cash-bank/eft/' + eft + '?' + f.query)).instructionId,
  ).toBe(eft);
  const beneficiary = await apReview(
    apInput(
      'BANK',
      'SUP-BANK',
      { bankName: 'NMB', accountName: 'Workshop', accountNumber: '12345001' },
      { supplierId: supplier.id },
    ),
  );
  const payable = await apReview(
    apInput(
      'ADVANCE',
      'Wire advance',
      {
        description: 'Workshop bank advance',
        amount: '750',
        scheduledDate: today,
        bankId: beneficiary.id,
        bankRole: 'CRDB',
      },
      { supplierId: supplier.id },
    ),
  );
  const linkedEft = await run(
    'EFT',
    { account: bankAccount, apVoucher: payable.id },
    'WORKSHOP-WIRE',
  );
  expect(
    await call(maker, 'cash-bank/eft/' + linkedEft + '?' + f.query),
  ).toMatchObject({
    payee: 'Workshop',
    beneficiary: '12345001',
    currency: 'TZS',
  });
  const existingBank = fixtureBank(f.db, f.company, f.bookId, '112001');
  let payableJournal: string;
  let bankRef: string;
  try {
    const observed = await existingBank.observe('AP_PAYMENT', payable.id);
    bankRef = observed.reference;
    const submitted = await post(maker, 'payables/' + payable.id + '/post', {
      observation: observed,
    });
    payableJournal = await approveJournal(submitted.candidate_id);
  } finally {
    existingBank.restore();
  }
  const w = await workspace();
  const accountEntries = w.entries.filter(
    (x: any) => x.account_id === bankAccount,
  );
  const imported = accountEntries.filter(
    (x: any) => x.reference !== 'NMB-TRANSFER' && !x.offset_id,
  );
  expect(accountEntries.filter((x: any) => x.offset_id)).toHaveLength(2);
  const previous = Number(
    w.accounts.find((x: any) => x.id === bankAccount).opening,
  );
  const end =
    imported.reduce((n: number, e: any) => n + Number(e.amount), previous) -
    5000 -
    50 +
    10;
  const csv = [
    'date,reference,amount',
    ...imported.map((e: any) =>
      [
        today,
        e.journal_id === payableJournal ? bankRef : e.reference,
        e.amount,
      ].join(','),
    ),
    today + ',EFT-1,-5000',
    today + ',BANK-FEE,-50',
    today + ',INTEREST-1,10',
  ].join('\n');
  const chargeRule = await run('BANK_RULE', {
    account: bankAccount,
    pattern: 'BANK-FEE',
    classification: 'FEE',
    direction: 'OUTFLOW',
    role: 'INTERNET',
  });
  const st = await run('STATEMENT', {
    account: bankAccount,
    from: today,
    to: today,
    opening: String(previous),
    closing: String(end),
    csv,
  });
  await run('AUTO_MATCH', { statement: st });
  const ls = (await workspace()).lines.filter(
    (x: any) => x.statement_id === st,
  );
  expect(ls.find((x: any) => x.reference === 'BANK-FEE').suggested_role).toBe(
    'INTERNET',
  );
  const apLine = ls.find((x: any) => x.reference === bankRef),
    apEntry = accountEntries.find((x: any) => x.journal_id === payableJournal);
  await post(
    maker,
    'cash-bank',
    { input: input('EFT_SETTLE', { target: linkedEft, line: apLine.id }) },
    409,
  );
  await run('EFT_LINK', {
    target: linkedEft,
    line: apLine.id,
    entry: apEntry.id,
  });
  expect(
    (await workspace()).entries.filter(
      (e: any) => e.journal_id === payableJournal,
    ),
  ).toHaveLength(1);
  const beforeWire = await forecastDay(today);
  await run('EFT_SETTLE', {
    target: eft,
    line: ls.find((x: any) => x.reference === 'EFT-1').id,
  });
  const settledWire = await forecastDay(today);
  expect(
    Number(beforeWire.expectedOutflow) - Number(settledWire.expectedOutflow),
  ).toBe(5000);
  expect(
    Number(settledWire.actualOutflow) - Number(beforeWire.actualOutflow),
  ).toBe(5000);
  expect(settledWire.closing).toBe(beforeWire.closing);
  await run('FEE', {
    account: bankAccount,
    amount: '50',
    role: 'INTERNET',
    line: ls.find((x: any) => x.reference === 'BANK-FEE').id,
  });
  await run('INTEREST', {
    account: bankAccount,
    amount: '10',
    role: 'FEES',
    line: ls.find((x: any) => x.reference === 'INTEREST-1').id,
  });
  const feeLine = (await workspace()).lines.find(
    (x: any) => x.reference === 'BANK-FEE',
  );
  await run('UNMATCH', { line: feeLine.id });
  await post(
    maker,
    'cash-bank',
    {
      input: input('FEE', {
        line: feeLine.id,
        account: bankAccount,
        amount: '50',
        role: 'INTERNET',
      }),
    },
    409,
  );
  await run('MATCH', { line: feeLine.id, entry: feeLine.entry_id });
  await run('END_RULE', { rule: chargeRule });
  await run('TIMING', {
    entry: accountEntries.find((x: any) => x.reference === 'NMB-TRANSFER').id,
  });
  const summary = await call(
    checker,
    'cash-bank/statements/' + st + '?' + f.query,
  );
  expect(Number(summary.difference)).toBe(0);
  expect(Number(summary.outstanding)).toBe(50000);
  await run('SIGNOFF', { statement: st });
  const tomorrow = new Date(Date.parse(today) + 86400000)
    .toISOString()
    .slice(0, 10);
  expect(
    (await workspace()).cheques.find((x: any) => x.id === clearedCheque).state,
  ).toBe('CLEARED');
  await run('DISHONOUR', { target: clearedCheque }, 'CHQ101-RETURN', tomorrow);
  const second = await run(
    'STATEMENT',
    {
      account: bankAccount,
      from: tomorrow,
      to: tomorrow,
      opening: String(end),
      closing: String(end - 50000 + 1000),
      csv:
        'date,reference,amount\n' +
        tomorrow +
        ',NMB-TRANSFER,-50000\n' +
        tomorrow +
        ',CHQ101-RETURN,1000',
    },
    undefined,
    tomorrow,
  );
  await run('AUTO_MATCH', { statement: second }, undefined, tomorrow);
  const cleared = await call(
    checker,
    'cash-bank/statements/' + second + '?' + f.query,
  );
  expect(Number(cleared.outstanding)).toBe(0);
  expect(Number(cleared.difference)).toBe(0);
  expect(Number(cleared.unmatched)).toBe(0);
  await run('SIGNOFF', { statement: second }, undefined, tomorrow);
  expect(
    Number(
      (await call(checker, 'cash-bank/statements/' + st + '?' + f.query))
        .outstanding,
    ),
  ).toBe(50000);
  const overlap = await post(maker, 'cash-bank', {
    input: input('STATEMENT', {
      account: bankAccount,
      from: today,
      to: today,
      opening: '0',
      closing: '0',
      csv: 'date,reference,amount',
    }),
  });
  await post(
    checker,
    'cash-bank/' + overlap.id + '/review',
    { decision: 'approve' },
    409,
  );
  await post(maker, 'cash-bank/' + overlap.id + '/cancel');
  await run('PLAN', {
    account: other,
    amount: '380000000',
    direction: 'INFLOW',
    due: tomorrow,
    description: 'Projected funds',
  });
  await run('PLAN', {
    account: wallet,
    amount: '310000000',
    direction: 'OUTFLOW',
    due: tomorrow,
    description: 'Planned disbursement',
  });
  const forecast = await call(
    checker,
    'cash-bank/forecast?' + f.query + '&from=' + tomorrow + '&to=' + tomorrow,
  );
  const own = forecast.items.filter((x: any) => x.source === 'Treasury plan');
  expect(own.reduce((n: number, x: any) => n + Number(x.amount), 0)).toBe(
    70000000,
  );
  expect(Number(forecast.totals[0].closing)).toBeCloseTo(
    Number(forecast.totals[0].opening) + Number(forecast.totals[0].net),
  );
  const nextMonth = new Date(Date.parse(tomorrow));
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
  const monthly = (
    await call(
      checker,
      'cash-bank/forecast?' +
        f.query +
        '&from=' +
        tomorrow +
        '&to=' +
        nextMonth.toISOString().slice(0, 10),
    )
  ).periods.filter((x: any) => x.currency === 'TZS');
  expect(monthly.length).toBeGreaterThan(1);
  expect(monthly[1].opening).toBe(monthly[0].closing);
  expect(
    (
      await f.db.query(
        'SELECT count(*)::int n FROM finance_cb_entries e JOIN finance_cb_accounts a ON a.id=e.account_id WHERE a.book_id=$1 AND e.journal_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM finance_foundation_lines l WHERE l.journal_id=e.journal_id AND l.line_key=e.line_key)',
        [f.bookId],
      )
    )[0].n,
  ).toBe(0);

  // Exercise an upgrade over populated FIN-06 tables, including a bank change made after EFT approval.
  const legacy = f.db.createQueryRunner();
  await legacy.startTransaction();
  try {
    const controls = new FinanceCashBankControls1800200000000();
    const splitMatches = new FinanceCashBankSplitMatches1800300000000();
    const openingCounts = new FinanceCashOpeningCounts1800400000000();
    const riEvidence = new ReinsuranceBankEvidence1801100000000();
    await riEvidence.down(legacy);
    await openingCounts.down(legacy);
    await splitMatches.down(legacy);
    await controls.down(legacy);
    await legacy.query(
      `INSERT INTO finance_cb_documents(company_id,book_id,kind,reference,day,input,request_key,request_hash,maker_id,maker_person,reviewer_id,reviewer_person,reviewed_at,state)
      SELECT company_id,book_id,'AMEND_ACCOUNT','OLDER-SYSTEM-AMEND',day,jsonb_build_object('fields',jsonb_build_object('account',id,'name','New name','number','999')),
      'old-system-amend','fixture',maker_id,maker_person,reviewer_id,reviewer_person,clock_timestamp(),'POSTED' FROM finance_cb_documents WHERE id=$1`,
      [bankAccount],
    );
    await legacy.query(
      "UPDATE finance_cb_accounts SET name='New name',account_number='999' WHERE id=$1",
      [bankAccount],
    );
    await controls.up(legacy);
    await splitMatches.up(legacy);
    await openingCounts.up(legacy);
    await riEvidence.up(legacy);
    const [legacyCounts] = await legacy.query(
      'SELECT count(*)::int n FROM finance_cb_count_register WHERE shift_id IS NOT NULL AND opening_account_id IS NULL',
    );
    expect(legacyCounts.n).toBeGreaterThan(0);
    const [backfilled] = await legacy.query(
      'SELECT count(*)::int n FROM finance_cb_matches m JOIN finance_cb_entries e ON e.id=m.entry_id WHERE m.amount IS DISTINCT FROM e.amount',
    );
    expect(backfilled.n).toBe(0);
    const [historic] = await legacy.query(
      'SELECT eft_export FROM finance_cb_documents WHERE id=$1',
      [eft],
    );
    expect(historic.eft_export.sourceAccountNumber).toBe('001');
    expect(
      await legacy.query('SELECT 1 FROM finance_cb_matches WHERE line_id=$1', [
        apLine.id,
      ]),
    ).toHaveLength(1);
  } finally {
    await legacy.rollbackTransaction();
    await legacy.release();
  }

  // Corrections use the same maker, reviewer and GL entry points as the original transactions.
  async function rejectedReview(
    kind: CashBankKind,
    fields: Record<string, string>,
    day = today,
  ) {
    const d = await post(maker, 'cash-bank', {
      input: input(kind, fields, undefined, day),
    });
    await post(
      checker,
      'cash-bank/' + d.id + '/review',
      { decision: 'approve' },
      409,
    );
    await post(maker, 'cash-bank/' + d.id + '/cancel');
  }
  const header = 'date,reference,amount';
  const continuous = {
    account: claims,
    from: tomorrow,
    to: tomorrow,
    csv: header,
    opening: '150000000',
    closing: '150000000',
  };
  await rejectedReview(
    'STATEMENT',
    { ...continuous, opening: '149999999', closing: '149999999' },
    tomorrow,
  );
  const typo = await run(
    'STATEMENT',
    {
      ...continuous,
      closing: '150000001',
      csv: header + '\n' + tomorrow + ',TYPO,1',
    },
    undefined,
    tomorrow,
  );
  await rejectedReview('SIGNOFF', { statement: typo }, tomorrow);
  await run(
    'WITHDRAW_STATEMENT',
    { statement: typo, description: 'Bank issued a corrected statement' },
    undefined,
    tomorrow,
  );
  const reusedReference = (await workspace()).documents.find(
    (x: any) => x.id === typo,
  ).reference;
  const corrected = await run(
    'STATEMENT',
    continuous,
    reusedReference,
    tomorrow,
  );
  await run('SIGNOFF', { statement: corrected }, undefined, tomorrow);
  await rejectedReview(
    'WITHDRAW_STATEMENT',
    { statement: corrected, description: 'Already signed' },
    tomorrow,
  );
  expect(
    (await workspace()).statements.find((x: any) => x.id === typo).withdrawn_id,
  ).toBeTruthy();

  // A bank may clear the rest of a deposit after the previous statement is signed.
  const openingEntries = (await workspace()).entries;
  const carried = openingEntries.find(
    (x: any) => x.account_id === claims && x.reference === 'OLD-DEPOSIT',
  );
  const carriedDebit = openingEntries.find(
    (x: any) => x.account_id === claims && x.reference === 'OLD-PAYMENT',
  );
  const afterDay = (day: string) =>
    new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10);
  let priorClosing = 150000000;
  let firstPart = '';
  let partDay = tomorrow;
  for (const amount of [4000000, 6000000]) {
    partDay = afterDay(partDay);
    const payment = -amount / 2;
    const stmt = await run(
      'STATEMENT',
      {
        account: claims,
        from: partDay,
        to: partDay,
        opening: String(priorClosing),
        closing: String(priorClosing + amount + payment),
        csv: [
          header,
          [partDay, 'BANK-PART', amount].join(','),
          [partDay, 'PAYMENT-PART', payment].join(','),
        ].join('\n'),
      },
      undefined,
      partDay,
    );
    const statementParts = (await workspace()).lines.filter(
      (x: any) => x.statement_id === stmt,
    );
    const line = statementParts.find((x: any) => x.reference === 'BANK-PART');
    const debitPart = statementParts.find(
      (x: any) => x.reference === 'PAYMENT-PART',
    );
    await run(
      'SPLIT_MATCH',
      { entry: carried.id, lines: line.id },
      undefined,
      partDay,
    );
    await run(
      'SPLIT_MATCH',
      { entry: carriedDebit.id, lines: debitPart.id },
      undefined,
      partDay,
    );
    await run('SIGNOFF', { statement: stmt }, undefined, partDay);
    const result = await call(
      checker,
      'cash-bank/statements/' + stmt + '?' + f.query,
    );
    expect(Number(result.difference)).toBe(0);
    expect(Number(result.deposits)).toBe(amount === 4000000 ? 6000000 : 0);
    expect(Number(result.outstanding)).toBe(amount === 4000000 ? 3000000 : 0);
    await rejectedReview('UNMATCH', { line: line.id }, partDay);
    firstPart ||= stmt;
    priorClosing += amount + payment;
  }
  expect(
    Number(
      (await call(checker, 'cash-bank/statements/' + firstPart + '?' + f.query))
        .deposits,
    ),
  ).toBe(6000000);

  const frozen = await run(
    'EFT',
    {
      account: other,
      payee: 'Network',
      bank: 'NMB',
      beneficiary: '34567',
      amount: '5000',
      role: 'INTERNET',
    },
    'FROZEN-EFT',
  );
  const download = () => call(maker, 'cash-bank/eft/' + frozen + '?' + f.query);
  const original = await download();
  await run('AMEND_ACCOUNT', {
    account: other,
    name: 'Updated operations',
    purpose: 'Expenses',
    number: '002-REVISED',
  });
  expect(await download()).toEqual(original);
  expect(original.sourceAccountNumber).toBe('002');
  expect(
    (
      await f.db.query(
        'SELECT finance_cb_eft_export(id,reviewed_at) snapshot FROM finance_cb_documents WHERE id=$1',
        [frozen],
      )
    )[0].snapshot,
  ).toEqual(original);
  await run('EFT_CANCEL', { target: frozen });

  const chequeBook = await run('CHEQUEBOOK', {
    account: other,
    first: '400',
    last: '404',
  });
  const issue = (serial: string, amount: string) => ({
    account: other,
    chequebook: chequeBook,
    serial,
    payee: 'Supplier batch',
    amount,
    role: 'INTERNET',
  });
  await run('RETIRE_LEAF', {
    account: other,
    chequebook: chequeBook,
    serial: '402',
    status: 'SPOILED',
    description: 'Printer jam',
  });
  await run('RETIRE_LEAF', {
    account: other,
    chequebook: chequeBook,
    serial: '403',
    status: 'LOST',
    description: 'Leaf missing during count',
  });
  await post(
    maker,
    'cash-bank',
    { input: input('CHEQUE', issue('00402', '20')) },
    409,
  );
  const pendingLeaf = await post(maker, 'cash-bank', {
    input: input('CHEQUE', issue('404', '20')),
  });
  await rejectedReview('RETIRE_LEAF', {
    account: other,
    chequebook: chequeBook,
    serial: '404',
    status: 'LOST',
    description: 'Already reserved',
  });
  await post(maker, 'cash-bank/' + pendingLeaf.id + '/cancel');
  await run('CHEQUE', issue('400', '100000'), 'BATCH-400');
  await run('CHEQUE', issue('401', '200000'), 'BATCH-401');
  const pay = await apReview(
    apInput(
      'ADVANCE',
      'Statement verified advance',
      {
        description: 'Supplier advance by bank file',
        amount: '750',
        scheduledDate: today,
        bankId: beneficiary.id,
        bankRole: 'NMB',
      },
      { supplierId: supplier.id },
    ),
  );
  const wire = await run(
    'EFT',
    { account: other, apVoucher: pay.id },
    'FILE-PAY',
  );
  await post(maker, 'payables/' + pay.id + '/post', {}, 503);
  await run('OPEN', { account: till, amount: String(await cash()) });
  const beforeUnplanned = await forecastDay(today);
  const unplanned = await run(
    'RECEIPT',
    { account: till, amount: '25000', role: 'FEES' },
    'UNPLANNED-CASH',
  );
  const withReceipt = await forecastDay(today);
  expect(
    Number(withReceipt.actualInflow) - Number(beforeUnplanned.actualInflow),
  ).toBe(25000);
  expect(withReceipt.expectedInflow).toBe(beforeUnplanned.expectedInflow);
  expect(Number(withReceipt.closing) - Number(beforeUnplanned.closing)).toBe(
    25000,
  );
  const unplannedPayment = await run(
    'PAYMENT',
    { account: till, amount: '1000', role: 'INTERNET' },
    'UNPLANNED-EXPENSE',
  );
  expect(
    Number((await forecastDay(today)).closing) - Number(withReceipt.closing),
  ).toBe(-1000);
  await run('REVERSE', { target: unplannedPayment });
  const slip = await run('DEPOSIT', {
    account: till,
    destination: other,
    role: 'TRANSIT',
    amount: '25000',
  });
  await run('RECEIVE', { target: slip }, 'DEPOSIT-25000');
  expect((await forecastDay(today)).closing).toBe(withReceipt.closing);
  await run('CLOSE', { account: till, amount: String(await cash()) });
  const wb = await workspace();
  const otherEntries = wb.entries.filter(
    (x: any) => x.account_id === other && !x.offset_id,
  );
  const cheques = otherEntries.filter((x: any) =>
    x.reference.startsWith('BATCH-'),
  );
  const open = Number(wb.accounts.find((x: any) => x.id === other).opening);
  const close =
    open +
    otherEntries.reduce((n: number, x: any) => n + Number(x.amount), 0) -
    750;
  const statementLines = [
    header,
    ...otherEntries
      .filter(
        (x: any) =>
          !x.reference.startsWith('BATCH-') && x.reference !== 'DEPOSIT-25000',
      )
      .map((x: any) => [today, x.reference, x.amount].join(',')),
    today + ',CHEQUE-BATCH,-300000',
    today + ',SPLIT-A,10000',
    today + ',SPLIT-B,15000',
    today + ',FILE-PAY,-750',
  ];
  const bankFile = {
    account: other,
    from: today,
    to: today,
    opening: String(open),
    closing: String(close),
    csv: statementLines.join('\n'),
  };
  const firstFile = await run('STATEMENT', {
    ...bankFile,
    closing: String(close + 1),
    csv: bankFile.csv + '\n' + today + ',ERROR,1',
  });
  const bankLines = (await workspace()).lines.filter(
    (x: any) => x.statement_id === firstFile,
  );
  const debit = bankLines.find((x: any) => x.reference === 'FILE-PAY'),
    batchLine = bankLines.find((x: any) => x.reference === 'CHEQUE-BATCH');
  const entryIds = cheques.map((x: any) => x.id).join(',');
  const deposit = otherEntries.find(
    (x: any) => x.reference === 'DEPOSIT-25000',
  );
  const parts = bankLines.filter((x: any) => x.reference.startsWith('SPLIT-'));
  const lines = parts.map((x: any) => x.id).join(',');
  await rejectedReview('SPLIT_MATCH', {
    entry: deposit.id,
    lines: lines + ',' + bankLines.find((x: any) => x.reference === 'ERROR').id,
  });
  await rejectedReview('SPLIT_MATCH', { entry: deposit.id, lines: debit.id });
  await rejectedReview('SPLIT_MATCH', { entry: deposit.id, lines: apLine.id });
  const split = await run('SPLIT_MATCH', { entry: deposit.id, lines });
  await post(checker, 'cash-bank/' + split + '/review', {
    decision: 'approve',
  });
  await rejectedReview('SPLIT_MATCH', { entry: deposit.id, lines });
  const depositRows = async () =>
    (await workspace()).entries.filter((x: any) => x.id === deposit.id);
  expect(
    (await depositRows()).map((x: any) => Number(x.remaining_amount)),
  ).toEqual([0]);
  await run('UNMATCH', { line: parts[1].id });
  expect(Number((await depositRows())[0].remaining_amount)).toBe(15000);
  const partialPosition = (await workspace()).accounts.find(
    (x: any) => x.id === other,
  );
  await run('TIMING', { entry: deposit.id });
  await run('SPLIT_MATCH', { entry: deposit.id, lines: parts[1].id });
  const fullPosition = (await workspace()).accounts.find(
    (x: any) => x.id === other,
  );
  expect(fullPosition.balance).toBe(partialPosition.balance);
  expect(Number(fullPosition.cleared) - Number(partialPosition.cleared)).toBe(
    15000,
  );
  expect(
    Number(fullPosition.available) - Number(partialPosition.available),
  ).toBe(15000);
  await rejectedReview('MATCH', { line: batchLine.id, entry: cheques[0].id });
  await run('GROUP_MATCH', { line: batchLine.id, entries: entryIds });
  await run('UNMATCH', { line: batchLine.id });
  expect(
    (await workspace()).cheques.filter(
      (x: any) => x.book_id === chequeBook && x.state === 'PRESENTED',
    ),
  ).toHaveLength(2);
  await run('GROUP_MATCH', { line: batchLine.id, entries: entryIds });
  const bankProof = {
    target: wire,
    line: debit.id,
    sourceNumber: '002-REVISED',
    bank: 'NMB',
    beneficiary: '12345001',
  };
  await rejectedReview('EFT_VERIFY', { ...bankProof, beneficiary: '99999' });
  const withdrawn = await run('EFT_VERIFY', bankProof);
  await run('EFT_RELEASE', {
    target: withdrawn,
    description: 'Recheck the remittance advice',
  });
  const proofId = await run('EFT_VERIFY', bankProof);
  expect(
    (await call(checker, 'cash-bank/documents/' + proofId + '?' + f.query))
      .approved_eft,
  ).toMatchObject({
    sourceAccountNumber: '002-REVISED',
    beneficiary: '12345001',
    amount: expect.any(String),
  });
  await post(
    maker,
    'cash-bank',
    {
      input: input('FEE', {
        line: debit.id,
        account: other,
        amount: '750',
        role: 'INTERNET',
      }),
    },
    409,
  );
  await rejectedReview('WITHDRAW_STATEMENT', {
    statement: firstFile,
    description: 'Carries the supplier debit',
  });
  await rejectedReview('STATEMENT', {
    ...bankFile,
    replaces: firstFile,
    csv: statementLines.slice(0, -1).join('\n'),
    closing: String(close + 750),
  });
  const sameReference = (await workspace()).documents.find(
    (x: any) => x.id === firstFile,
  ).reference;
  const fixedFile = await run(
    'STATEMENT',
    { ...bankFile, replaces: firstFile },
    sameReference,
  );
  const activeLines = (await workspace()).lines.filter(
    (x: any) => x.statement_id === fixedFile,
  );
  expect(
    activeLines
      .filter((x: any) => x.reference.startsWith('SPLIT-'))
      .map((x: any) => x.entry_id),
  ).toEqual([deposit.id, deposit.id]);
  expect(activeLines.find((x: any) => x.id === batchLine.id).match_count).toBe(
    2,
  );
  expect(activeLines.find((x: any) => x.id === debit.id).proof_id).toBe(
    proofId,
  );
  const reg = await call(maker, 'payables?' + f.query);
  expect(reg.statementVerifiedVouchers).toContain(pay.id);
  await post(maker, 'payables/' + pay.id + '/instructions', {}, 409);
  const beforeSupplierPayment = await forecastDay(today);
  const [one, two] = await Promise.all([
    post(maker, 'payables/' + pay.id + '/post'),
    post(maker, 'payables/' + pay.id + '/post'),
  ]);
  expect(one.candidate_id).toBe(two.candidate_id);
  await rejectedReview('EFT_RELEASE', {
    target: proofId,
    description: 'Voucher already sent to GL',
  });
  const fileJournal = await approveJournal(one.candidate_id);
  expect((await post(maker, 'payables/' + pay.id + '/post')).candidate_id).toBe(
    one.candidate_id,
  );
  const posted = (await workspace()).entries.filter(
    (x: any) => x.journal_id === fileJournal && x.account_id === other,
  );
  expect(posted).toHaveLength(1);
  expect(posted[0].line_id).toBe(debit.id);
  const afterSupplierPayment = await forecastDay(today);
  expect(
    Number(afterSupplierPayment.actualOutflow) -
      Number(beforeSupplierPayment.actualOutflow),
  ).toBe(750);
  expect(
    Number(beforeSupplierPayment.expectedOutflow) -
      Number(afterSupplierPayment.expectedOutflow),
  ).toBe(750);
  expect(afterSupplierPayment.closing).toBe(beforeSupplierPayment.closing);
  await rejectedReview('UNMATCH', { line: debit.id });
  await run('AUTO_MATCH', { statement: fixedFile });
  const checkedFile = await call(
    checker,
    'cash-bank/statements/' + fixedFile + '?' + f.query,
  );
  expect(Number(checkedFile.unmatched)).toBe(0);
  expect(Number(checkedFile.difference)).toBe(0);
  await run('SIGNOFF', { statement: fixedFile });

  const nextForecast = () =>
    call(
      checker,
      'cash-bank/forecast?' + f.query + '&from=' + tomorrow + '&to=' + tomorrow,
    );
  const remain = (fc: any, ref: string) =>
    Number(
      fc.items.find(
        (x: any) => x.source === 'Treasury plan' && x.reference === ref,
      )?.amount ?? 0,
    );
  await run('OPEN', { account: till, amount: String(await cash()) });
  const planRef = 'EXPECTED-25000';
  await run(
    'PLAN',
    {
      account: till,
      direction: 'INFLOW',
      due: today,
      amount: '25000',
      description: 'Cash collection',
    },
    planRef,
  );
  const dayForecast = () =>
    call(
      checker,
      'cash-bank/forecast?' + f.query + '&from=' + today + '&to=' + today,
    );
  const todayBefore = (await dayForecast()).totals.find(
    (x: any) => x.currency === 'TZS',
  );
  const before = await nextForecast();
  expect(remain(before, planRef)).toBe(25000);
  await run(
    'RECEIPT',
    { account: till, role: 'FEES', amount: '25000' },
    planRef,
  );
  const todayAfter = (await dayForecast()).totals.find(
    (x: any) => x.currency === 'TZS',
  );
  expect(
    Number(todayBefore.expectedInflow) - Number(todayAfter.expectedInflow),
  ).toBe(25000);
  expect(
    Number(todayAfter.actualInflow) - Number(todayBefore.actualInflow),
  ).toBe(25000);
  expect(todayAfter.closing).toBe(todayBefore.closing);
  const after = await nextForecast();
  expect(remain(after, planRef)).toBe(0);
  const tz = (fc: any) => fc.totals.find((x: any) => x.currency === 'TZS');
  expect(Number(tz(after).opening) - Number(tz(before).opening)).toBe(25000);
  expect(tz(after).closing).toBe(tz(before).closing);
  const partialRef = 'PLANNED-PAYMENT';
  const partial = await run(
    'PLAN',
    {
      account: till,
      direction: 'OUTFLOW',
      due: today,
      amount: '30000',
      description: 'Two instalments',
    },
    partialRef,
  );
  await run(
    'PAYMENT',
    { account: till, role: 'INTERNET', amount: '12000' },
    partialRef,
  );
  const secondPayment = await run(
    'PAYMENT',
    { account: till, role: 'INTERNET', amount: '18000' },
    'OTHER-REFERENCE',
  );
  const paymentEntry = (await workspace()).entries.find(
    (x: any) => x.account_id === till && x.reference === 'OTHER-REFERENCE',
  ).id;
  expect(remain(await nextForecast(), partialRef)).toBe(-18000);
  await run('LINK_PLAN', { target: partial, entry: paymentEntry });
  expect(remain(await nextForecast(), partialRef)).toBe(0);
  await run('UNLINK_PLAN', { target: partial, entry: paymentEntry });
  expect(remain(await nextForecast(), partialRef)).toBe(-18000);
  await run('LINK_PLAN', { target: partial, entry: paymentEntry });
  await run('REVERSE', { target: secondPayment });
  expect(remain(await nextForecast(), partialRef)).toBe(-18000);
  await run('CLOSE', { account: till, amount: String(await cash()) });

  const nextDay = new Date(Date.parse(tomorrow) + 86400000)
    .toISOString()
    .slice(0, 10);
  const untilArrival = await forecastDay(tomorrow, nextDay, 'USD');
  const finalTransfer = await run(
    'TRANSFER',
    {
      account: usd,
      destination: other,
      role: 'TRANSIT',
      amount: '0.99',
      destinationAmount: '2450',
    },
    'FINAL-USD',
    tomorrow,
  );
  const inTransit = await forecastDay(tomorrow, tomorrow, 'USD');
  expect((await forecastDay(nextDay, nextDay, 'USD')).opening).toBe(
    inTransit.closing,
  );
  await run('RECEIVE', { target: finalTransfer }, 'FINAL-TZS', nextDay);
  expect((await forecastDay(tomorrow, tomorrow, 'USD')).closing).toBe(
    inTransit.closing,
  );
  const arrival = await forecastDay(nextDay, nextDay, 'USD');
  expect(arrival.currencyExchange).toBe('-0.99');
  expect((await forecastDay(tomorrow, nextDay, 'USD')).closing).toBe(
    arrival.closing,
  );
  expect(Number(untilArrival.closing) - Number(arrival.closing)).toBeCloseTo(
    0.99,
  );
  const lastStatement = await run(
    'STATEMENT',
    {
      account: usd,
      from: tomorrow,
      to: tomorrow,
      opening: '0.99',
      closing: '0',
      csv: header + '\n' + tomorrow + ',FINAL-USD,-0.99',
    },
    undefined,
    tomorrow,
  );
  await run('AUTO_MATCH', { statement: lastStatement }, undefined, tomorrow);
  await run('SIGNOFF', { statement: lastStatement }, undefined, tomorrow);
  await rejectedReview('DEACTIVATE', { account: usd }, tomorrow);
  // A pre-upgrade account may already be closed with the transfer difference still on the transit GL.
  await f.db.query('UPDATE finance_cb_accounts SET active=false WHERE id=$1', [
    usd,
  ]);
  await run(
    'FX_SETTLE',
    { target: finalTransfer, role: 'INTERNET' },
    undefined,
    nextDay,
  );
  const fxResult = await workspace();
  expect(
    fxResult.transfers.find((x: any) => x.id === finalTransfer).fx_id,
  ).toBeTruthy();
  expect(fxResult.accounts.find((x: any) => x.id === usd).active).toBe(false);
  const beforeReversal = await forecastDay(tomorrow);
  const historical = await forecastDay(today);
  const openingCount = await cash();
  await run(
    'OPEN',
    { account: till, amount: String(openingCount) },
    undefined,
    tomorrow,
  );
  await run('REVERSE', { target: unplanned }, undefined, tomorrow);
  await run(
    'CLOSE',
    { account: till, amount: String(openingCount - 25000) },
    undefined,
    tomorrow,
  );
  const afterReversal = await forecastDay(tomorrow);
  expect(afterReversal.opening).toBe(beforeReversal.opening);
  expect(Number(afterReversal.closing) - Number(beforeReversal.closing)).toBe(
    -25000,
  );
  expect((await forecastDay(today)).closing).toBe(historical.closing);

  // The till stays closed while its next cashier records and settles the opening difference.
  const balanceAfterReversal = openingCount - 25000;
  const expectedFloat = 400000;
  const actualFloat = 390000;
  const openAt = (amount: number) => ({
    account: till,
    amount: String(amount),
  });
  await run('OPEN', openAt(balanceAfterReversal), undefined, tomorrow);
  if (balanceAfterReversal < expectedFloat) {
    await run(
      'RECEIPT',
      { ...openAt(expectedFloat - balanceAfterReversal), role: 'FEES' },
      undefined,
      tomorrow,
    );
  } else if (balanceAfterReversal > expectedFloat) {
    const deposit = await run(
      'DEPOSIT',
      {
        ...openAt(balanceAfterReversal - expectedFloat),
        destination: other,
        role: 'TRANSIT',
      },
      undefined,
      tomorrow,
    );
    await run('RECEIVE', { target: deposit }, undefined, tomorrow);
  }
  await run('CLOSE', openAt(expectedFloat), undefined, tomorrow);
  await post(
    checker,
    'cash-bank',
    { input: input('OPENING_COUNT', openAt(actualFloat), undefined, nextDay) },
    403,
  );
  const initial = await post(maker, 'cash-bank', {
    input: input('OPENING_COUNT', openAt(actualFloat - 1), undefined, nextDay),
  });
  expect(Number(initial.input.fields.expected)).toBe(expectedFloat);
  await rejectedReview('OPEN', openAt(expectedFloat), nextDay);
  await post(checker, 'cash-bank/' + initial.id + '/review', {
    decision: 'approve',
  });
  const openingVarianceCount = await run(
    'OPENING_COUNT',
    openAt(actualFloat),
    undefined,
    nextDay,
  );
  expect(
    (await workspace()).counts.find((x: any) => x.id === initial.id).ended_by,
  ).toBe(openingVarianceCount);
  await rejectedReview('OPEN', openAt(expectedFloat), nextDay);
  await rejectedReview('OPEN', openAt(actualFloat), nextDay);
  const variance = {
    account: till,
    target: openingVarianceCount,
    role: 'INTERNET',
    amount: '10000',
  };
  for (const wrong of [
    { ...variance, target: initial.id },
    { ...variance, amount: '9999' },
  ])
    await post(
      maker,
      'cash-bank',
      { input: input('SHORTAGE', wrong, undefined, nextDay) },
      409,
    );
  const trade = () =>
    post(
      maker,
      'cash-bank',
      {
        input: input(
          'RECEIPT',
          { account: till, role: 'FEES', amount: '1' },
          undefined,
          nextDay,
        ),
      },
      403,
    );
  await trade();
  const shortage = await run('SHORTAGE', variance, undefined, nextDay);
  await trade();
  await post(
    maker,
    'cash-bank',
    { input: input('SHORTAGE', variance, undefined, nextDay) },
    409,
  );
  const afterShortage = await workspace();
  const journal = afterShortage.documents.find(
    (x: any) => x.id === shortage,
  ).journal_id;
  const entries = afterShortage.entries.filter(
    (x: any) => x.journal_id === journal && x.account_id === till,
  );
  expect(entries).toHaveLength(1);
  expect(Number(entries[0].amount)).toBe(-10000);
  expect(entries[0].shift_id).toBeNull();
  const opened = await run('OPEN', openAt(actualFloat), undefined, nextDay);
  expect(
    (await workspace()).counts.find((x: any) => x.id === openingVarianceCount)
      .ended_by,
  ).toBe(opened);
  await run('CLOSE', openAt(actualFloat), undefined, nextDay);
  const over = await run(
    'OPENING_COUNT',
    openAt(expectedFloat),
    undefined,
    nextDay,
  );
  await run(
    'OVERAGE',
    { ...variance, target: over, role: 'FEES' },
    undefined,
    nextDay,
  );
  await run('OPEN', openAt(expectedFloat), undefined, nextDay);
  await run('CLOSE', openAt(expectedFloat), undefined, nextDay);
}
