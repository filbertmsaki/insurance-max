import { randomBytes, randomUUID } from 'node:crypto';
import type { FinanceCompanySession } from './finance-new-company-session';
import type { approveTestBook } from './finance-approved-book';
import { ProviderWebhookService } from '../../src/modules/tenant/finance/integrations/payment-providers/provider-webhook.service';
import {
  signed,
  signature,
} from '../../src/modules/tenant/finance/integrations/payment-providers/signed-collection-gateway';

type Book = Pick<
  Awaited<ReturnType<typeof approveTestBook>>,
  'post' | 'query' | 'branches'
>;
async function draftInvoice(s: FinanceCompanySession, amount: number) {
  return s.call(s.maker, 'invoices', {
    insurer_company_id: s.company,
    customer_id: s.customer,
    invoice_type: 'FEE',
    currency: 'TZS',
    items: [
      {
        item_type: 'FEE',
        item_name: 'Historical statement fixture',
        quantity: 1,
        unit_amount: amount,
        total_amount: amount,
      },
    ],
  });
}

export async function exerciseDashboardCutoff(
  s: FinanceCompanySession,
  { post, query, branches }: Book,
) {
  const { maker, checker, call, today, db } = s,
    prefix = 'financial-reporting';
  const w = await call(checker, prefix + '?' + query);
  const map = await post(maker, prefix + '/mappings', {
    input: {
      basis: 'Management reporting control',
      effective: today,
      accounts: w.accounts.map((a: Record<string, unknown>) => ({
        ...a,
        flow: 'OPERATING',
      })),
    },
  });
  await post(checker, prefix + '/versions/' + map.id + '/review', {
    input: {
      decision: 'APPROVED',
      hash: map.subject_hash,
      reason: 'Reviewed reporting control',
    },
  });
  const pack = await post(maker, prefix + '/statements', {
    input: {
      from: today,
      to: today,
      notes: [],
      comparisonReason: 'First reporting period',
    },
  });
  const approved = await call(
    checker,
    prefix + '/versions/' + pack.id + '/report?' + query + '&section=all',
  );
  const current = await call(
    checker,
    prefix + '/dashboard?' + query + '&from=' + today + '&to=' + today,
  );
  expect(
    current.profit.map((r: { key: string; amount: string }) => [
      r.key,
      r.amount,
    ]),
  ).toEqual(
    approved.tables.profit.map((r: { key: string; amount: string }) => [
      r.key,
      r.amount,
    ]),
  );
  expect(
    current.profit.find((r: { key: string }) => r.key === 'PROFIT').amount,
  ).toBe('-100');

  // Seed the two dated operational states directly so this cutoff regression stays independent of the system clock.
  const first = today.slice(0, 7) + '-01';
  const last = new Date(Date.parse(first + 'T00:00:00Z') - 86400000)
    .toISOString()
    .slice(0, 10);
  const start = last.slice(0, 7) + '-01',
    issued = last.slice(0, 7) + '-11T09:00:00Z',
    due = issued.slice(0, 10);
  const invoice = await draftInvoice(s, 15000000);
  await db.query(
    "UPDATE invoices SET status='ISSUED',payment_term_code='DUE_NOW',issued_at=$3,due_date=$4,balance_amount=total_amount,branch_id=$2::uuid,finance_dimensions=jsonb_build_object('BRANCH',$2::text) WHERE id=$1",
    [invoice.id, branches[0].id, issued, due],
  );
  const url = (to: string, branch?: string) =>
    prefix +
    '/dashboard?' +
    query +
    '&from=' +
    start +
    '&to=' +
    to +
    (branch ? '&branch=' + branch : '');
  const balance = async (to: string, branch?: string) =>
    (await call(checker, url(to, branch))).ar.find(
      (r: { id: string }) => r.id === invoice.id,
    );
  expect(Number((await balance(last)).amount)).toBe(15000000);
  await db.transaction(async (m) => {
    await m.query("SELECT set_config('finance.ar_effective_date',$1,true)", [
      first,
    ]);
    await m.query(
      "UPDATE invoices SET status='PAID',paid_amount=total_amount,balance_amount=0 WHERE id=$1",
      [invoice.id],
    );
  });
  expect(await balance(last, branches[0].id)).toMatchObject({ overdue: true });
  expect(Number((await balance(last)).amount)).toBe(15000000);
  expect(await balance(first)).toBeUndefined();
  expect(await balance(last, branches[1].id)).toBeUndefined();
  for (const [branch, expected] of [
    [branches[0].id, true],
    [branches[1].id, false],
  ] as const) {
    const scoped = await s.branchRead(
      branch,
      url(last) + '&detail=receivables&currency=TZS',
    );
    expect(scoped.ar.some((r: { id: string }) => r.id === invoice.id)).toBe(
      expected,
    );
    expect(scoped.lines).toEqual([]);
  }
  const agingAt = (branch: string, currency: string) =>
    call(
      checker,
      'customer-accounts/reports?' +
        query +
        '&' +
        new URLSearchParams({
          from: start,
          to: last,
          branch,
          currency,
        }).toString(),
    );
  const customerAging = await agingAt(branches[0].id, 'TZS');
  expect(
    customerAging.lines.some(
      (line: { invoice_id: string }) => line.invoice_id === invoice.id,
    ),
  ).toBe(true);
  for (const report of [
    await agingAt(branches[1].id, 'TZS'),
    await agingAt(branches[0].id, 'USD'),
  ]) {
    expect(
      report.lines.some(
        (line: { invoice_id: string }) => line.invoice_id === invoice.id,
      ),
    ).toBe(false);
    expect(
      report.balanceExceptions.some(
        (line: { id: string }) => line.id === invoice.id,
      ),
    ).toBe(false);
  }
  const native = await call(
    checker,
    'integrations/reconciliation?' +
      query +
      '&from=' +
      start +
      '&to=' +
      last +
      '&system=NATIVE&currency=TZS',
  );
  expect(
    native.rows.find((r: { key: string }) => r.key === 'INVOICE/' + invoice.id),
  ).toMatchObject({ code: 'INVOICE_ISSUED' });
  const premium = await draftInvoice(s, 1000);
  await db.query(
    "UPDATE invoices SET invoice_type='PREMIUM',status='ISSUED',payment_term_code='DUE_NOW',issued_at=$2,due_date=$3,balance_amount=total_amount WHERE id=$1",
    [premium.id, last + 'T09:00:00Z', last],
  );
  return {
    reference: invoice.invoice_no,
    branch: branches[0].id,
    from: start,
    to: last,
    after: first,
    premiumId: premium.id,
  };
}

