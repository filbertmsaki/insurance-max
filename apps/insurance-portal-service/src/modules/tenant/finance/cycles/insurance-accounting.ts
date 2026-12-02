import { isPremiumBilling } from '../taxation/tax-calculation/premium-invoice-tax';
import { CYCLE_ROLES } from '@insurance-max/contracts';
import {
  usesInsuranceMeasurement,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import {
  Money,
  choice,
  date,
  dec,
  list,
  mapping,
  money,
  no,
  one,
  pair,
  parent,
  result,
  roleMap,
  round,
  settlement,
  stale,
  uid,
  used,
  word,
  type Work,
} from './cycle-types';

export function incomingPaymentMethods(b: ActivePostingBook) {
  if (b.book_role !== 'PRIMARY') return [];
  return b.controls.paymentMethods.filter(
    (route) =>
      route.method &&
      (route.direction === 'INCOMING' || route.direction === 'BOTH'),
  );
}

async function premiumAccount(w: Work, inward: boolean) {
  return one(
    w,
    `SELECT id,company_id,participant_company_id,net_premium_due::text amount,currency,period_to::text AS day FROM reinsurance_premium_accounts
    WHERE id=$1 AND ${inward ? 'participant_company_id' : 'company_id'}=$2 AND status='CONFIRMED' AND deleted_at IS NULL AND period_to<=$3 AND currency=$4 FOR SHARE`,
    [
      uid(w.f.source, 'confirmed premium account'),
      w.b.company_id,
      w.v.day,
      w.v.currency,
    ],
    'confirmed reinsurance premium account',
  );
}
export async function insurancePlan(w: Work) {
  const { b, f, v, m } = w,
    k = v.kind;
  if (k === 'ACCOUNT_POLICY')
    return result({ roles: await roleMap(w, f.roles, CYCLE_ROLES) });
  if (k === 'MEASUREMENT_PLAN') {
    const end = date(f.end);
    if (end < v.day) no('The measurement period ends before it starts.');
    const components = list(f.components, 'group and component pairs').map(
      (x) => ({
        group: word(x.group, 'contract group'),
        component: word(x.component, 'measurement component'),
      }),
    );
    if (
      new Set(components.map((x) => JSON.stringify(x))).size !==
      components.length
    )
      no('A contract group and component occur twice.');
    for (const x of components)
      if (
        !b.context.allowedComponents.some(
          (c) =>
            c.owner === 'IFRS17_ENGINE' &&
            c.effect === 'INSURANCE_MEASUREMENT' &&
            c.component === x.component,
        )
      )
        stale('Approve the book mapping for ' + x.component + '.');
    return result({
      end,
      run: word(f.run, 'actuarial run'),
      components,
      sourceKey: word(f.run, 'actuarial run'),
    });
  }
  if (k === 'MEASUREMENT_INPUT') {
    const plan = await parent(w, f.plan, ['MEASUREMENT_PLAN']);
    const group = word(f.group, 'contract group'),
      component = word(f.component, 'measurement component');
    if (
      v.day > plan.data.end ||
      !plan.data.components.some(
        (x: { group: string; component: string }) =>
          x.group === group && x.component === component,
      )
    )
      no('The signed input must belong to the approved measurement plan.');
    const basis = choice(
      f.basis,
      [
        'CLAIM',
        'CEDED_RECOVERY',
        'CEDED_PREMIUM',
        'ASSUMED_PREMIUM',
        'ACQUISITION',
        'ACTUARIAL',
      ] as const,
      'source basis',
    );
    let source: string,
      observed: string | null = null,
      party: string | null = null;
    if (basis === 'ACTUARIAL') {
      source = v.evidence.id;
    } else if (basis === 'ACQUISITION') {
      const d = await parent(w, f.source, ['ACQUISITION']);
      source = d.id;
      observed = d.amount;
    } else if (basis.endsWith('PREMIUM')) {
      const r = await premiumAccount(w, basis === 'ASSUMED_PREMIUM');
      source = r.id;
      observed = r.amount;
      party =
        basis === 'ASSUMED_PREMIUM' ? r.company_id : r.participant_company_id;
    } else {
      const r = await insuranceObligation(
        w,
        basis === 'CLAIM' ? 'CLAIM_LIABILITY' : 'CEDED_RECOVERABLE',
      );
      source = r.id;
      observed = r.amount;
      party = r.party;
    }
    return result(
      {
        group,
        component,
        run: plan.data.run,
        plan: plan.id,
        basis,
        source,
        observed,
        party,
        evidence: v.evidence,
        sourceKey: [plan.id, group, component, basis, source].join('/'),
      },
      observed ?? '0',
    );
  }
  if (k === 'PARTNER_AGREEMENT') {
    const channel = choice(
      f.channel,
      ['BROKER', 'AGENT', 'BANCASSURANCE'] as const,
      'channel',
    );
    const partner = await one(
      w,
      `SELECT c.id FROM companies c WHERE c.id=$1 AND c.id<>$2 AND c.status='active' AND c.deleted_at IS NULL AND c.company_type::text=$3 AND EXISTS (SELECT 1 FROM insurance_company_partners p WHERE p.insurer_company_id=$2 AND p.intermediary_company_id=c.id AND p.status='ACTIVE' AND p.deleted_at IS NULL AND (p.start_date IS NULL OR p.start_date<=$4) AND (p.end_date IS NULL OR p.end_date>=$4))`,
      [
        uid(f.party, 'intermediary'),
        b.company_id,
        channel === 'AGENT' ? 'AGENCY' : channel,
        v.day,
      ],
      'intermediary',
    );
    const ends = date(f.ends),
      rate = dec(f.rate, 8, { zero: true });
    if (ends < v.day || rate.gt(100))
      no('Review the agreement dates and percentage.');
    return result({
      channel,
      party: partner.id,
      ends,
      rate: rate.toFixed(),
      trigger: choice(
        f.trigger,
        ['ISSUE', 'COLLECTION'] as const,
        'earning event',
      ),
      basis: choice(
        f.basis ?? 'NET_PREMIUM',
        ['NET_PREMIUM'] as const,
        'commission basis',
      ),
    });
  }
  if (k === 'SUSPENSE_UNAPPLY') {
    const application = await parent(w, f.origin, ['SUSPENSE_APPLY']);
    const allocation = await one(
      w,
      `SELECT r.id receipt,a.id allocation FROM finance_cycle_suspense_applications x JOIN receipts r ON r.id=x.receipt_id
      JOIN receipt_allocations a ON a.receipt_id=r.id AND a.invoice_id=x.invoice_id AND a.status='ACTIVE' WHERE x.id=$1 AND r.company_id=$2 AND r.status<>'REVERSED' FOR UPDATE OF r,a`,
      [application.id, b.company_id],
      'active deposit allocation',
    );
    return result(
      {
        sourceKey: application.id,
        origin: application.id,
        deposit: application.data.origin,
        invoice: application.data.invoice,
        receipt: allocation.receipt,
        allocation: allocation.allocation,
        reason: word(f.reason, 'correction reason'),
      },
      application.amount,
      pair(
        w,
        application.data.credit,
        application.data.suspense,
        new Money(application.amount),
        application.input.dimensions,
      ),
    );
  }
  const roles = await mapping(w);
  if (k === 'SUSPENSE_RECEIPT') {
    const bank = await settlement(w);
    const r = await one(
      w,
      `SELECT l.id,l.amount::text,l.reference FROM finance_cb_statement_lines l JOIN finance_cb_statements s ON s.id=l.statement_id WHERE l.id=$1 AND s.account_id=$2
      AND s.withdrawn_id IS NULL AND s.signoff_id IS NULL AND l.day=$3 AND l.amount>0 AND NOT EXISTS(SELECT 1 FROM finance_cb_matches z WHERE z.line_id=l.id) AND NOT EXISTS(SELECT 1 FROM finance_cb_ap_proofs p WHERE p.line_id=l.id AND p.released_id IS NULL) AND NOT EXISTS(SELECT 1 FROM finance_cb_documents d WHERE d.book_id=$4 AND d.kind IN ('FEE','INTEREST','EFT_SETTLE','EFT_LINK') AND lower(d.input->'fields'->>'line')=l.id::text AND d.state IN ('PENDING','APPROVED','POSTED') AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=d.journal_id AND rev.mode='LIVE')) FOR SHARE OF s,l`,
      [uid(f.source, 'statement line'), bank.id, v.day, b.book_id],
      'unmatched incoming bank statement line',
    );
    const amount = money(w, r.amount);
    return result(
      {
        sourceKey: r.id,
        bank: bank.id,
        bankReference: r.reference,
        suspense: roles.suspense,
      },
      amount,
      pair(w, bank.role, roles.suspense, amount),
    );
  }
  if (k === 'SUSPENSE_APPLY') {
    const src = await parent(w, f.origin, ['SUSPENSE_RECEIPT']),
      amount = money(w, f.amount);
    const bank = await settlement({ ...w, f: { ...f, bank: src.data.bank } });
    const routes = incomingPaymentMethods(b).filter(
      (route) =>
        route.accountCode === bank.account_code &&
        (!f.paymentMethod || route.method === f.paymentMethod),
    );
    if (routes.length !== 1)
      stale(
        'Choose an approved incoming FIN-01 payment method mapped to this deposit account in the primary book.',
      );
    const paymentMethod = routes[0].method;
    const bankReference = src.data.bankReference;
    if (routes[0].referenceRequired && !bankReference)
      stale('The approved payment method requires a bank statement reference.');
    const [reversed] = await m.query(
      "SELECT coalesce(sum(amount),0) total FROM finance_cycle_documents WHERE book_id=$1 AND kind='SUSPENSE_UNAPPLY' AND state='POSTED' AND data->>'deposit'=$2 AND day<=$3",
      [b.book_id, src.id, v.day],
    );
    if (
      amount
        .plus(await used(w, src.id, [k]))
        .minus(reversed.total)
        .gt(src.amount)
    )
      stale('Allocation exceeds the remaining unidentified deposit.');
    const i = await one(
      w,
      `SELECT id,invoice_no,customer_id,invoice_type,source_type,balance_amount::text,branch_id FROM invoices WHERE company_id=$1 AND id=$2 AND currency=$3 AND status IN ('ISSUED','PARTIALLY_PAID') AND issued_at::date<=$4 FOR UPDATE`,
      [b.company_id, uid(f.source, 'invoice'), v.currency, v.day],
      'outstanding invoice',
    );
    const [p] = await m.query(
      "SELECT coalesce(sum(amount),0)::text total FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind='SUSPENSE_APPLY' AND data->>'invoice'=$3 AND state IN ('PENDING','APPROVED','AWAITING_GL')",
      [b.book_id, w.id, i.id],
    );
    if (
      amount.plus(p.total).gt(i.balance_amount) ||
      (i.branch_id && i.branch_id !== v.dimensions.BRANCH)
    )
      stale('The invoice branch or available balance differs.');
    const credit =
      isPremiumBilling(i) && usesInsuranceMeasurement(b)
        ? roles.premiumLiability
        : roles.receivable;
    return result(
      {
        origin: src.id,
        invoice: i.id,
        customer: i.customer_id,
        bank: src.data.bank,
        bankAccountCode: bank.account_code,
        bankReference,
        paymentMethod,
        credit,
        suspense: src.data.suspense,
      },
      amount,
      pair(w, src.data.suspense, credit, amount),
    );
  }
  if (
    k === 'CLAIM_LIABILITY' ||
    k === 'CLAIM_RECOVERABLE' ||
    k === 'CEDED_RECOVERABLE'
  ) {
    if (usesInsuranceMeasurement(b) && k !== 'CLAIM_RECOVERABLE')
      stale(
        'Use an approved actuarial input and signed movement for this IFRS insurance book.',
      );
    const r = await insuranceObligation(w, k),
      amount = money(w, r.amount);
    return result(
      {
        sourceKey: r.id,
        party: r.party,
        source: r.id,
        group: f.group ?? null,
        control:
          k === 'CLAIM_LIABILITY' ? roles.claimsPayable : roles.recoveryAsset,
      },
      amount,
      k === 'CLAIM_LIABILITY'
        ? pair(w, roles.claimsExpense, roles.claimsPayable, amount)
        : pair(w, roles.recoveryAsset, roles.recoveryIncome, amount),
    );
  }
  if (k === 'REINSURANCE_PREMIUM') {
    if (usesInsuranceMeasurement(b))
      stale(
        'Use a signed ceded or assumed premium measurement for this IFRS book.',
      );
    const side = choice(f.side, ['CEDED', 'ASSUMED'] as const, 'premium side'),
      r = await premiumAccount(w, side === 'ASSUMED'),
      amount = money(w, r.amount);
    return result(
      {
        sourceKey: r.id,
        party: side === 'CEDED' ? r.participant_company_id : r.company_id,
        side,
        control:
          side === 'CEDED' ? roles.cededPayable : roles.assumedReceivable,
      },
      amount,
      side === 'CEDED'
        ? pair(w, roles.cededExpense, roles.cededPayable, amount)
        : pair(w, roles.assumedReceivable, roles.assumedLiability, amount),
    );
  }
  if (k === 'PARTNER_ITEM' || k === 'COMMISSION_EARNED') {
    const agreement = await parent(w, f.agreement, ['PARTNER_AGREEMENT']);
    if (v.day > agreement.data.ends)
      no('The intermediary agreement has expired.');
    const entry =
      k === 'COMMISSION_EARNED'
        ? 'COMMISSION'
        : choice(
            f.entry,
            ['PREMIUM', 'REFUND', 'COMMISSION', 'REMITTANCE'] as const,
            'statement item',
          );
    const sourceQuote = `coalesce(i.quotation_id, CASE WHEN i.source_type='QUOTATION' THEN i.source_record_id END)`;
    const quotation = `LEFT JOIN quotations q ON q.id=${sourceQuote}`;
    const partnerInvoice = `i.company_id=$1 AND (i.invoice_type='PREMIUM' OR i.source_type IN ('QUOTATION','ENDORSEMENT')) AND
      ((${sourceQuote} IS NULL AND i.intermediary_company_id=$3) OR
       (q.intermediary_company_id=$3 AND coalesce(q.insurer_company_id,q.company_id)=i.company_id
        AND (i.intermediary_company_id IS NULL OR i.intermediary_company_id=$3)))`;
    const sql: Record<string, string> = {
      PREMIUM: `SELECT i.id,i.total_amount::text amount,i.gross_amount::text premium FROM invoices i ${quotation}
        WHERE ${partnerInvoice} AND i.id=$2 AND i.currency=$4 AND i.status IN ('ISSUED','PARTIALLY_PAID','PAID')
          AND (i.issued_at AT TIME ZONE $6)::date<=$5`,
      REFUND: `SELECT r.id,r.amount::text FROM finance_refunds r JOIN invoices i ON i.id=r.invoice_id AND i.company_id=r.company_id
        ${quotation} WHERE ${partnerInvoice} AND r.id=$2 AND r.currency_code=$4 AND r.status='PAID' AND (r.paid_at AT TIME ZONE $6)::date<=$5`,
      COMMISSION: `SELECT t.id,t.commission_amount::text amount FROM commission_transactions t JOIN invoices i ON i.id=t.invoice_id AND i.company_id=t.company_id
        WHERE t.company_id=$1 AND t.id=$2 AND t.intermediary_company_id=$3 AND i.currency=$4 AND t.status<>'REVERSED' AND (t.accrued_at AT TIME ZONE $6)::date<=$5`,
      REMITTANCE: `SELECT r.id,sum(a.amount)::text amount FROM receipts r JOIN receipt_allocations a ON a.receipt_id=r.id AND a.company_id=r.company_id
        JOIN invoices i ON i.id=a.invoice_id AND i.company_id=r.company_id ${quotation} WHERE ${partnerInvoice} AND r.id=$2 AND r.currency=$4
          AND r.status<>'REVERSED' AND a.status='ACTIVE' AND (a.allocated_at AT TIME ZONE $6)::date<=$5 AND (r.posted_at AT TIME ZONE $6)::date<=$5 GROUP BY r.id`,
    };
    const source = uid(f.source, 'source transaction');
    const r = await one(
      w,
      sql[k === 'COMMISSION_EARNED' ? 'PREMIUM' : entry],
      [
        b.company_id,
        source,
        agreement.data.party,
        v.currency,
        v.day,
        b.timezone,
      ],
      'intermediary source',
    );
    if (k === 'COMMISSION_EARNED') {
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        b.company_id + '/earned-commission/' + source,
      ]);
      if (agreement.data.trigger !== 'ISSUE')
        no(
          'Paid-quotation agreements accrue through the existing collection workflow.',
        );
      const [prior] = await m.query(
        "SELECT id FROM commission_transactions WHERE company_id=$1 AND invoice_id=$2 AND status<>'REVERSED'",
        [b.company_id, source],
      );
      if (prior) stale('A commission was already accrued for this invoice.');
    }
    if (entry === 'REMITTANCE') {
      const [prior] = await m.query(
        "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind='PARTNER_ITEM' AND state NOT IN ('WITHDRAWN','REJECTED') AND data->>'source'=$3 AND data->>'entry'='REMITTANCE' AND data->>'party'=$4",
        [b.book_id, w.id, source, agreement.data.party],
      );
      if (prior)
        stale('The remittance already appears on this intermediary statement.');
    }
    const amount =
      k === 'COMMISSION_EARNED'
        ? round(w, money(w, r.premium).mul(agreement.data.rate).div(100))
        : money(w, r.amount);
    if (!amount.gt(0)) no('This source has no amount to record.');
    return result(
      {
        source,
        sourceKey:
          entry +
          '/' +
          source +
          (entry === 'REMITTANCE' ? '/' + agreement.data.party : ''),
        agreement: agreement.id,
        party: agreement.data.party,
        entry,
        side: entry === 'PREMIUM' ? 'DUE_FROM' : 'DUE_TO',
        control:
          entry === 'PREMIUM'
            ? roles.partnerReceivable
            : entry === 'COMMISSION'
              ? roles.commissionPayable
              : roles.partnerPayable,
      },
      amount,
      k === 'COMMISSION_EARNED'
        ? pair(w, roles.commissionExpense, roles.commissionPayable, amount)
        : [],
    );
  }
  if (k === 'REINSURANCE_NET' || k === 'PARTNER_SETTLE')
    return netSettlement(w);
  if (k === 'ACQUISITION') {
    const group = word(f.group, 'contract group'),
      election = choice(
        f.election,
        ['EXPENSE', 'DEFER'] as const,
        'acquisition policy',
      );
    const source = uid(f.source, 'commission accrual');
    const ledger = await one(
      w,
      `SELECT c.commission_amount::text amount,j.id FROM commission_transactions c JOIN finance_operating_postings o ON o.source_id=c.id AND o.book_id=$1 AND o.source_type='COMMISSION_ACCRUAL' JOIN finance_foundation_journals j ON j.candidate_id=o.candidate_id AND j.mode='LIVE' WHERE c.id=$2 AND c.company_id=$3 AND j.transaction_currency=$4 AND j.accounting_date<=$5 AND c.status<>'REVERSED' UNION ALL SELECT d.amount::text,j.id FROM finance_cycle_documents d JOIN finance_foundation_journals j ON j.id=d.journal_id WHERE d.book_id=$1 AND d.id=$2 AND d.company_id=$3 AND d.kind='COMMISSION_EARNED' AND d.state='POSTED' AND d.currency=$4 AND d.day<=$5`,
      [b.book_id, source, b.company_id, v.currency, v.day],
      'posted acquisition commission',
    );
    const amount = money(w, f.amount);
    if (amount.plus(await used(w, source, [k])).gt(ledger.amount))
      stale('Allocation exceeds the posted acquisition cost.');
    return result(
      {
        origin: source,
        group,
        election,
        asset: roles.acquisitionAsset,
        expense: roles.acquisitionExpense,
      },
      amount,
      election === 'DEFER'
        ? pair(w, roles.acquisitionAsset, roles.commissionExpense, amount)
        : [],
    );
  }
  if (k === 'ACQUISITION_RELEASE') {
    const origin = await parent(w, f.origin, ['ACQUISITION']);
    const amount = money(w, f.amount);
    if (
      origin.data.election !== 'DEFER' ||
      amount.plus(await used(w, origin.id, [k])).gt(origin.amount)
    )
      stale('The release exceeds the deferred group balance.');
    return result(
      { origin: origin.id, group: origin.data.group },
      amount,
      pair(w, origin.data.expense, origin.data.asset, amount),
    );
  }
  return investment(w, roles);
}
async function insuranceObligation(w: Work, k: string) {
  if (k === 'CLAIM_LIABILITY' && w.f.decision) {
    return one(
      w,
      `SELECT i.claim_id id,c.customer_id party,i.amount::text FROM finance_claim_recognition_intake i JOIN claims c ON c.id=i.claim_id
      WHERE i.company_id=$1 AND i.decision_id=$2 AND i.claim_id=$3 AND i.currency=$4 AND (i.approved_at AT TIME ZONE $6)::date<=$5
      AND NOT EXISTS(SELECT 1 FROM claim_decisions newer WHERE newer.claim_id=i.claim_id AND newer.status='APPROVED' AND (newer.approved_at,newer.id)>(i.approved_at,i.decision_id) AND (newer.approved_at AT TIME ZONE $6)::date<=$5)
      AND ($7 OR c.paid_amount=0) FOR SHARE OF c`,
      [
        w.b.company_id,
        uid(w.f.decision, 'decision'),
        uid(w.f.source, 'claim'),
        w.v.currency,
        w.v.day,
        w.b.timezone,
        w.v.kind === 'MEASUREMENT_INPUT',
      ],
      'approved claim decision',
    );
  }
  const queries: Record<string, string> = {
    CLAIM_LIABILITY: `SELECT c.id,c.customer_id party,x.amount::text FROM claims c JOIN LATERAL(
      SELECT amount FROM (SELECT a.approved_claim_amount amount,a.approved_at moment,a.id FROM claim_assessments a WHERE a.claim_id=c.id AND a.status='APPROVED'
      UNION ALL SELECT d.amount_admitted,d.approved_at,d.id FROM claim_decisions d WHERE d.claim_id=c.id AND d.status='APPROVED') approved
      WHERE moment::date<=$4 ORDER BY moment DESC,id DESC LIMIT 1)x ON true WHERE c.id=$1 AND c.company_id=$2 AND c.currency_code=$3
      AND ${w.v.kind === 'MEASUREMENT_INPUT' ? 'true' : 'c.paid_amount=0'} FOR SHARE OF c`,
    CLAIM_RECOVERABLE:
      "SELECT r.id,c.customer_id party,r.expected_amount::text amount FROM claim_recoveries r JOIN claims c ON c.id=r.claim_id WHERE r.id=$1 AND r.company_id=$2 AND c.currency_code=$3 AND r.received_amount=0 AND r.created_at::date<=$4 AND r.status NOT IN ('WRITTEN_OFF','CANCELLED')",
    CEDED_RECOVERABLE:
      "SELECT id,participant_company_id party,admitted_recovery::text amount FROM reinsurance_claim_recoveries WHERE id=$1 AND company_id=$2 AND currency=$3 AND admitted_at::date<=$4 AND status IN ('ADMITTED','PARTIALLY_RECEIVED','RECEIVED')",
  };
  return one(
    w,
    queries[k],
    [
      uid(w.f.source, 'insurance source'),
      w.b.company_id,
      w.v.currency,
      w.v.day,
    ],
    'approved insurance obligation',
  );
}
async function netSettlement(w: Work) {
  const { f, v, b, m } = w;
  const party = uid(f.party, 'counterparty'),
    bank = await settlement(w);
  const ids = list(f.items, 'open item IDs').map((x) => uid(x, 'open item'));
  if (new Set(ids).size !== ids.length) no('Duplicate open item.');
  const kinds =
    v.kind === 'REINSURANCE_NET'
      ? ([
          'CEDED_RECOVERABLE',
          'REINSURANCE_PREMIUM',
          'MEASUREMENT_INPUT',
        ] as const)
      : (['PARTNER_ITEM', 'COMMISSION_EARNED'] as const);
  const roleMap = await mapping(w);
  const lines: import('../accounting/general-ledger/finance-gl-program').VoucherLine[] =
    [];
  let net = new Money(0);
  const settled: {
    entry: string;
    source: string;
    amount: string;
    role?: string;
  }[] = [];
  for (const id of ids.sort()) {
    const d = await parent(w, id, [...kinds]);
    if (d.data.party !== party)
      stale('Every item must belong to the settlement counterparty.');
    const [prior] = await m.query(
      "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind=$3 AND state NOT IN ('REJECTED','WITHDRAWN') AND data->'items' ? $4",
      [b.book_id, w.id, v.kind, id],
    );
    if (prior) stale('An item is already reserved by another settlement.');
    if (
      d.kind === 'PARTNER_ITEM' &&
      ['REMITTANCE', 'REFUND'].includes(d.data.entry)
    ) {
      const type = d.data.entry === 'REMITTANCE' ? 'RECEIPT' : 'REFUND';
      const [cash] = await m.query(
        "SELECT j.id FROM finance_operating_postings o JOIN finance_foundation_journals j ON j.candidate_id=o.candidate_id AND j.mode='LIVE' WHERE o.book_id=$1 AND o.source_type=$2 AND o.source_id=$3 AND j.accounting_date<=$4 AND EXISTS(SELECT 1 FROM finance_foundation_lines l WHERE l.journal_id=j.id AND l.account_code=$5 AND CASE WHEN $2='RECEIPT' THEN l.transaction_debit ELSE l.transaction_credit END>0) AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE' AND rev.accounting_date<=$4)",
        [b.book_id, type, d.data.source, v.day, bank.account_code],
      );
      if (!cash)
        stale(
          'Post the existing receipt or refund before reconciling this statement.',
        );
      settled.push({ entry: id, source: cash.id, amount: d.amount });
      continue;
    }
    if (d.kind === 'PARTNER_ITEM' && d.data.entry === 'PREMIUM') {
      const [invoice] = await m.query(
        'SELECT balance_amount::text outstanding FROM invoices WHERE id=$1 AND company_id=$2 FOR SHARE',
        [d.data.source, b.company_id],
      );
      if (!invoice || !new Money(invoice.outstanding).isZero())
        stale(
          'Allocate the intermediary remittance to its invoice in Accounts Receivable before clearing the statement.',
        );
      settled.push({ entry: id, source: d.data.source, amount: d.amount });
      continue;
    }
    if (d.kind === 'PARTNER_ITEM' && d.data.entry === 'COMMISSION') {
      const [commission] = await m.query(
        "SELECT balance_amount,paid_amount FROM commission_transactions WHERE company_id=$1 AND id=$2 AND status<>'REVERSED' FOR SHARE",
        [b.company_id, d.data.source],
      );
      if (
        !commission ||
        !new Money(commission.balance_amount).isZero() ||
        !new Money(commission.paid_amount).eq(d.amount)
      )
        stale(
          'Pay the accrued commission through Commission Payments before clearing the statement.',
        );
      settled.push({ entry: id, source: d.data.source, amount: d.amount });
      continue;
    }
    let control = d.data.control;
    const incoming =
      d.kind === 'CEDED_RECOVERABLE' ||
      ['ASSUMED', 'DUE_FROM'].includes(d.data.side) ||
      ['ASSUMED_PREMIUM', 'CEDED_RECOVERY'].includes(d.data.basis);
    if (d.kind === 'MEASUREMENT_INPUT') {
      if (
        !['ASSUMED_PREMIUM', 'CEDED_PREMIUM', 'CEDED_RECOVERY'].includes(
          d.data.basis,
        )
      )
        no('Select a signed reinsurance open item.');
      control =
        d.data.basis === 'ASSUMED_PREMIUM'
          ? roleMap.assumedReceivable
          : d.data.basis === 'CEDED_PREMIUM'
            ? roleMap.cededPayable
            : roleMap.recoveryAsset;
      const source = await one(
        w,
        `SELECT j.id,sum(CASE WHEN $6 THEN l.transaction_debit-l.transaction_credit ELSE l.transaction_credit-l.transaction_debit END)::text booked FROM finance_gl_insurance_measurements t JOIN finance_operating_postings o ON o.source_type='IFRS17_MEASUREMENT' AND o.source_id=t.id
        JOIN finance_foundation_journals j ON j.candidate_id=o.candidate_id AND j.mode='LIVE' JOIN finance_foundation_lines l ON l.journal_id=j.id AND l.role_code=$3
        WHERE t.book_id=$1 AND t.payload->'sources' @> jsonb_build_array(jsonb_build_object('id',$2::text)) AND j.accounting_date<=$4 AND t.currency=$5
        AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE')
        GROUP BY j.id HAVING sum(CASE WHEN $6 THEN l.transaction_debit-l.transaction_credit ELSE l.transaction_credit-l.transaction_debit END)>=$7::numeric`,
        [b.book_id, id, control, v.day, v.currency, incoming, d.amount],
        'posted signed measurement of the reinsurance open item',
      );
      const [other] = await m.query(
        "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND kind='REINSURANCE_NET' AND id<>$2 AND state NOT IN ('WITHDRAWN','REJECTED') AND data->'settled' @> $3::jsonb",
        [b.book_id, w.id, JSON.stringify([{ source: d.data.source }])],
      );
      if (other || settled.some((row) => row.source === d.data.source))
        stale('The reinsurance source has already been selected or settled.');
      const [priorAmounts] = await m.query(
        "SELECT coalesce(sum((item->>'amount')::numeric),0) total FROM finance_cycle_documents a CROSS JOIN LATERAL jsonb_array_elements(a.data->'settled') item WHERE a.kind='REINSURANCE_NET' AND a.book_id=$1 AND a.id<>$2 AND a.state NOT IN ('WITHDRAWN','REJECTED') AND item->>'entry'=$3 AND item->>'role'=$4",
        [b.book_id, w.id, source.id, control],
      );
      const used = settled
        .filter((item) => item.entry === source.id && item.role === control)
        .reduce(
          (n, item) => n.plus(item.amount),
          new Money(priorAmounts.total),
        );
      if (used.plus(d.amount).gt(source.booked))
        stale('The settlement exceeds the measured reinsurance balance.');
      settled.push({
        entry: source.id,
        source: d.data.source,
        amount: d.amount,
        role: control,
      });
    }
    const amount = money(w, d.amount);
    net = net.plus(incoming ? amount : amount.neg());
    lines.push({
      role: control,
      debit: incoming ? '0' : amount.toFixed(),
      credit: incoming ? amount.toFixed() : '0',
      dimensions: v.dimensions,
    });
  }
  if (!net.isZero())
    lines.push({
      role: bank.role,
      debit: net.gt(0) ? net.toFixed() : '0',
      credit: net.lt(0) ? net.abs().toFixed() : '0',
      dimensions: v.dimensions,
    });
  return result(
    {
      items: ids,
      settled,
      party,
      direction: net.isZero() ? 'CLEARED' : net.isNegative() ? 'OUT' : 'IN',
      bank: bank.id,
    },
    net.abs(),
    lines,
  );
}
async function investment(w: Work, r: Record<string, string>) {
  const { f, v, b, m } = w;
  if (v.kind === 'INVESTMENT_BUY') {
    const bank = await settlement(w),
      quantity = dec(f.quantity, 8),
      amount = money(w, f.amount);
    const classification = choice(
      f.classification,
      ['AMORTISED_COST', 'FVOCI', 'FVTPL'] as const,
      'classification',
    );
    const instrumentType =
      classification === 'FVOCI'
        ? choice(
            f.instrumentType,
            ['DEBT', 'EQUITY'] as const,
            'instrument type',
          )
        : null;
    if (!r.investmentGain || !r.investmentLoss || !r.investmentIncome)
      no(
        'Map the income and realized gain and loss accounts in the investment policy.',
      );
    if (
      classification === 'FVOCI' &&
      (!r.investmentReserve ||
        (instrumentType === 'EQUITY' &&
          (!r.retained || r.retained === r.investmentReserve)))
    )
      no(
        'Map the valuation reserve and, for equity investments, a distinct retained earnings account.',
      );
    return result(
      {
        instrument: word(f.instrument, 'instrument'),
        classification,
        instrumentType,
        reserve: r.investmentReserve ?? null,
        retained: r.retained ?? null,
        income: r.investmentIncome,
        quantity: quantity.toFixed(),
        cost: amount.toFixed(),
        asset: r.investmentAsset,
        gain: r.investmentGain,
        loss: r.investmentLoss,
      },
      amount,
      pair(w, r.investmentAsset, bank.role, amount),
    );
  }
  const lot = await parent(w, f.origin, ['INVESTMENT_BUY']);
  const [later] = await m.query(
    "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND data->>'origin'=$3 AND kind LIKE 'INVESTMENT_%' AND (day>$4 OR state IN ('PENDING','AWAITING_GL') OR state='APPROVED' AND financial) AND state NOT IN ('REJECTED','WITHDRAWN')",
    [b.book_id, w.id, lot.id, v.day],
  );
  if (later)
    stale(
      'Finish the prior investment movement and use chronological valuation dates.',
    );
  const [activity] = await m.query(
    "SELECT coalesce(sum((data->>'change')::numeric),0) delta,coalesce(sum((data->>'sold')::numeric),0) sold,coalesce(sum((data->>'reserveChange')::numeric),0) reserve FROM finance_cycle_documents WHERE book_id=$1 AND data->>'origin'=$2 AND state='POSTED' AND day<=$3",
    [b.book_id, lot.id, v.day],
  );
  const units = new Money(lot.data.quantity).minus(activity.sold),
    basis = new Money(lot.amount).plus(activity.delta);
  if (!units.gt(0)) stale('This investment lot is fully disposed.');
  const amount = dec(f.amount, w.scale, {
    zero: v.kind === 'INVESTMENT_VALUE' || v.kind === 'INVESTMENT_SELL',
  });
  if (v.kind === 'INVESTMENT_INCOME')
    return result(
      { origin: lot.id },
      amount,
      pair(
        w,
        (await settlement(w)).role,
        lot.data.income ?? r.investmentIncome,
        amount,
      ),
    );
  if (v.kind === 'INVESTMENT_VALUE') {
    if (lot.data.classification === 'AMORTISED_COST')
      no('Use a fair-value lot for revaluation.');
    const change = amount.minus(basis),
      fvoci = lot.data.classification === 'FVOCI';
    return result(
      {
        origin: lot.id,
        change: change.toFixed(),
        value: amount.toFixed(),
        reserveChange: fvoci ? change.toFixed() : '0',
      },
      change.abs(),
      change.isZero()
        ? []
        : change.gt(0)
          ? pair(
              w,
              lot.data.asset,
              fvoci ? lot.data.reserve : lot.data.gain,
              change,
            )
          : pair(
              w,
              fvoci ? lot.data.reserve : lot.data.loss,
              lot.data.asset,
              change.abs(),
            ),
    );
  }
  if (v.kind !== 'INVESTMENT_SELL') no('Unsupported insurance operation.');
  const sell = dec(f.quantity, 8);
  if (sell.gt(units)) stale('The disposal exceeds the remaining units.');
  const cost = sell.eq(units) ? basis : round(w, basis.mul(sell).div(units)),
    profit = amount.minus(cost),
    bank = await settlement(w);
  const lines = [
    {
      role: lot.data.asset,
      debit: '0',
      credit: cost.toFixed(),
      dimensions: v.dimensions,
    },
    {
      role: bank.role,
      debit: amount.toFixed(),
      credit: '0',
      dimensions: v.dimensions,
    },
  ];
  const equityOci =
    lot.data.classification === 'FVOCI' && lot.data.instrumentType === 'EQUITY';
  const totalReserve = new Money(activity.reserve);
  const released = sell.eq(units)
    ? totalReserve
    : round(w, totalReserve.mul(sell).div(units));
  if (!profit.isZero())
    lines.push({
      role: equityOci
        ? lot.data.reserve
        : profit.gt(0)
          ? lot.data.gain
          : lot.data.loss,
      debit: profit.lt(0) ? profit.abs().toFixed() : '0',
      credit: profit.gt(0) ? profit.toFixed() : '0',
      dimensions: v.dimensions,
    });
  if (lot.data.classification === 'FVOCI') {
    const movement = equityOci ? released.plus(profit) : released;
    if (!movement.isZero()) {
      const destination = equityOci
        ? lot.data.retained
        : movement.gt(0)
          ? lot.data.gain
          : lot.data.loss;
      lines.push(
        ...(movement.gt(0)
          ? pair(w, lot.data.reserve, destination, movement)
          : pair(w, destination, lot.data.reserve, movement.abs())),
      );
    }
  }
  return result(
    {
      origin: lot.id,
      reserveChange: released.neg().toFixed(),
      sold: sell.toFixed(),
      change: cost.neg().toFixed(),
      proceeds: amount.toFixed(),
    },
    amount,
    lines.filter((l) => l.debit !== '0' || l.credit !== '0'),
  );
}
