import {
  companyEvidence,
  type FinanceCompanySession,
} from './finance-new-company-session';
import type { approveTestBook } from './finance-approved-book';
import { activePostingBook } from '../../src/modules/tenant/finance/accounting/general-ledger/finance-book-request';
import { reconcileExchange } from '../../src/modules/tenant/finance/integrations/exchange/exchange-reconciliation';

type Book = Awaited<ReturnType<typeof approveTestBook>>;
export async function exerciseIntegrationRegressions(
  s: FinanceCompanySession,
  b: Book,
  sourceId: string,
  failedBatch: string,
) {
  const { maker, checker, deputy, db, company, document, today, call } = s;
  const { scope, query, post, branches, itDepartment } = b;
  const first = today.slice(0, 7) + '-01';
  const previous = new Date(Date.parse(first + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);
  const submit = (who: string, path: string, input: unknown) =>
    post(who, 'integrations/' + path, { input });
  const report = (
    from: string,
    to: string,
    currency: string,
    system = 'HRMS',
  ) =>
    call(
      checker,
      'integrations/reconciliation?' +
        new URLSearchParams({
          ...scope,
          from,
          to,
          currency,
          system,
        }).toString(),
    );
  const dash =
    'financial-reporting/dashboard?' +
    query +
    '&from=' +
    today +
    '&to=' +
    today;
  await submit(checker, 'sources/' + sourceId + '/decision', {
    action: 'RESUME',
    reason: 'Verify cutoff examples',
  });
  const beforeTZS = await report(today, today, 'TZS'),
    beforeUSD = await report(today, today, 'USD');
  const rows = [
    {
      externalKey: 'CURRENCY-CHECK',
      amounts: { GROSS: '100', NET: '90', TAX: '10' },
    },
    {
      externalKey: 'MONTH-END-CHECK',
      amounts: { GROSS: '300', NET: '270', TAX: '30' },
    },
  ].map((r) => ({
    ...r,
    day: today,
    currency: 'TZS',
    code: 'PAYROLL_APPROVED',
    description: r.externalKey,
    dimensions: {
      BRANCH: branches[0].id,
      DEPARTMENT: itDepartment.id,
      COST_CENTRE: 'HQ',
    },
  }));
  await submit(maker, 'expectations', {
    system: 'HRMS',
    evidence: document,
    rows: [
      { ...rows[0], currency: 'USD', amount: '250000' },
      { ...rows[1], day: previous, amount: '300' },
    ],
  });
  expect(
    (
      await submit(maker, 'events', {
        system: 'HRMS',
        evidence: document,
        rows,
      })
    ).state,
  ).toBe('COMPLETED');
  const journals = await db.query(
    `SELECT e.external_key,c.id,c.subject_hash hash FROM finance_exchange_events e JOIN finance_journal_candidates c ON c.id=e.candidate_id WHERE e.external_key=ANY($1)`,
    [rows.map((r) => r.externalKey)],
  );
  const pending = await s.branchRead(branches[0].id, dash),
    outside = await s.branchRead(branches[1].id, dash);
  const department = await s.departmentRead(itDepartment.id, dash);
  for (const j of journals) {
    expect(
      pending.attention.approvals.map((r: { id: string }) => r.id),
    ).toContain(j.id);
    expect(
      department.attention.approvals.map((r: { id: string }) => r.id),
    ).toContain(j.id);
    expect(
      outside.attention.approvals.map((r: { id: string }) => r.id),
    ).not.toContain(j.id);
    const path = 'foundation/operating-postings/' + j.id + '/approve';
    await post(deputy, path, { subjectHash: j.hash });
    await post(checker, path, { subjectHash: j.hash });
  }
  const tzs = await report(today, today, 'TZS'),
    usd = await report(today, today, 'USD');
  expect(Number(tzs.expected)).toBe(Number(beforeTZS.expected));
  expect(Number(tzs.received) - Number(beforeTZS.received)).toBe(400);
  expect(Number(tzs.posted) - Number(beforeTZS.posted)).toBe(400);
  expect(Number(usd.expected) - Number(beforeUSD.expected)).toBe(250000);
  expect([usd.received, usd.posted]).toEqual([
    beforeUSD.received,
    beforeUSD.posted,
  ]);
  expect(
    tzs.rows.find((r: { key: string }) => r.key === rows[0].externalKey),
  ).toMatchObject({
    status: 'SOURCE_MISMATCH',
    expected: null,
    expected_currency: 'USD',
    received_currency: 'TZS',
    posted_currency: 'TZS',
    expected_on: today,
    received_on: today,
  });
  const old = await report(previous, previous, 'TZS');
  expect(
    old.rows.find((r: { key: string }) => r.key === rows[1].externalKey),
  ).toMatchObject({
    status: 'MISSING',
    received: null,
    posted: null,
    received_on: null,
  });
  expect(
    tzs.rows.find((r: { key: string }) => r.key === rows[1].externalKey),
  ).toMatchObject({
    day: today,
    expected: null,
    expected_on: previous,
    received_on: today,
    posted_on: today,
  });

  const original = tzs.rows.find(
    (r: { key: string }) => r.key === rows[1].externalKey,
  );
  const undo = await post(
    maker,
    'foundation/gl/journals/' + original.journal_id + '/reverse',
    {
      input: {
        reference: 'CUTOFF-CORRECTION',
        date: b.tomorrow,
        description: 'Reverse the payroll in the following period',
        evidence: document,
      },
    },
  );
  const approval = 'foundation/operating-postings/' + undo.id + '/approve';
  await post(deputy, approval, { subjectHash: undo.hash });
  await post(checker, approval, { subjectHash: undo.hash });
  const reversalDay = (await report(b.tomorrow, b.tomorrow, 'TZS')).rows.find(
    (r: { key: string }) => r.key === original.key,
  );
  expect(reversalDay).toMatchObject({
    expected: null,
    received: null,
    posted_on: today,
    reversed_on: b.tomorrow,
  });
  expect(Number(reversalDay.posted)).toBe(-300);
  expect(Number((await report(today, today, 'TZS')).posted)).toBe(
    Number(tzs.posted),
  );
  expect(
    Number(
      (await report(today, b.tomorrow, 'TZS')).rows.find(
        (r: { key: string }) => r.key === original.key,
      ).posted,
    ),
  ).toBe(0);

  const late = {
    ...rows[0],
    day: previous,
    externalKey: 'LATE-PAYROLL-DELIVERY',
  };
  await submit(maker, 'expectations', {
    system: 'HRMS',
    evidence: document,
    rows: [{ ...late, amount: '100' }],
  });
  expect(
    (
      await submit(maker, 'events', {
        system: 'HRMS',
        evidence: document,
        rows: [late],
      })
    ).state,
  ).toBe('COMPLETED');
  const lateEntry = async (day: string) =>
    (await report(day, day, 'TZS')).rows.find(
      (r: { key: string }) => r.key === late.externalKey,
    );
  expect(await lateEntry(previous)).toMatchObject({
    expected_on: previous,
    received_on: null,
    status: 'MISSING',
  });
  expect(await lateEntry(today)).toMatchObject({
    expected: null,
    received_on: today,
    expected_on: previous,
    status: 'AWAITING_POSTING',
  });

  const makeCase = (reference: string, branch?: string, department?: string) =>
    post(maker, 'planning/cases', {
      input: {
        kind: 'EXCEPTION',
        reference,
        title: reference,
        owner: maker,
        due: today,
        details: 'Verify the control owner assignment',
        source: 'FIN-13',
        branch,
        department,
      },
    });
  const local = await makeCase(
    'HQ control exception',
    branches[0].id,
    itDepartment.id,
  );
  const coast = await makeCase('Coast control exception');
  const assign = 'planning/cases/' + coast.id + '/assign-scope';
  const assignment = {
    scope,
    input: {
      branch: branches[1].id,
      reason: 'The Coast office owns this open exception',
    },
  };
  expect(
    (await s.branchRead(branches[1].id, dash)).attention.alerts.map(
      (r: { id: string }) => r.id,
    ),
  ).not.toContain(coast.id);
  await s.branchPost(branches[1].id, assign, assignment, 403);
  await post(checker, assign, assignment);
  await post(checker, assign, assignment);
  expect((await makeCase('Coast control exception')).id).toBe(coast.id);
  const assigned = await s.branchRead(
    branches[1].id,
    'planning/cases/' + coast.id + '?' + query,
  );
  expect(assigned.cases[0].branch_id).toBe(branches[1].id);
  expect(
    assigned.events.filter(
      (e: { action: string }) => e.action === 'ASSIGN_SCOPE',
    ),
  ).toHaveLength(1);
  const global = await makeCase('Company control exception');
  for (const result of [
    await s.branchRead(branches[0].id, dash),
    await s.departmentRead(itDepartment.id, dash),
    await call(checker, dash + '&branch=' + branches[0].id),
  ]) {
    const ids = result.attention.alerts.map((r: { id: string }) => r.id);
    expect(ids).toContain(local.id);
    expect(ids).not.toContain(coast.id);
    expect(ids).not.toContain(global.id);
  }
  const detail = 'planning/cases/' + local.id;
  await s.branchRead(branches[1].id, detail + '?' + query, 404);
  expect(
    (await s.branchRead(branches[0].id, detail + '?' + query)).cases.map(
      (c: { id: string }) => c.id,
    ),
  ).toEqual([local.id]);
  const ownProof = await companyEvidence(db, company, 'b'.repeat(64), maker);
  const resolution = {
    scope,
    input: { reason: 'Resolved with supporting evidence', evidence: ownProof },
  };
  await s.branchPost(
    branches[1].id,
    detail + '/resolve',
    resolution,
    404,
    maker,
  );
  expect(
    (
      await s.branchPost(
        branches[0].id,
        detail + '/resolve',
        resolution,
        undefined,
        maker,
      )
    ).state,
  ).toBe('IN_REVIEW');
  expect(
    (await s.branchPost(branches[0].id, detail + '/verify', resolution)).state,
  ).toBe('CLOSED');

  // A batch older than a full page of successes must still be discoverable and replayable.
  await db.query(
    `INSERT INTO finance_exchange_batches(book_id,digest,input,maker,state,updated_at)
    SELECT $1,'monitor-page-'||n,'{}'::jsonb,$2,'COMPLETED',now()+n*interval '1 second' FROM generate_series(1,105)n`,
    [scope.bookId, maker],
  );
  const monitor = (filters: string) =>
    call(checker, 'integrations?' + query + filters);
  expect((await monitor('')).more.batches).toBe(true);
  expect(
    (await monitor('&batchesPage=2')).batches.map((r: { id: string }) => r.id),
  ).toContain(failedBatch);
  const found = await monitor('&unresolved=true&search=' + failedBatch);
  expect(found.batches.map((r: { id: string }) => r.id)).toEqual([failedBatch]);
  expect(
    (
      await submit(checker, 'batches/' + failedBatch + '/replay', {
        reason: 'Reviewed old unresolved batch',
      })
    ).attempts,
  ).toBeGreaterThan(found.batches[0].attempts);
  await call(
    checker,
    'integrations?' + query + '&eventsPage=0',
    undefined,
    400,
  );
  return { failedBatch, caseId: coast.id, caseBranch: branches[1].id };
}

export async function exerciseNativeBookCutoff(
  s: FinanceCompanySession,
  b: Book,
  invoiceId: string,
  issuedOn: string,
  memoOn: string,
) {
  const { db, checker, company, call } = s;
  const secondary = await call(checker, 'setup/books', {
    scope: b.scope,
    bookCode: 'SECONDARY-CONTROL',
  });
  const key = 'INVOICE/' + invoiceId;
  await db.query(
    `INSERT INTO finance_gl_premium_memos(company_id,book_id,invoice_id,event_type,event_id,accounting_date,payload,subject_hash,actor_subject_id)
    VALUES($1,$2,$3,'ISSUED',$4,$5,'{}',$6,$7)`,
    [
      company,
      b.scope.bookId,
      invoiceId,
      'cutoff-' + invoiceId,
      memoOn,
      'b'.repeat(64),
      checker,
    ],
  );
  const native = (from: string, to: string) =>
    call(
      checker,
      'integrations/reconciliation?' +
        b.query +
        '&system=NATIVE&currency=TZS&from=' +
        from +
        '&to=' +
        to,
    );
  const find = (report: any) =>
    report.rows.find((r: { key: string }) => r.key === key);
  expect(find(await native(issuedOn, issuedOn)).status).not.toBe('MEMORANDUM');
  expect(find(await native(memoOn, memoOn))).toMatchObject({
    status: 'MEMORANDUM',
    expected: null,
    received_on: memoOn,
  });
  await db.transaction(async (m) => {
    const primary = await activePostingBook(m, company, 'SHARE');
    expect(primary?.book_role).toBe('PRIMARY');
    const other = await reconcileExchange(
      m,
      { ...primary!, book_id: secondary.id, book_role: 'SECONDARY' },
      issuedOn,
      memoOn,
      'NATIVE',
      'TZS',
    );
    expect(find(other)).toBeUndefined();
  });
}