export async function exerciseSignedCollections(
  s: FinanceCompanySession,
  { post, query, branches }: Book,
) {
  const { maker, checker, db, call } = s,
    key = randomBytes(48).toString('hex'),
    names = ['TEST_CRN', 'TEST_COLLECT'];
  const url = 'https://insurance-max.test.invalid/crns',
    originals = new Map<string, string | undefined>();
  const oldFetch = globalThis.fetch;
  try {
    for (const [index, alias] of names.entries()) {
      const purpose = index ? 'PAYMENT' : 'CRN';
      for (const [field, value] of Object.entries({
        COMPANY: s.company,
        SECRET: key,
        URL: url,
      })) {
        const name = 'FINANCE_CONNECTOR_' + alias + '_' + field;
        originals.set(name, process.env[name]);
        process.env[name] = value;
      }
      const record = await post(maker, 'integrations/channels', {
        input: { alias, purpose },
      });
      await post(
        maker,
        'integrations/channels/' + record.id + '/decision',
        {
          input: { action: 'APPROVE', reason: 'Verify independent authority' },
        },
        403,
      );
      await post(checker, 'integrations/channels/' + record.id + '/decision', {
        input: { action: 'APPROVE', reason: 'Local signed interface test' },
      });
    }
    const channels = (await call(checker, 'integrations?' + query)).channels;
    expect(
      channels.filter((c: { configured: boolean }) => c.configured),
    ).toHaveLength(2);
    const invoice = await draftInvoice(s, 12000);
    await db.query(
      "UPDATE invoices SET status='ISSUED',payment_term_code='DUE_NOW',issued_at=now(),due_date=(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date,balance_amount=total_amount,branch_id=$2::uuid,finance_dimensions=jsonb_build_object('BRANCH',$2::text) WHERE id=$1",
      [invoice.id, branches[0].id],
    );
    const route = 'invoices/' + invoice.id + '/payment-references';
    const request = { method: 'CONTROL_NUMBER', provider: 'INTEGRATED' };
    const keys: string[] = [];
    globalThis.fetch = async (input, init) => {
      if (String(input) !== url) return oldFetch(input, init);
      const body = String(init?.body),
        req = JSON.parse(body),
        headers = new Headers(init?.headers);
      expect(signed(key, body, headers.get('x-request-signature') ?? '')).toBe(
        true,
      );
      expect(headers.get('idempotency-key')).toBe(req.id);
      keys.push(req.id);
      const ack = JSON.stringify({
        id: req.id,
        companyId: s.company,
        digest: req.digest,
        controlNumber: '992400001',
      });
      return new Response(ack, {
        status: 200,
        headers: {
          'x-response-signature':
            keys.length === 1 ? 'incorrect' : signature(key, ack),
        },
      });
    };
    await call(maker, route, request, 503);
    const ref = await call(maker, route, request);
    expect((await call(maker, route, request)).id).toBe(ref.id);
    expect(keys).toEqual([ref.id, ref.id]);
    expect(ref.control_number).toBe('992400001');
    const webhook = s.app.get(ProviderWebhookService);
    const instant = new Date().toISOString(),
      event = {
        companyId: s.company,
        providerCode: names[1],
        eventId: randomUUID(),
        transactionId: randomUUID(),
        eventType: 'COLLECTION_CONFIRMED',
        reference: ref.control_number,
        amount: '12000.00',
        currencyCode: 'TZS',
        status: 'SUCCESSFUL',
        receivedAt: instant,
        settledAt: instant,
      };
    const send = (v: typeof event, good = true) => {
      const bytes = Buffer.from(JSON.stringify(v));
      return webhook.process(
        names[1],
        { 'x-request-signature': good ? signature(key, bytes) : 'invalid' },
        bytes,
      );
    };
    await expect(send(event, false)).rejects.toThrow('signature');
    await expect(send({ ...event, companyId: randomUUID() })).rejects.toThrow();
    expect(
      await send({
        ...event,
        eventId: randomUUID(),
        transactionId: randomUUID(),
        currencyCode: 'USD',
      }),
    ).toMatchObject({ resolved: false });
    const health = await call(checker, 'integrations?' + query);
    const unmatched = health.collections.find(
      (record: { status: string }) => record.status === 'UNRESOLVED',
    );
    expect(unmatched).toBeDefined();
    expect(
      await post(
        checker,
        'integrations/collections/' + unmatched.id + '/replay',
        {
          input: {
            reason: 'Rechecked the unmatched foreign currency collection',
          },
        },
      ),
    ).toMatchObject({ resolved: false });
    const [one, two] = await Promise.all([send(event), send(event)]);
    expect(one.paymentTransactionId).toEqual(two.paymentTransactionId);
    expect([one.duplicate, two.duplicate].sort()).toEqual([false, true]);
    const [tx] = await db.query(
      'SELECT id,company_id,invoice_id,payment_method FROM payment_transactions WHERE provider_transaction_id=$1',
      [event.transactionId],
    );
    expect(tx).toMatchObject({
      invoice_id: invoice.id,
      company_id: s.company,
      payment_method: 'CONTROL_NUMBER',
    });
    await expect(send({ ...event, amount: '13000.00' })).rejects.toThrow();
  } finally {
    globalThis.fetch = oldFetch;
    for (const [name, value] of originals) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
