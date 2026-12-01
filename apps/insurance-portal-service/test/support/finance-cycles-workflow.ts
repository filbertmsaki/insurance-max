import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { canonicalFinanceJson } from '../../src/modules/tenant/finance/foundation/finance-configuration/finance-configuration.types';
import type { exerciseTradePayables } from './finance-trade-payables-workflow';

export async function exerciseCycles(
  f: Parameters<typeof exerciseTradePayables>[0] & {
    query: string;
    invoice: string;
    insurer: boolean;
    contextHash: string;
    feeInput: Record<string, any>;
    reinsurance: (
      user: string,
      path: string,
      body?: unknown,
      status?: number,
    ) => Promise<any>;
  },
) {
  const {
    post,
    call,
    maker,
    checker,
    today,
    document: evidence,
    query,
    invoice,
  } = f;
  const ws = (area: string) =>
    call(checker, 'cycles?area=' + area + '&' + query);
  const work = await ws('statutory');
  expect(work.roles.some((r: any) => r.code === 'VAT_OUTPUT')).toBe(true);
  const input = (kind: string, fields: any, day = today) => ({
    kind,
    fields,
    day,
    currency: 'TZS',
    reference: randomUUID(),
    dimensions: {
      BRANCH: f.branch,
      DEPARTMENT: f.department,
      COST_CENTRE: 'HQ',
    },
    evidence,
  });
  const create = (v: any, expected?: number) =>
    post(maker, 'cycles/documents', { input: v }, expected);
  const approve = (d: any, who = checker, status?: number) =>
    post(
      who,
      'cycles/documents/' + d.id + '/review',
      {
        input: { action: 'APPROVE' },
        reason: 'Independent source verification',
      },
      status,
    );
  const finish = async (d: any) => {
    await approve(d);
    const proposed = await post(maker, 'cycles/documents/' + d.id + '/post');
    const url =
        'foundation/operating-postings/' + proposed.candidate.id + '/approve',
      body = { subjectHash: proposed.candidate.hash };
    await post(f.deputy, url, body);
    return post(checker, url, body);
  };
  const rule = input('TAX_RULE', {
    code: 'TESTVAT',
    family: 'VAT',
    method: 'PERCENT',
    rate: '10',
    recoverable: '100',
    ends: today,
    basis: 'EXCLUSIVE',
    rounding: 'HALF_UP',
    authority: 'TEST',
    legalReference: 'Test authority source',
    jurisdiction: 'TZ',
    applies: 'OFFICE',
    roles: {
      payable: 'VAT_OUTPUT',
      receivable: 'VAT_INPUT',
      expense: 'TAX_COST',
      counterparty: 'CLEARING',
    },
  });
  const d = await create(rule);
  expect((await create(rule)).id).toBe(d.id);
  await approve(d, maker, 403);
  await approve(d);
  await create({ ...rule, reference: randomUUID() }, 409);
  const taxGroup = await create(
    input('TAX_GROUP', { codes: ['TESTVAT'], applies: 'OFFICE', ends: today }),
  );
  await approve(taxGroup);
  const policy = await create(
    input('ACCOUNT_POLICY', {
      roles: {
        suspense: 'ACCRUED',
        receivable: 'AR',
        ...(f.insurer ? { premiumLiability: 'LRC' } : {}),
      },
    }),
  );
  await approve(policy);
  const fiscal = await create(
    input('FISCAL_DOCUMENT', { source: invoice, mode: 'SANDBOX' }),
  );
  await approve(fiscal);
  const deliver = () =>
    post(checker, 'cycles/documents/' + fiscal.id + '/deliver');
  const ack = await deliver();
  expect(ack.channel).toBe('LOCAL_SANDBOX');
  expect(ack.code).toMatch(/^TEST-/);
  expect(await deliver()).toEqual(ack);
  expect(
    (await ws('statutory')).documents.find((r: any) => r.id === fiscal.id)
      .delivery,
  ).toBe('ACCEPTED');
  const history = await call(
    checker,
    'cycles/documents/' + fiscal.id + '?' + query,
  );
  expect(history.events.map((e: any) => e.action)).toEqual([
    'SUBMITTED',
    'APPROVED',
  ]);
  const assessment = await create(
    input('TAX_ASSESS', {
      code: 'TESTVAT',
      sourceType: 'INVOICE',
      transaction: 'OFFICE',
      direction: 'OUTPUT',
      source: invoice,
      party: 'TEST-PARTY',
      mode: 'ACCRUE',
    }),
  );
  await approve(assessment);
  const proposed = await post(
    maker,
    'cycles/documents/' + assessment.id + '/post',
  );
  const replay = await post(
    maker,
    'cycles/documents/' + assessment.id + '/post',
  );
  expect(replay.candidate).toMatchObject({
    id: proposed.candidate.id,
    hash: proposed.candidate.hash,
  });
  const route =
      'foundation/operating-postings/' + proposed.candidate.id + '/approve',
    vote = { subjectHash: proposed.candidate.hash };
  await post(f.deputy, route, vote);
  const posted = await post(checker, route, vote);
  expect(posted.journalId).toBeTruthy();
  expect((await post(checker, route, vote)).journalId).toBe(posted.journalId);
  expect(
    (await ws('statutory')).documents.find((x: any) => x.id === assessment.id),
  ).toMatchObject({ state: 'POSTED', journal_id: posted.journalId });
  const close = await ws('closing'),
    p = close.periods.find(
      (row: any) => row.start <= today && row.finish >= today,
    );
  const calendar = await create(
    input('CALENDAR', { period: p.id, owner: maker, deadline: p.finish }),
  );
  await approve(calendar);
  await post(
    checker,
    'foundation/periods/' + p.id + '/fences',
    { state: 'CLOSED', revision: p.revision, evidenceHash: evidence.hash },
    409,
  );
  const checks = await call(
    checker,
    'cycles/periods/' + p.id + '/checks?' + query,
  );
  expect(checks.checks.map((r: any) => r.area)).toEqual(
    expect.arrayContaining([
      'CASH',
      'RECEIVABLES',
      'PAYABLES',
      'ASSETS',
      'INSURANCE',
      'TAX',
      'GL',
    ]),
  );
  if (f.insurer) {
    expect(checks.issues.some((x: string) => x.includes('actuarial'))).toBe(
      true,
    );
    await create(input('CLOSE', { period: p.id }), 409);
    const cash = async (
      kind: string,
      fields: Record<string, string>,
      reference: string,
    ) => {
      const d = await post(maker, 'cash-bank', {
        input: {
          kind,
          fields,
          reference,
          date: today,
          requestKey: randomUUID(),
          evidence,
          dimensions: { BRANCH: f.branch, COST_CENTRE: 'HQ' },
        },
      });
      await post(checker, 'cash-bank/' + d.id + '/review', {
        decision: 'approve',
      });
      return d.id;
    };
    const institution = await cash(
      'BANK',
      { name: 'Collections bank', branchName: 'Head office' },
      'CYCLES-BANK',
    );
    const bank = await cash(
      'ACCOUNT',
      {
        name: 'Collections',
        currency: 'TZS',
        branch: f.branch,
        purpose: 'Premium receipts',
        opening: '0',
        type: 'BANK',
        institution,
        number: 'COL001',
        role: 'CRDB',
      },
      'CYCLES-ACCOUNT',
    );
    const bankReference = 'UNIDENTIFIED-' + 'A'.repeat(140);
    await cash(
      'STATEMENT',
      {
        account: bank,
        from: today,
        to: today,
        opening: '0',
        closing: '50',
        csv: 'date,reference,amount\n' + today + ',' + bankReference + ',50',
      },
      'CYCLES-STATEMENT',
    );
    const inputAssessment = await create(
      input('TAX_ASSESS', {
        code: 'TESTVAT',
        sourceType: 'GL',
        source: posted.journalId,
        transaction: 'OFFICE',
        direction: 'INPUT',
        party: 'TEST-VENDOR',
        mode: 'ACCRUE',
      }),
    );
    await finish(inputAssessment);
    const taxReturn = await create(
      input('TAX_RETURN', {
        from: today,
        end: today,
        group: taxGroup.id,
        authority: 'TEST',
      }),
    );
    await finish(taxReturn);
    const filing = {
      input: { day: today, reference: 'TEST-FILING-001', evidence },
    };
    await post(checker, 'cycles/documents/' + taxReturn.id + '/file', filing);
    expect(
      (
        await post(
          checker,
          'cycles/documents/' + taxReturn.id + '/file',
          filing,
        )
      ).reference,
    ).toBe('TEST-FILING-001');
    const register = (await ws('statutory')).registers.returns;
    const due = Number(
      register.find((r: any) => r.reference === taxReturn.reference)
        ?.outstanding ?? register[0].outstanding,
    );
    expect(due).toBeGreaterThan(0);
    const settle = (amount: string) =>
      input('TAX_PAYMENT', {
        origin: taxReturn.id,
        code: 'TESTVAT',
        bank,
        amount,
        bankReference: 'PAY-DUTY-001',
        authorityReference: 'TEST-CONTROL',
      });
    await create(settle(String(due + 1)), 409);
    await finish(await create(settle(String(due))));
    expect(
      Number((await ws('statutory')).registers.returns[0].outstanding),
    ).toBe(0);
    const workNow = await ws('insurance'),
      line = workNow.deposits.find((i: any) => i.bank === bank);
    const deposit = await create(
      input('SUSPENSE_RECEIPT', { policy: policy.id, bank, source: line.id }),
    );
    await finish(deposit);
    const draft = await call(maker, 'invoices', f.feeInput);
    await call(maker, 'invoices/' + draft.id + '/issue', {
      expected_state_version: draft.state_version,
      idempotency_key: 'cycle-suspense-invoice',
      finance_dimensions: { BRANCH: f.branch, COST_CENTRE: 'HQ' },
    });
    await create(
      input('SUSPENSE_APPLY', {
        policy: policy.id,
        origin: deposit.id,
        source: draft.id,
        amount: '50',
        paymentMethod: 'CASH',
      }),
      409,
    );
    const ar = await create(
      input('SUSPENSE_APPLY', {
        policy: policy.id,
        origin: deposit.id,
        source: draft.id,
        amount: '50',
      }),
    );
    const allocation = await finish(ar);
    expect(allocation.journalId).toBeTruthy();
    const [receipt] = await f.db.query(
      'SELECT r.payment_method,r.settlement_account_code,r.payment_reference FROM finance_cycle_suspense_applications a JOIN receipts r ON r.id=a.receipt_id WHERE a.id=$1',
      [ar.id],
    );
    expect(receipt).toMatchObject({
      payment_method: 'BANK_TRANSFER',
      settlement_account_code: '112001',
      payment_reference: bankReference,
    });
    await post(
      maker,
      'foundation/gl/journals/' + allocation.journalId + '/reverse',
      {
        input: {
          reference: 'WRONG-SOURCE',
          date: today,
          description: 'Use the controlled correction instead',
          evidence,
        },
      },
      409,
    );
    const balance = async () =>
      Number(
        (
          await f.db.query('SELECT balance_amount FROM invoices WHERE id=$1', [
            draft.id,
          ])
        )[0].balance_amount,
      );
    expect(await balance()).toBe(50);
    const undo = await create(
      input('SUSPENSE_UNAPPLY', {
        origin: ar.id,
        reason: 'Correction of the debtor reference',
      }),
    );
    await finish(undo);
    expect(await balance()).toBe(100);
    const restored = await create(
      input('SUSPENSE_APPLY', {
        policy: policy.id,
        origin: deposit.id,
        source: draft.id,
        amount: '50',
      }),
    );
    await finish(restored);
    expect(await balance()).toBe(50);
    const investments = await create(
      input('ACCOUNT_POLICY', {
        roles: {
          investmentAsset: 'COMPUTERS',
          investmentIncome: 'INVEST_INCOME',
          investmentGain: 'INVEST_INCOME',
          investmentLoss: 'SERVICE_COST',
        },
      }),
    );
    await approve(investments);
    const lot = await create(
      input('INVESTMENT_BUY', {
        policy: investments.id,
        instrument: 'Acceptance investment',
        classification: 'FVTPL',
        quantity: '10',
        amount: '20',
        bank,
      }),
    );
    await finish(lot);
    await finish(
      await create(
        input('INVESTMENT_VALUE', {
          policy: investments.id,
          origin: lot.id,
          amount: '30',
        }),
      ),
    );
    await finish(
      await create(
        input('INVESTMENT_INCOME', {
          policy: investments.id,
          origin: lot.id,
          amount: '1',
          bank,
        }),
      ),
    );
    await finish(
      await create(
        input('INVESTMENT_SELL', {
          policy: investments.id,
          origin: lot.id,
          quantity: '5',
          amount: '18',
          bank,
        }),
      ),
    );
    const holdings = (await ws('insurance')).registers.investments.find(
      (x: any) => x.instrument === 'Acceptance investment',
    );
    expect([
      Number(holdings.units),
      Number(holdings.carrying_amount),
      Number(holdings.income),
    ]).toEqual([5, 15, 1]);
    const component = 'PAA_RELEASE',
      group = 'SOURCE-ONLY',
      run = 'SIGNED-NONPREMIUM';
    const plan = await create(
      input('MEASUREMENT_PLAN', {
        end: today,
        run,
        components: [{ group, component }],
      }),
    );
    await approve(plan);
    const source = await create(
      input('MEASUREMENT_INPUT', {
        plan: plan.id,
        group,
        component,
        basis: 'ACTUARIAL',
      }),
    );
    await approve(source);
    const pinned = await call(
        checker,
        'cycles/documents/' + source.id + '?' + query,
      ),
      keys = generateKeyPairSync('ed25519'),
      priorKey = process.env.FINANCE_IFRS17_MEASUREMENT_KEYS;
    const issuer = 'ACTUARIAL-TEST',
      keyId = 'CURRENT',
      bookId = f.scope.bookId,
      companyId = f.company;
    try {
      process.env.FINANCE_IFRS17_MEASUREMENT_KEYS = JSON.stringify([
        {
          issuer,
          keyId,
          bookId,
          companyId,
          validFrom: '2020-01-01',
          validUntil: '2099-01-01',
          publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }),
        },
      ]);
      const payload = {
        schema: 'FINANCE_IFRS17_MOVEMENT_V2',
        companyId,
        bookId,
        contextHash: f.contextHash,
        issuer,
        keyId,
        approvedAt: new Date().toISOString(),
        movementId: randomUUID(),
        group,
        run,
        component,
        date: today,
        currency: 'TZS',
        memoranda: [],
        sources: [{ id: source.id, hash: pinned.document.digest }],
        lines: [],
      };
      const send = (value: typeof payload, expected?: number) =>
        post(
          maker,
          'foundation/gl/measurements',
          {
            input: {
              payload: value,
              signature: sign(
                null,
                Buffer.from(canonicalFinanceJson(value)),
                keys.privateKey,
              ).toString('base64'),
            },
          },
          expected,
        );
      await send(
        { ...payload, sources: [{ id: source.id, hash: '0'.repeat(64) }] },
        409,
      );
      const first = await send(payload);
      expect((await send(payload)).id).toBe(first.id);
      const checklist = await call(
        checker,
        'cycles/periods/' + p.id + '/checks?' + query,
      );
      expect(
        checklist.checks.find((r: any) => r.area === 'INSURANCE').issues,
      ).toEqual([]);
    } finally {
      if (priorKey === undefined)
        delete process.env.FINANCE_IFRS17_MEASUREMENT_KEYS;
      else process.env.FINANCE_IFRS17_MEASUREMENT_KEYS = priorKey;
    }
    const cedant = randomUUID();
    await f.db.query(
      "INSERT INTO companies(id,name,slug,company_type) VALUES($1,'Test Ceding Insurer','test-ceding-insurer','INSURANCE_COMPANY')",
      [cedant],
    );
    await f.db.query(
      "INSERT INTO reinsurance_premium_accounts(company_id,participant_company_id,account_no,period_from,period_to,currency,net_premium_due,outstanding_amount,status) VALUES($1,$2,'ASSUMED-01',$3,$3,'TZS',75,75,'CONFIRMED')",
      [cedant, f.company, today],
    );
    const ri = f.reinsurance;
    const routes = await ri(f.deputy, 'settlements/options');
    expect(routes.counterparties).toContainEqual({
      id: cedant,
      name: 'Test Ceding Insurer',
    });
    expect(routes.methods).toContainEqual(
      expect.objectContaining({
        method: 'BANK_TRANSFER',
        direction: 'INCOMING',
      }),
    );
    const request = {
      request_key: randomUUID(),
      counterparty_company_id: cedant,
      settlement_type: 'PREMIUM',
      cash_direction: 'IN',
      currency: 'TZS',
      gross_amount: '75',
      payment_method: 'BANK_TRANSFER',
      finance_dimensions: {
        BRANCH: f.branch,
        DEPARTMENT: f.department,
        COST_CENTRE: 'HQ',
      },
    };
    const draftSettlement = await ri(f.deputy, 'settlements', request);
    expect(draftSettlement).toMatchObject({
      gross_amount: '75.00',
      net_amount: '75.00',
      balance_amount: '75.00',
    });
    expect((await ri(f.deputy, 'settlements', request)).id).toBe(
      draftSettlement.id,
    );
    await ri(f.deputy, 'settlements', { ...request, gross_amount: '76' }, 409);
    const native = 'settlements/' + draftSettlement.id;
    await ri(f.deputy, native + '/submit', {});
    await ri(f.deputy, native + '/approve', {}, 403);
    await ri(maker, native + '/approve', {}, 409);
    const approvals = await Promise.allSettled([
      ri(checker, native + '/approve', {}),
      ri(checker, native + '/approve', {}),
    ]);
    expect(approvals.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(approvals.find((r) => r.status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({
        message: expect.stringContaining('409'),
      }),
    });
    await ri(maker, native + '/pay', {}, 409);
    const proof = { payment_reference: 'ASSUMED-BANK-01' };
    const paid = await ri(maker, native + '/pay', proof);
    expect(paid).toMatchObject({
      status: 'PAID',
      payment_reference: proof.payment_reference,
      settlement_account_code: '112001',
    });
    expect((await ri(maker, native + '/pay', proof)).finance_event_id).toBe(
      paid.finance_event_id,
    );
    await ri(
      maker,
      native + '/pay',
      { payment_reference: 'ANOTHER-PAYMENT' },
      409,
    );
    const [nativeJournal] = await f.db.query(
      "SELECT p.candidate_id id,c.subject_hash hash FROM finance_operating_postings p JOIN finance_journal_candidates c ON c.id=p.candidate_id WHERE p.source_id=$1 AND p.source_type='REINSURANCE_SETTLEMENT'",
      [draftSettlement.id],
    );
    const url =
        'foundation/operating-postings/' + nativeJournal.id + '/approve',
      decision = { subjectHash: nativeJournal.hash };
    await post(f.deputy, url, decision);
    const approvedJournal = await post(checker, url, decision);
    expect((await post(checker, url, decision)).journalId).toBe(
      approvedJournal.journalId,
    );
    const [bankLine] = await f.db.query(
      "SELECT functional_debit::text debit,functional_credit::text credit FROM finance_foundation_lines WHERE journal_id=$1 AND account_code='112001'",
      [approvedJournal.journalId],
    );
    expect(Number(bankLine.debit)).toBe(75);
    expect(Number(bankLine.credit)).toBe(0);
    return;
  }
  const release = (d: any, who = checker, status?: number) =>
    post(
      who,
      'cycles/documents/' + d.id + '/release',
      { reason: 'Reconciliations reviewed' },
      status,
    );
  const certify = async (periodId: string) => {
    for (const area of [
      'CASH',
      'RECEIVABLES',
      'PAYABLES',
      'ASSETS',
      'INSURANCE',
      'TAX',
      'GL',
    ]) {
      const signoff = await create(
        input('SUBLEDGER', { area, period: periodId }),
      );
      await approve(signoff);
    }
  };
  for (const held of [...close.periods]
    .filter((r: any) => r.state === 'CLOSED')
    .sort((a: any, b: any) => b.start.localeCompare(a.start))) {
    const reopen = await create(
      input('REOPEN', {
        period: held.id,
        reason: 'Review the independent historical close',
      }),
    );
    await release(reopen);
  }
  const regular = close.periods.find((r: any) => r.label === 'PRECEDING');
  const monthly = await create(
    input('CALENDAR', { period: regular.id, owner: maker, deadline: today }),
  );
  await approve(monthly);
  await certify(regular.id);
  const monthlyClose = await create(input('CLOSE', { period: regular.id }));
  await release(monthlyClose);
  const monthlyDetail = await call(
    checker,
    'cycles/documents/' + monthlyClose.id + '?' + query,
  );
  expect(monthlyDetail.document.data.yearEnd).toBe(false);
  expect(monthlyDetail.carry).toEqual([]);
  let prior = (await ws('closing')).periods.find(
    (r: any) => r.label === 'PREVIOUS',
  );
  if (prior.state === 'CLOSED') {
    const opening = await create(
      input('REOPEN', {
        period: prior.id,
        reason: 'Prepare the historical year-end acceptance case',
      }),
    );
    await release(opening);
    prior = (await ws('closing')).periods.find((r: any) => r.id === prior.id);
  }
  const schedule = await create(
    input('CALENDAR', { period: prior.id, owner: maker, deadline: today }),
  );
  await approve(schedule);
  const priorChecks = await call(
    checker,
    'cycles/periods/' + prior.id + '/checks?' + query,
  );
  expect(priorChecks.issues).toEqual([]);
  const retainedPolicy = await create(
    input('ACCOUNT_POLICY', { roles: { retained: 'RETAINED' } }, prior.finish),
  );
  await approve(retainedPolicy);
  const sweep = await create(
    input(
      'YEAR_END',
      { policy: retainedPolicy.id, period: prior.id },
      prior.finish,
    ),
  );
  expect((await finish(sweep)).journalId).toBeTruthy();
  await certify(prior.id);

  const closed = await create(input('CLOSE', { period: prior.id }));
  await release(closed, maker, 403);
  await release(closed);
  expect(
    (await ws('closing')).periods.find((r: any) => r.id === prior.id).state,
  ).toBe('CLOSED');
  const carried = async () =>
    (await call(checker, 'cycles/documents/' + closed.id + '?' + query)).carry;
  const balanceFor = (rows: any[], account: string) =>
    Number(rows.find((r) => r.account_code === account)?.balance);
  expect(balanceFor(await carried(), '312001')).toBe(-300);
  expect(balanceFor(await carried(), '4100')).toBe(0);
  expect((await carried()).every((r: any) => r.current)).toBe(true);
  const reopened = await create(
    input('REOPEN', { period: prior.id, reason: 'Audit correction' }),
  );
  await release(reopened);
  expect(
    (await ws('closing')).periods.find((r: any) => r.id === prior.id),
  ).toMatchObject({ state: 'OPEN', revision: prior.revision + 2 });
  expect((await carried()).every((r: any) => !r.current)).toBe(true);
}
