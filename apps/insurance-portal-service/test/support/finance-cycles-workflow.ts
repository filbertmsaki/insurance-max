import { randomUUID, generateKeyPairSync, sign } from 'node:crypto';
import { ReinsuranceBankEvidence1801100000000 } from '../../src/database/migrations/1801100000000-ReinsuranceBankEvidence';
import { filedTaxRows } from '../../src/modules/tenant/finance/financial-reporting/report-tax-filings';
import { canonicalFinanceJson } from '../../src/modules/tenant/finance/foundation/finance-configuration/finance-configuration.types';
import type { exerciseTradePayables } from './finance-trade-payables-workflow';

export async function exerciseCycles(
  f: Parameters<typeof exerciseTradePayables>[0] & {
    query: string;
    invoice: string;
    insurer: boolean;
    otherBranch: string;
    counterpartyReader: (
      company: string,
    ) => Promise<(path: string, restricted?: boolean) => Promise<any>>;
    reinsuranceRead: (branch: string, path: string) => Promise<any>;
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
  const create = async (v: any, expected?: number) => {
    const saved = await post(maker, 'cycles/documents', { input: v }, expected);
    return expected
      ? saved
      : (await call(checker, 'cycles/documents/' + saved.id + '?' + query))
          .document;
  };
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
  if (f.insurer) {
    await approve(
      await create(
        input('TAX_RULE', {
          ...rule.fields,
          code: 'ACCEPT-DUTY',
          family: 'STAMP',
          method: 'FIXED',
          rate: '2',
          recoverable: '0',
        }),
      ),
    );
  }
  const taxGroup = await create(
    input('TAX_GROUP', {
      codes: f.insurer ? ['TESTVAT', 'ACCEPT-DUTY'] : ['TESTVAT'],
      applies: 'OFFICE',
      ends: today,
    }),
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
      party: (
        await f.db.query('SELECT customer_id FROM invoices WHERE id=$1', [
          invoice,
        ])
      )[0].customer_id,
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
        closing: '200',
        csv: [
          'date,reference,amount',
          today + ',' + bankReference + ',50',
          today + ',ASSUMED-BANK-01,75',
          today + ',SPLIT-BANK-02,75',
        ].join('\n'),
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
    // File, partly pay, amend with a second tax code, then settle each remaining liability.
    const installment = Math.min(1, due);
    await finish(await create(settle(String(installment))));
    const [policyHolder] = await f.db.query(
      "INSERT INTO policies(company_id,insurer_company_id,customer_id,category_id,product_id,policy_no,channel_type,policy_status,start_date,end_date,issue_date) SELECT i.company_id,i.company_id,i.customer_id,p.category_id,p.id,'MEASURE-POLICY','DIRECT','ACTIVE',$3::date,$3::date+30,$3 FROM invoices i JOIN insurance_products p ON p.company_id=i.company_id AND p.product_code='PROP' WHERE i.id=$1 AND i.company_id=$2 RETURNING id,customer_id",
      [invoice, f.company, today],
    );
    const [issuedVersion] = await f.db.query(
      "INSERT INTO policy_versions(company_id,policy_id,version_number,version_type,status,effective_from,effective_to,policy_snapshot,policy_snapshot_hash,pricing_snapshot,pricing_result_hash,customer_snapshot,customer_snapshot_hash,asset_manifest,asset_manifest_hash,regulatory_reference,is_current) VALUES($1,$2,1,'NEW_BUSINESS','ACTIVE',$3::date,$3::date+30,$4,$5,'{}',$5,'{}',$5,'{}',$5,'MEASURE-COVER',true) RETURNING id",
      [
        f.company,
        policyHolder.id,
        today,
        { totals: { basicPremium: '100', totalPremium: '100' } },
        evidence.hash,
      ],
    );
    const duty = await create(
      input('TAX_ASSESS', {
        code: 'ACCEPT-DUTY',
        sourceType: 'POLICY',
        source: policyHolder.id,
        party: policyHolder.customer_id,
        transaction: 'OFFICE',
        direction: 'OUTPUT',
        mode: 'ACCRUE',
      }),
    );
    expect(duty.data.policyVersion).toBe(issuedVersion.id);
    await finish(duty);
    expect(Number(duty.amount)).toBe(2);
    await create(
      input('TAX_ASSESS', {
        code: 'ACCEPT-DUTY',
        sourceType: 'POLICY',
        source: policyHolder.id,
        party: policyHolder.customer_id,
        transaction: 'OFFICE',
        direction: 'OUTPUT',
        mode: 'ACCRUE',
      }),
      409,
    );
    const amendment = await create(
      input('TAX_RETURN', {
        from: today,
        end: today,
        group: taxGroup.id,
        authority: 'TEST',
        supersedes: taxReturn.id,
      }),
    );
    if (amendment.financial) await finish(amendment);
    else await approve(amendment);
    await post(checker, 'cycles/documents/' + amendment.id + '/file', {
      input: { ...filing.input, reference: 'TEST-AMENDMENT' },
    });
    await create(settle('1'), 409);
    const payCode = async (code: string, amount: number, reference: string) => {
      const v = settle(String(amount));
      return finish(
        await create({
          ...v,
          fields: {
            ...v.fields,
            origin: amendment.id,
            code,
            bankReference: reference,
          },
        }),
      );
    };
    const filingRows = () =>
      filedTaxRows(f.db.manager, f.scope.bookId, today, today);
    const before = await filingRows();
    expect(
      before.find((row) => row.key === 'filing/' + amendment.id + '/due'),
    ).toMatchObject({ amount: String(due + 2 - installment) });
    expect(
      before.find((row) => row.key === 'filing/' + taxReturn.id + '/assessed')
        ?.label,
    ).toContain('Superseded');
    if (due > installment)
      await payCode('TESTVAT', due - installment, 'VAT-BALANCE');
    const dutySettlement = await payCode('ACCEPT-DUTY', 2, 'DUTY-BALANCE');
    const report = await filingRows();
    expect(
      report.find((row) => row.key === 'filing/' + amendment.id + '/paid')
        ?.journals,
    ).toContain(dutySettlement.journalId);
    expect(
      report.find((row) => row.key === 'filing/' + amendment.id + '/due')
        ?.amount,
    ).toBe('0');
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
    const issuedFee = await call(maker, 'invoices/' + draft.id + '/issue', {
      expected_state_version: draft.state_version,
      idempotency_key: 'cycle-suspense-invoice',
      finance_dimensions: { BRANCH: f.branch, COST_CENTRE: 'HQ' },
    });
    const [feeCandidate] = await f.db.query(
      'SELECT subject_hash hash FROM finance_journal_candidates WHERE id=$1',
      [issuedFee.journal_candidate_id],
    );
    const feeVote =
      'foundation/operating-postings/' +
      issuedFee.journal_candidate_id +
      '/approve';
    await post(f.deputy, feeVote, { subjectHash: feeCandidate.hash });
    await post(checker, feeVote, { subjectHash: feeCandidate.hash });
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
    const channelPolicy = await create(
      input('ACCOUNT_POLICY', {
        roles: {
          partnerReceivable: 'AR',
          partnerPayable: 'ACCRUED',
          commissionPayable: 'TRADE_AP',
          commissionExpense: 'SERVICE_COST',
          acquisitionAsset: 'PREPAID',
          acquisitionExpense: 'SERVICE_COST',
        },
      }),
    );
    await approve(channelPolicy);
    for (const channel of ['BROKER', 'AGENT', 'BANCASSURANCE']) {
      const companyType = channel === 'AGENT' ? 'AGENCY' : channel,
        party = randomUUID();
      await f.db.query(
        'INSERT INTO companies(id,name,slug,company_type) VALUES($1,$2,$3,$4)',
        [
          party,
          'Insurance partner ' + channel,
          'partner-' + party,
          companyType,
        ],
      );
      await f.db.query(
        "INSERT INTO insurance_company_partners(insurer_company_id,intermediary_company_id,partner_type,status,scope_mode,start_date) VALUES($1,$2,$3,'ACTIVE','LEGACY',$4)",
        [f.company, party, companyType, today],
      );
      const agreement = await create(
        input('PARTNER_AGREEMENT', {
          party,
          channel,
          ends: today,
          rate: '5',
          trigger: 'ISSUE',
        }),
      );
      await approve(agreement);
      const bill = await call(maker, 'invoices', {
        ...f.feeInput,
        intermediary_company_id: party,
        invoice_type: 'PREMIUM',
        items: [
          {
            item_type: 'PREMIUM',
            item_name: channel + ' policy',
            quantity: 1,
            unit_amount: 100,
            total_amount: 100,
          },
        ],
      });
      const issued = await call(maker, 'invoices/' + bill.id + '/issue', {
        expected_state_version: bill.state_version,
        idempotency_key: randomUUID(),
        finance_dimensions: input('', {}).dimensions,
      });
      expect(issued.accounting_status).toBe('MEMORANDUM_RECORDED');
      const item = (entry: string, source: string) =>
        create(
          input('PARTNER_ITEM', {
            entry,
            source,
            agreement: agreement.id,
            policy: channelPolicy.id,
          }),
        );
      const receivable = await item('PREMIUM', bill.id);
      await approve(receivable);
      expect(
        Number(
          (await ws('insurance')).registers.partners.find(
            (r: any) => r.channel === channel,
          ).due_from,
        ),
      ).toBe(100);
      if (channel === 'BROKER') {
        const commission = await create(
          input('COMMISSION_EARNED', {
            policy: channelPolicy.id,
            agreement: agreement.id,
            source: bill.id,
          }),
        );
        await finish(commission);
        expect(Number(commission.amount)).toBe(5);
        const acquisition = await create(
          input('ACQUISITION', {
            policy: channelPolicy.id,
            group: 'BROKER-POLICIES',
            source: commission.id,
            election: 'DEFER',
            amount: '5',
          }),
        );
        await finish(acquisition);
        const release = input('ACQUISITION_RELEASE', {
          policy: channelPolicy.id,
          origin: acquisition.id,
          amount: '2',
        });
        const amortization = await create(release);
        const j = await finish(amortization);
        expect((await create(release)).id).toBe(amortization.id);
        await create(
          input('ACQUISITION_RELEASE', { ...release.fields, amount: '4' }),
          409,
        );
        const [net] = await f.db.query(
          `SELECT sum(l.transaction_debit-l.transaction_credit)::float total FROM finance_cycle_documents d
          JOIN finance_foundation_lines l ON l.journal_id=d.journal_id WHERE d.id=ANY($1::uuid[]) AND l.role_code='PREPAID'`,
          [[acquisition.id, amortization.id]],
        );
        expect(j.journalId).toBeTruthy();
        expect(net.total).toBe(3);
      }
      const proof = channel + '-REMIT';
      const payment = await call(maker, 'payment-transactions/manual', {
        invoice_id: bill.id,
        customer_id: f.feeInput.customer_id,
        provider_code: 'MANUAL',
        payment_reference: proof,
        payment_method: 'BANK_TRANSFER',
        currency_code: 'TZS',
        amount: 100,
        payer_name: channel,
        idempotency_key: randomUUID(),
      });
      const receipt = await call(maker, 'receipts/post', {
        payment_transaction_id: payment.id,
        invoice_id: bill.id,
        allocation_amount: 100,
        idempotency_key: randomUUID(),
      });
      const [candidate] = await f.db.query(
        'SELECT subject_hash hash FROM finance_journal_candidates WHERE id=$1',
        [receipt.journal_candidate_id],
      );
      const approval =
        'foundation/operating-postings/' +
        receipt.journal_candidate_id +
        '/approve';
      await post(f.deputy, approval, { subjectHash: candidate.hash });
      const postedReceipt = await post(checker, approval, {
        subjectHash: candidate.hash,
      });
      const remittance = await item('REMITTANCE', receipt.id);
      await approve(remittance);
      const settle = input('PARTNER_SETTLE', {
        policy: channelPolicy.id,
        party,
        bank,
        items: [receivable.id, remittance.id],
      });
      const cleared = await create(settle);
      expect(cleared.financial).toBe(false);
      await approve(cleared);
      const detail = (
        await call(checker, 'cycles/documents/' + cleared.id + '?' + query)
      ).document;
      expect(detail.data.settled).toContainEqual(
        expect.objectContaining({ source: postedReceipt.journalId }),
      );
      await create({ ...settle, reference: randomUUID() }, 409);
      const [cash] = await f.db.query(
        'SELECT sum(transaction_debit)::float amount FROM finance_foundation_lines WHERE journal_id=$1 AND account_code=$2',
        [postedReceipt.journalId, '112001'],
      );
      expect(cash.amount).toBe(100);
      expect(detail.journal_id).toBeNull();
    }
    const cedant = randomUUID();
    await f.db.query(
      "INSERT INTO companies(id,name,slug,company_type,verification_status) VALUES($1,'Test Ceding Insurer','test-ceding-insurer','INSURANCE_COMPANY','VERIFIED')",
      [cedant],
    );
    const [assumedPremium] = await f.db.query(
      "INSERT INTO reinsurance_premium_accounts(company_id,participant_company_id,account_no,period_from,period_to,currency,net_premium_due,outstanding_amount,status) VALUES($1,$2,'ASSUMED-01',$3,$3,'TZS',75,75,'CONFIRMED') RETURNING id",
      [cedant, f.company, today],
    );
    const [cededPremium] = await f.db.query(
      "INSERT INTO reinsurance_premium_accounts(company_id,participant_company_id,account_no,period_from,period_to,currency,net_premium_due,outstanding_amount,status) VALUES($1,$2,'CEDED-01',$3,$3,'TZS',11,11,'CONFIRMED') RETURNING id",
      [f.company, cedant, today],
    );
    const [loss] = await f.db.query(
      "INSERT INTO claims(company_id,insurer_company_id,policy_id,customer_id,branch_id,claim_no,claim_notification_number,cover_note_reference_number,claim_report_date,loss_date,loss_nature,loss_type,loss_location,description,currency_code) VALUES($1,$1,$2,$3,$4,'MEASURE-LOSS','MEASURE-NOTICE','MEASURE-COVER',$5,$5,'Damage','Accident','Dar es Salaam','Signed loss measurement','TZS') RETURNING id",
      [f.company, policyHolder.id, policyHolder.customer_id, f.branch, today],
    );
    await f.db.query(
      "INSERT INTO claim_decisions(company_id,claim_id,decision_no,decision_type,liability_status,amount_claimed,amount_admitted,amount_declined,currency_code,reason,decision_snapshot,decision_snapshot_hash,status,created_by,approved_by,approved_at) VALUES($1,$2,'MEASURE-DECISION','APPROVE','ADMITTED',24,24,0,'TZS','Admitted loss',jsonb_build_object('admitted',24),$3,'APPROVED',$4,$5,$6)",
      [f.company, loss.id, evidence.hash, maker, checker, today],
    );
    const intake = await call(checker, 'integrations?' + query);
    const admitted = intake.claims.find(
      (r: { claim_id: string }) => r.claim_id === loss.id,
    );
    expect(admitted).toMatchObject({ finance_document: null, state: null });
    const claimRecon = async () =>
      (
        await call(
          checker,
          'integrations/reconciliation?' +
            query +
            '&from=' +
            today +
            '&to=' +
            today +
            '&system=NATIVE&currency=TZS',
        )
      ).rows.find(
        (row: { key: string }) =>
          row.key === 'CLAIM_DECISION/' + admitted.decision_id,
      );
    expect((await claimRecon()).status).toBe('AWAITING_POSTING');
    const [cession] = await f.db.query(
      "INSERT INTO policy_cessions(company_id,branch_id,policy_id,cession_no,cession_type,effective_from,effective_to,currency,gross_sum_insured,gross_premium,retention_amount,retained_premium,ceded_sum_insured,ceded_premium,ceded_share_percent) VALUES($1,$2,$3,'MEASURE-CESSION','TREATY',$4::date,$4::date+30,'TZS',100,22,50,11,50,11,50) RETURNING id",
      [f.company, f.branch, policyHolder.id, today],
    );
    const [participant] = await f.db.query(
      "INSERT INTO policy_cession_participants(company_id,cession_id,participant_company_id,participant_code,participation_date,premium_share,sum_insured_share,ceded_premium_share) VALUES($1,$2,$3,'MEASURE-PART',$4,100,50,11) RETURNING id",
      [f.company, cession.id, cedant, today],
    );
    const [recoverable] = await f.db.query(
      "INSERT INTO reinsurance_claim_recoveries(company_id,branch_id,claim_id,cession_id,cession_participant_id,participant_company_id,recovery_no,currency,gross_claim_amount,participant_share_percent,expected_recovery,admitted_recovery,outstanding_recovery,status,admitted_at) VALUES($1,$2,$3,$4,$5,$6,'MEASURE-RECOVERY','TZS',24,50,12,12,12,'ADMITTED',$7) RETURNING id",
      [f.company, f.branch, loss.id, cession.id, participant.id, cedant, today],
    );
    const observed = [
      {
        component: 'CLAIM_INCURRED',
        basis: 'CLAIM',
        source: loss.id,
        amount: '24',
        dr: 'SERVICE_COST',
        cr: 'ACCRUED',
        party: policyHolder.customer_id,
      },
      {
        component: 'CEDED_CLAIM',
        basis: 'CEDED_RECOVERY',
        source: recoverable.id,
        amount: '12',
        dr: 'CEDED_RECEIVABLE',
        cr: 'REINS_COST',
        party: cedant,
      },
      {
        component: 'CEDED_PREMIUM',
        basis: 'CEDED_PREMIUM',
        source: cededPremium.id,
        amount: '11',
        dr: 'REINS_COST',
        cr: 'TRADE_AP',
        party: cedant,
      },
      {
        component: 'ASSUMED_PREMIUM',
        basis: 'ASSUMED_PREMIUM',
        source: assumedPremium.id,
        amount: '75',
        dr: 'CEDED_RECEIVABLE',
        cr: 'LRC',
        party: cedant,
      },
    ];
    const [insuredMemo] = await f.db.query(
      "SELECT id,subject_hash hash FROM finance_gl_premium_memos WHERE book_id=$1 AND event_type='ISSUED' AND accounting_date=$2 ORDER BY id LIMIT 1",
      [f.scope.bookId, today],
    );
    expect(insuredMemo).toBeDefined();
    const component = 'PAA_RELEASE',
      group = 'SOURCE-ONLY',
      run = 'SIGNED-NONPREMIUM';
    const plan = await create(
      input('MEASUREMENT_PLAN', {
        end: today,
        run,
        components: [
          { group, component },
          { group, component: 'FINANCE_ACCRETION' },
          ...observed.map(({ component }) => ({ group, component })),
        ],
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
        memoranda: [insuredMemo] as { id: string; hash: string }[],
        sources: [{ id: source.id, hash: pinned.document.digest }],
        lines: [
          {
            role: 'LRC',
            debit: '17.50',
            credit: '0',
            dimensions: input('', {}).dimensions,
          },
          {
            role: 'INSURANCE_REVENUE',
            debit: '0',
            credit: '17.50',
            dimensions: input('', {}).dimensions,
          },
        ],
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
      const firstVote =
        'foundation/operating-postings/' + first.id + '/approve';
      await post(f.deputy, firstVote, { subjectHash: first.hash });
      const revenuePosting = await post(checker, firstVote, {
        subjectHash: first.hash,
      });
      const financeSource = await create(
        input('MEASUREMENT_INPUT', {
          plan: plan.id,
          group,
          component: 'FINANCE_ACCRETION',
          basis: 'ACTUARIAL',
        }),
      );
      await approve(financeSource);
      const financePin = (
        await call(
          checker,
          'cycles/documents/' + financeSource.id + '?' + query,
        )
      ).document;
      const financialInput = {
        ...payload,
        memoranda: [],
        movementId: randomUUID(),
        component: 'FINANCE_ACCRETION',
        sources: [{ id: financeSource.id, hash: financePin.digest }],
        lines: [
          {
            role: 'INS_FINANCE',
            debit: '13.25',
            credit: '0',
            dimensions: input('MEASUREMENT_INPUT', {}).dimensions,
          },
          {
            role: 'LRC',
            debit: '0',
            credit: '13.25',
            dimensions: input('MEASUREMENT_INPUT', {}).dimensions,
          },
        ],
      };
      const financeMovement = await send(financialInput);
      const votePath =
        'foundation/operating-postings/' + financeMovement.id + '/approve';
      await post(f.deputy, votePath, { subjectHash: financeMovement.hash });
      const result = await post(checker, votePath, {
        subjectHash: financeMovement.hash,
      });
      expect((await send(financialInput)).id).toBe(financeMovement.id);
      const [trace] = await f.db.query(
        "SELECT count(DISTINCT j.id)::int count,sum(l.transaction_debit)::float debit,sum(l.transaction_credit)::float credit FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE j.id=$1 AND j.mode='LIVE'",
        [result.journalId],
      );
      expect(trace).toEqual({ count: 1, debit: 13.25, credit: 13.25 });
      const insuranceJournals = [revenuePosting.journalId, result.journalId];
      for (const entry of observed) {
        const sourceDoc = await create(
          input('MEASUREMENT_INPUT', {
            plan: plan.id,
            group,
            component: entry.component,
            basis: entry.basis,
            source: entry.source,
            ...(entry.basis === 'CLAIM'
              ? { decision: admitted.decision_id }
              : {}),
          }),
        );
        expect(sourceDoc.data).toMatchObject({
          source: entry.source,
          party: entry.party,
        });
        expect(Number(sourceDoc.data.observed)).toBe(Number(entry.amount));
        await approve(sourceDoc);
        const signed = {
          ...financialInput,
          component: entry.component,
          movementId: randomUUID(),
          sources: [{ id: sourceDoc.id, hash: sourceDoc.digest }],
          lines: [
            { ...payload.lines[0], role: entry.dr, debit: entry.amount },
            { ...payload.lines[1], role: entry.cr, credit: entry.amount },
          ],
        };
        const movement = await send(signed);
        const route =
          'foundation/operating-postings/' + movement.id + '/approve';
        await post(f.deputy, route, { subjectHash: movement.hash });
        const { journalId } = await post(checker, route, {
          subjectHash: movement.hash,
        });
        expect((await send(signed)).id).toBe(movement.id);
        insuranceJournals.push(journalId);
        if (entry.basis === 'CLAIM')
          expect(await claimRecon()).toMatchObject({
            status: 'MEASUREMENT_POSTED',
            journal_id: journalId,
          });
        const legs = await f.db.query(
          'SELECT role_code role,transaction_debit::float debit,transaction_credit::float credit FROM finance_foundation_lines WHERE journal_id=$1 ORDER BY transaction_debit DESC',
          [journalId],
        );
        expect(legs).toEqual([
          { role: entry.dr, debit: Number(entry.amount), credit: 0 },
          { role: entry.cr, debit: 0, credit: Number(entry.amount) },
        ]);
      }
      const reporting = 'financial-reporting',
        workspace = await call(checker, reporting + '?' + query);
      const incomeRule = await create(
        input('TAX_RULE', {
          ...rule.fields,
          code: 'ACCEPT-CIT',
          family: 'INCOME_TAX',
          basis: 'PROFIT',
          recoverable: '0',
        }),
      );
      await approve(incomeRule);
      const incomeGroup = await create(
        input('TAX_GROUP', {
          codes: ['ACCEPT-CIT'],
          applies: 'OFFICE',
          ends: today,
        }),
      );
      await approve(incomeGroup);
      const incomeAccounts = workspace.accounts
        .filter((a: any) => ['INCOME', 'EXPENSE'].includes(a.type))
        .map((a: any) => a.account);
      expect(incomeAccounts).toContain('411001');
      const [actual] = await f.db.query(
        "SELECT coalesce(sum(l.functional_credit-l.functional_debit),0)::float profit FROM finance_foundation_lines l JOIN finance_foundation_journals j ON j.id=l.journal_id WHERE j.mode='LIVE' AND j.book_id=$1 AND j.accounting_date=$2 AND l.account_code=ANY($3)",
        [f.scope.bookId, today, incomeAccounts],
      );
      const adjustments = Math.max(100, Math.ceil(100 - actual.profit));
      const incomeAssessment = input('TAX_ASSESS', {
        code: 'ACCEPT-CIT',
        sourceType: 'TAXABLE_PROFIT',
        from: today,
        adjustments: String(adjustments),
        direction: 'OUTPUT',
        transaction: 'OFFICE',
        mode: 'ACCRUE',
      });
      const income = await create(incomeAssessment);
      expect(Number(income.data.profitComputation.profitBeforeTax)).toBe(
        actual.profit,
      );
      expect(Number(income.amount)).toBe(
        Math.round((actual.profit + adjustments) * 10) / 100,
      );
      await finish(income);
      await create({ ...incomeAssessment, reference: randomUUID() }, 409);
      const incomeReturn = await create(
        input('TAX_RETURN', {
          from: today,
          end: today,
          group: incomeGroup.id,
          authority: 'TEST',
        }),
      );
      if (incomeReturn.financial) await finish(incomeReturn);
      else await approve(incomeReturn);
      await post(checker, 'cycles/documents/' + incomeReturn.id + '/file', {
        input: { day: today, reference: 'TEST-CIT-FILING', evidence },
      });
      await finish(
        await create(
          input('TAX_PAYMENT', {
            origin: incomeReturn.id,
            code: 'ACCEPT-CIT',
            bank,
            amount: income.amount,
            bankReference: 'TEST-CIT-SETTLEMENT',
            authorityReference: 'TEST-CIT-CONTROL',
          }),
        ),
      );
      expect(
        (await filingRows()).find(
          (r) => r.key === 'filing/' + incomeReturn.id + '/due',
        )?.amount,
      ).toBe('0');
      const mapping = await post(maker, reporting + '/mappings', {
        input: {
          basis: 'Approved insurance operating book',
          effective: today,
          accounts: workspace.accounts.map((a: any) => ({
            ...a,
            section:
              (
                {
                  '411001': 'INSURANCE_REVENUE',
                  '612001': 'INSURANCE_FINANCE',
                  '710001': 'TAX_EXPENSE',
                } as Record<string, string>
              )[a.account] ?? a.section,
            flow: 'OPERATING',
            tax:
              a.account === '212001'
                ? 'OUTPUT_VAT'
                : a.account === '710001'
                  ? 'INCOME_TAX'
                  : a.tax,
          })),
        },
      });
      const reviewReport = (d: any) =>
        post(checker, reporting + '/versions/' + d.id + '/review', {
          input: {
            hash: d.subject_hash,
            decision: 'APPROVED',
            reason:
              'Agreed signed measurements, statutory filing and bank journals',
          },
        });
      await reviewReport(mapping);
      const pack = await post(maker, reporting + '/statements', {
        input: {
          from: today,
          to: today,
          notes: [],
          comparisonReason: 'First approved insurance report',
        },
      });
      await reviewReport(pack);
      const report = (
        await call(
          checker,
          reporting +
            '/versions/' +
            pack.id +
            '/report?' +
            query +
            '&section=all',
        )
      ).tables;
      expect(
        Number(
          report.insurance.find((r: any) => r.key === 'INSURANCE_REVENUE')
            .amount,
        ),
      ).toBe(17.5);
      expect(
        Number(
          report.insurance.find((r: any) => r.key === 'INSURANCE_FINANCE')
            .amount,
        ),
      ).toBe(-13.25);
      expect(report.ledger.map((l: any) => l.reference)).toEqual(
        expect.arrayContaining(insuranceJournals),
      );
      expect(
        report.tax.find((r: any) => r.key === 'filing/' + amendment.id + '/due')
          ?.amount,
      ).toBe('0');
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
    const readySettlement = async (amount: string) => {
      const draft = await ri(f.deputy, 'settlements', {
        ...request,
        gross_amount: amount,
        request_key: randomUUID(),
      });
      const path = 'settlements/' + draft.id;
      await ri(f.deputy, path + '/submit', {});
      await ri(checker, path + '/approve', {});
      return path;
    };
    const duplicate = await readySettlement('75');
    await ri(maker, duplicate + '/pay', proof, 409);
    await ri(
      maker,
      duplicate + '/pay',
      { payment_reference: 'UNKNOWN-MOVEMENT' },
      409,
    );
    const splits = await Promise.all([
      readySettlement('25'),
      readySettlement('50'),
    ]);
    const splitProof = { payment_reference: 'SPLIT-BANK-02' };
    const splitPaid = await Promise.all(
      splits.map((path) => ri(maker, path + '/pay', splitProof)),
    );
    expect(splitPaid[0].bank_statement_line_id).toBe(
      splitPaid[1].bank_statement_line_id,
    );
    expect(splitPaid[0].bank_statement_line_id).toBeTruthy();
    await ri(maker, duplicate + '/pay', splitProof, 409);
    const bankTotal = async (number: string) =>
      Number(
        (
          await f.db.query(
            'SELECT coalesce(sum(x.amount),0) total FROM finance_cb_statement_lines l CROSS JOIN LATERAL finance_ri_live_allocations(l.id) x WHERE l.reference=$1',
            [number],
          )
        )[0].total,
      );
    expect(await bankTotal(proof.payment_reference)).toBe(75);
    expect(await bankTotal(splitProof.payment_reference)).toBe(75);
    const correction = await post(
      maker,
      'foundation/gl/journals/' + approvedJournal.journalId + '/reverse',
      {
        input: {
          reference: 'RI-CASH-CORRECTION',
          description: 'Correct the bank allocation',
          date: today,
          evidence,
        },
      },
    );
    await post(
      f.deputy,
      'foundation/operating-postings/' + correction.id + '/approve',
      { subjectHash: correction.hash },
    );
    await ri(maker, duplicate + '/pay', proof, 409);
    await post(
      checker,
      'foundation/operating-postings/' + correction.id + '/approve',
      { subjectHash: correction.hash },
    );
    expect(await bankTotal(proof.payment_reference)).toBe(0);
    const contender = await readySettlement('75');
    const competing = await Promise.allSettled(
      [duplicate, contender].map((path) => ri(maker, path + '/pay', proof)),
    );
    expect(competing.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(competing.find((r) => r.status === 'rejected')).toMatchObject({
      reason: expect.objectContaining({
        message: expect.stringContaining('409'),
      }),
    });
    expect(await bankTotal(proof.payment_reference)).toBe(75);
    const referenceQuery =
      'settlements?page=1&limit=10&search=' + draftSettlement.settlement_no;
    await expect(
      f.db.transaction(async (manager) => {
        await new ReinsuranceBankEvidence1801100000000().down(
          manager.queryRunner!,
        );
        throw Error('The downgrade removed a linked bank movement.');
      }),
    ).rejects.toThrow('Bank settlement allocations exist');
    const own = await f.reinsuranceRead(f.branch, referenceQuery);
    const other = await f.reinsuranceRead(f.otherBranch, referenceQuery);
    expect(own.data.map((r: any) => r.id)).toEqual([draftSettlement.id]);
    expect(other.data).toEqual([]);
    expect(other.pagination.total).toBe(0);
    // A counterparty's branch identifiers cannot grant access to a different company's branch.
    const [legacy] = await f.db.query(
      "INSERT INTO reinsurance_settlements(company_id,counterparty_company_id,settlement_no,settlement_type,currency,created_by) VALUES($1,$2,'SCOPE-NOBRANCH','PREMIUM','TZS',$3) RETURNING id",
      [f.company, cedant, f.deputy],
    );
    const scopeSearch = 'settlements?page=1&limit=10&search=SCOPE-NOBRANCH';
    const companyRows = await ri(f.deputy, scopeSearch);
    expect(companyRows.data.map((r: any) => r.id)).toEqual([legacy.id]);
    for (const branch of [f.branch, f.otherBranch]) {
      expect(await f.reinsuranceRead(branch, scopeSearch)).toMatchObject({
        data: [],
        pagination: { total: 0 },
      });
      expect(
        (await f.reinsuranceRead(branch, 'settlements')).map((r: any) => r.id),
      ).not.toContain(legacy.id);
    }
    const partner = await f.counterpartyReader(cedant);
    expect(await partner(referenceQuery)).toMatchObject({
      data: [{ id: draftSettlement.id }],
      pagination: { total: 1 },
    });
    for (const search of [referenceQuery, scopeSearch]) {
      expect(await partner(search, true)).toMatchObject({
        data: [],
        pagination: { total: 0 },
      });
    }
    expect(await partner('settlements', true)).toEqual([]);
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
  async function closeMeasurement(
    period: { id: string; finish: string },
    amount: number,
  ) {
    if (!f.insurer) return;
    const component = 'PAA_RELEASE',
      group = 'CLOSING-PORTFOLIO',
      run = 'close-' + period.id,
      day = period.finish;
    const plan = await create(
      input(
        'MEASUREMENT_PLAN',
        { end: day, run, components: [{ group, component }] },
        day,
      ),
    );
    await approve(plan);
    const source = await create(
      input(
        'MEASUREMENT_INPUT',
        { plan: plan.id, group, component, basis: 'ACTUARIAL' },
        day,
      ),
    );
    await approve(source);
    const keys = generateKeyPairSync('ed25519'),
      prior = process.env.FINANCE_IFRS17_MEASUREMENT_KEYS;
    const issuer = 'CLOSE-ACTUARY',
      keyId = 'close',
      dimensions = input('', {}).dimensions;
    try {
      process.env.FINANCE_IFRS17_MEASUREMENT_KEYS = JSON.stringify([
        {
          issuer,
          keyId,
          bookId: f.scope.bookId,
          companyId: f.company,
          validFrom: '2020-01-01',
          validUntil: '2099-01-01',
          publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }),
        },
      ]);
      const payload = {
        schema: 'FINANCE_IFRS17_MOVEMENT_V2',
        companyId: f.company,
        bookId: f.scope.bookId,
        contextHash: f.contextHash,
        issuer,
        keyId,
        approvedAt: new Date().toISOString(),
        movementId: randomUUID(),
        group,
        run,
        component,
        date: day,
        currency: 'TZS',
        memoranda: [],
        sources: [{ id: source.id, hash: source.digest }],
        lines: amount
          ? [
              { role: 'LRC', debit: String(amount), credit: '0', dimensions },
              {
                role: 'INSURANCE_REVENUE',
                debit: '0',
                credit: String(amount),
                dimensions,
              },
            ]
          : [],
      };
      const signed = {
        payload,
        signature: sign(
          null,
          Buffer.from(canonicalFinanceJson(payload)),
          keys.privateKey,
        ).toString('base64'),
      };
      const movement = await post(maker, 'foundation/gl/measurements', {
        input: signed,
      });
      if (amount) {
        const path =
          'foundation/operating-postings/' + movement.id + '/approve';
        await post(f.deputy, path, { subjectHash: movement.hash });
        expect(
          (await post(checker, path, { subjectHash: movement.hash })).journalId,
        ).toBeTruthy();
      } else expect(movement.state).toBe('NO_MOVEMENT');
    } finally {
      if (prior === undefined)
        delete process.env.FINANCE_IFRS17_MEASUREMENT_KEYS;
      else process.env.FINANCE_IFRS17_MEASUREMENT_KEYS = prior;
    }
  }
  const regular = close.periods.find((r: any) => r.label === 'PRECEDING');
  const monthly = await create(
    input('CALENDAR', { period: regular.id, owner: maker, deadline: today }),
  );
  await approve(monthly);
  await closeMeasurement(regular, 0);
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
  await closeMeasurement(prior, 17.5);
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
  expect(balanceFor(await carried(), '312001')).toBe(f.insurer ? -317.5 : -300);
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
