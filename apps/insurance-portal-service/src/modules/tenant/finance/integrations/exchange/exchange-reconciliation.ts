import type { EntityManager } from 'typeorm';
import type { ActivePostingBook } from '../../accounting/general-ledger/finance-book-request';
import { Money } from '../../financial-reporting/report-validation';
import { invalid } from './exchange-contract';

const decisionDocument = (
  asOf = false,
) => `SELECT d.id,d.state,d.candidate_id,d.kind FROM finance_cycle_documents d WHERE d.book_id=$1 ${asOf ? 'AND d.day<=$4' : ''}
  AND d.kind IN ('CLAIM_LIABILITY','MEASUREMENT_INPUT') AND d.data->>'source'=i.claim_id::text
  AND (d.kind<>'MEASUREMENT_INPUT' OR d.data->>'basis'='CLAIM') AND d.state NOT IN ('REJECTED','WITHDRAWN') AND
  (d.input#>>'{fields,decision}'=i.decision_id::text OR (d.input#>>'{fields,decision}' IS NULL AND d.amount=i.amount AND d.created_at>=i.approved_at
    AND NOT EXISTS(SELECT 1 FROM claim_decisions later WHERE later.claim_id=i.claim_id AND later.status='APPROVED' AND later.approved_at>i.approved_at AND later.approved_at<=d.created_at)))
  ORDER BY d.created_at DESC,d.id LIMIT 1`;
export function claimIntake(m: EntityManager, b: ActivePostingBook) {
  return m.query(
    `SELECT i.decision_id,i.claim_id,i.claim_no,i.branch_id,i.currency,i.amount::text,(i.approved_at AT TIME ZONE $3)::date::text AS day,
    r.id finance_document,CASE WHEN r.id IS NULL AND EXISTS (SELECT 1 FROM claim_decisions n WHERE n.company_id=i.company_id AND n.claim_id=i.claim_id
    AND n.status='APPROVED' AND (n.approved_at,n.id)>(i.approved_at,i.decision_id)) THEN 'SUPERSEDED' ELSE r.state END state
    FROM finance_claim_recognition_intake i LEFT JOIN LATERAL (${decisionDocument()})r ON true
    WHERE i.company_id=$2 ORDER BY i.approved_at DESC,i.decision_id`,
    [b.book_id, b.company_id, b.timezone],
  );
}

// The first group comes from operational documents, independently of whether Finance received a journal.
const nativeSource = `SELECT 'INVOICE/'||id key,CASE WHEN invoice_type='PREMIUM' OR source_type IN ('QUOTATION','ENDORSEMENT') THEN 'PREMIUM_BILLED' ELSE 'INVOICE_ISSUED' END code,(issued_at AT TIME ZONE $7)::date AS day,currency,total_amount amount,'INVOICE' kind,id origin FROM invoices WHERE company_id=$2 AND issued_at IS NOT NULL AND source_type IS DISTINCT FROM 'AR_OPENING'
UNION ALL SELECT 'RECEIPT/'||r.id,CASE WHEN i.invoice_type='PREMIUM' OR i.source_type IN ('QUOTATION','ENDORSEMENT') THEN 'PREMIUM_RECEIVED' ELSE 'RECEIPT_POSTED' END,(r.received_at AT TIME ZONE $7)::date,r.currency,r.amount,'RECEIPT',r.id FROM receipts r LEFT JOIN invoices i ON i.id=r.invoice_id AND i.company_id=r.company_id WHERE r.company_id=$2 AND r.posted_at IS NOT NULL
UNION ALL SELECT 'CLAIM_DISBURSEMENT/'||id,'CLAIM_PAID',(confirmed_at AT TIME ZONE $7)::date,currency_code,amount,'CLAIM_DISBURSEMENT',id FROM claim_disbursements WHERE company_id=$2 AND confirmed_at IS NOT NULL
UNION ALL SELECT 'COMMISSION_ACCRUAL/'||c.id,'COMMISSION_ACCRUED',(c.accrued_at AT TIME ZONE $7)::date,coalesce(c.commission_snapshot->>'currencyCode',i.currency),c.commission_amount,'COMMISSION_ACCRUAL',c.id FROM commission_transactions c LEFT JOIN invoices i ON i.id=c.invoice_id AND i.company_id=c.company_id WHERE c.company_id=$2 AND c.accrued_at IS NOT NULL
UNION ALL SELECT 'COMMISSION_PAYMENT/'||id,'COMMISSION_PAID',(paid_at AT TIME ZONE $7)::date,currency,allocated_amount,'COMMISSION_PAYMENT',id FROM commission_payments WHERE company_id=$2 AND paid_at IS NOT NULL
UNION ALL SELECT 'REFUND/'||id,'REFUND_PAID',(paid_at AT TIME ZONE $7)::date,currency_code,amount,'REFUND',id FROM finance_refunds WHERE company_id=$2 AND paid_at IS NOT NULL
UNION ALL SELECT 'REINSURANCE_SETTLEMENT/'||id,'REINSURANCE_SETTLEMENT_PAID',(settled_at AT TIME ZONE $7)::date,currency,paid_amount,'REINSURANCE_SETTLEMENT',id FROM reinsurance_settlements WHERE company_id=$2 AND settled_at IS NOT NULL
UNION ALL SELECT 'CANCELLATION/'||t.id,'POLICY_CANCELLED',(applied.created_at AT TIME ZONE $7)::date,t.currency_code,0,'CANCELLATION',t.id FROM policy_cancellations c JOIN policy_transactions t ON t.id=c.policy_transaction_id AND t.company_id=c.company_id JOIN LATERAL (SELECT min(e.created_at) created_at FROM policy_transaction_events e WHERE e.policy_transaction_id=t.id AND e.company_id=t.company_id AND e.event_type='CANCELLATION_APPLIED') applied ON applied.created_at IS NOT NULL WHERE t.company_id=$2
UNION ALL SELECT 'CLAIM_DECISION/'||d.decision_id,'CLAIM_LIABILITY_RECOGNIZED',(d.approved_at AT TIME ZONE $7)::date,d.currency,d.amount,'CLAIM_DECISION',d.decision_id FROM finance_claim_recognition_intake d WHERE d.company_id=$2
UNION ALL SELECT 'CLAIM_RECOVERY_RECEIPT/'||e.id,'RECOVERY_RECEIPT_RECORDED',(e.created_at AT TIME ZONE $7)::date,c.currency_code,(e.metadata->>'received_amount')::numeric,'CLAIM_RECOVERY_RECEIPT',e.id FROM claim_events e JOIN claims c ON c.id=e.claim_id AND c.company_id=e.company_id WHERE e.company_id=$2 AND e.subject_type='CLAIM_RECOVERY' AND e.event_type='RECOVERY_RECEIPT_RECORDED'
UNION ALL SELECT 'AP/'||bill.id,'SUPPLIER_INVOICE_APPROVED',(bill.reviewed_at AT TIME ZONE $7)::date,bill.currency,bill.amount,'AP',bill.id
  FROM finance_ap_records bill WHERE bill.book_id=$1 AND bill.kind='BILL' AND bill.state IN ('APPROVED','CANCELLED') AND bill.reviewed_at IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM finance_ap_opening_items opening WHERE opening.book_id=bill.book_id AND opening.item_id=bill.id)
UNION ALL SELECT 'FA/'||id,CASE kind WHEN 'CAPITALIZE' THEN 'ASSET_CAPITALIZED' ELSE 'DEPRECIATION_PROCESSED' END,effective_date,currency,(plan->>'amount')::numeric,'FA',id FROM finance_fa_documents WHERE book_id=$1 AND kind IN ('CAPITALIZE','DEPRECIATE') AND state IN ('APPROVED','POSTED')`;

export async function reconcileExchange(
  m: EntityManager,
  b: ActivePostingBook,
  from: string,
  to: string,
  system: string,
  currency: string,
) {
  if (from > to || b.context.currencyScales[currency] === undefined)
    invalid('Select a valid period and book currency.');
  const native = system === 'NATIVE';
  const inputs = [
    b.book_id,
    b.company_id,
    from,
    to,
    system,
    currency,
    b.timezone,
  ];
  const observed = native
    ? `SELECT n.key,n.code,n.day source_day,CASE WHEN n.kind='AP' THEN n.day ELSE coalesce(least(memo.accounting_date,intake.received_on,(candidate.created_at AT TIME ZONE $7)::date),n.day) END AS day,n.currency,n.amount,coalesce(p.candidate_id,measure.candidate_id) candidate_id,
    CASE WHEN ap.state='CANCELLED' AND EXISTS(SELECT 1 FROM finance_ap_events e WHERE e.book_id=$1 AND e.record_id=ap.id AND e.action='CANCEL' AND (e.at AT TIME ZONE $7)::date<=$4) THEN 'NO_MOVEMENT'
      WHEN n.kind='CANCELLATION' THEN CASE WHEN (cancel.refund_amount=0 OR (SELECT coalesce(sum(f.amount),0) FROM finance_refunds f WHERE f.company_id=$2 AND f.source_type='CANCELLATION' AND f.source_record_id=n.origin AND f.status NOT IN ('REJECTED','CANCELLED') AND (f.created_at AT TIME ZONE $7)::date<=$4)>=cancel.refund_amount)
      AND (cancel.amount_due=0 OR (SELECT coalesce(sum(bill.total_amount),0) FROM invoices bill WHERE bill.company_id=$2 AND bill.source_record_id=n.origin AND (bill.issued_at AT TIME ZONE $7)::date<=$4 AND (bill.voided_at IS NULL OR (bill.voided_at AT TIME ZONE $7)::date>$4))>=cancel.amount_due)
      THEN CASE WHEN cancel.refund_amount=0 AND cancel.amount_due=0 THEN 'NO_MOVEMENT' ELSE 'LINKED_ADJUSTMENT' END ELSE 'AWAITING_ADJUSTMENT' END
      WHEN n.kind='CLAIM_DECISION' AND doc.id IS NULL AND EXISTS(SELECT 1 FROM claim_decisions newer WHERE newer.claim_id=i.claim_id AND newer.status='APPROVED' AND (newer.approved_at,newer.id)>(i.approved_at,i.decision_id) AND (newer.approved_at AT TIME ZONE $7)::date<=$4) THEN 'SUPERSEDED'
      WHEN doc.kind='MEASUREMENT_INPUT' THEN CASE WHEN measure.candidate_id IS NULL THEN 'AWAITING_MEASUREMENT' ELSE 'MEASUREMENT_POSTED' END
      WHEN void_memo.id IS NOT NULL THEN 'MEMORANDUM_VOIDED' WHEN memo.id IS NOT NULL THEN 'MEMORANDUM' WHEN fa.state='POSTED' AND fa.candidate_id IS NULL THEN 'ALREADY_CAPITALIZED' END exempt
    FROM native_rows n LEFT JOIN finance_ap_records ap ON n.kind='AP' AND ap.id=n.origin
    LEFT JOIN finance_fa_documents fa ON n.kind='FA' AND fa.id=n.origin
    LEFT JOIN policy_cancellations cancel ON n.kind='CANCELLATION' AND cancel.policy_transaction_id=n.origin
    LEFT JOIN finance_claim_recognition_intake i ON n.kind='CLAIM_DECISION' AND i.decision_id=n.origin
    LEFT JOIN LATERAL (${decisionDocument(true)}) doc ON i.decision_id IS NOT NULL
    LEFT JOIN LATERAL (SELECT j.candidate_id FROM finance_gl_insurance_measurements ins JOIN finance_operating_postings op ON op.book_id=$1 AND op.source_type='IFRS17_MEASUREMENT' AND op.source_id=ins.id
      JOIN finance_foundation_journals j ON j.candidate_id=op.candidate_id AND j.mode='LIVE' AND j.kind='ORIGINAL' AND j.accounting_date<=$4
      WHERE ins.book_id=$1 AND ins.payload->'sources' @> jsonb_build_array(jsonb_build_object('id',doc.id::text))
      AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals undo WHERE undo.reversal_of=j.id AND undo.mode='LIVE' AND undo.accounting_date<=$4)
      ORDER BY j.accounting_date DESC,j.id LIMIT 1) measure ON doc.kind='MEASUREMENT_INPUT'
    LEFT JOIN finance_operating_postings p ON p.book_id=$1 AND (p.candidate_id=coalesce(ap.candidate_id,fa.candidate_id,doc.candidate_id) OR
      (p.source_type=n.kind AND (p.source_id=n.origin OR (n.kind='CLAIM_RECOVERY_RECEIPT' AND p.source_event_id='recovery-receipt:'||n.origin::text))))
    LEFT JOIN finance_journal_candidates candidate ON candidate.id=p.candidate_id
    LEFT JOIN finance_gl_premium_memos memo ON n.kind='INVOICE' AND memo.invoice_id=n.origin AND memo.book_id=$1 AND memo.event_type='ISSUED' AND memo.accounting_date<=$4
    LEFT JOIN finance_gl_premium_memos void_memo ON void_memo.invoice_id=memo.invoice_id AND void_memo.book_id=$1 AND void_memo.event_type='VOIDED' AND void_memo.accounting_date<=$4
    LEFT JOIN LATERAL (SELECT min((e.created_at AT TIME ZONE $7)::date) received_on FROM finance_outbox_events e
      WHERE $8 AND e.company_id=$2 AND e.aggregate_id=n.origin AND (e.created_at AT TIME ZONE $7)::date<=$4
      AND e.event_type IN (n.code,CASE n.kind WHEN 'INVOICE' THEN 'INVOICE_ISSUED' WHEN 'RECEIPT' THEN 'RECEIPT_POSTED'
        WHEN 'COMMISSION_PAYMENT' THEN 'COMMISSION_PAYMENT_PAID' WHEN 'CLAIM_DISBURSEMENT' THEN 'CLAIM_DISBURSEMENT_PAID' END)) intake ON true
    WHERE p.candidate_id IS NOT NULL OR memo.id IS NOT NULL OR fa.id IS NOT NULL OR ap.id IS NOT NULL OR doc.id IS NOT NULL
      OR intake.received_on IS NOT NULL OR ($8 AND n.kind IN ('CLAIM_DECISION','CANCELLATION'))`
    : `SELECT e.external_key key,r.code,e.day source_day,
      CASE WHEN r.effect='ARCHIVE' THEN e.day ELSE greatest(e.day,(e.created_at AT TIME ZONE $7)::date) END AS day,
      e.currency,e.total amount,e.candidate_id,CASE WHEN r.effect='ARCHIVE' THEN 'ARCHIVED' END exempt
      FROM finance_exchange_events e JOIN finance_exchange_rules r ON r.id=e.rule_id JOIN finance_exchange_sources s ON s.id=e.source_id WHERE s.book_id=$1 AND s.code=$5`;
  const sql = `WITH native_rows AS (${nativeSource}), observed_source AS (${observed}),
    observed AS (SELECT * FROM observed_source o WHERE o.day<=$4 OR EXISTS(SELECT 1 FROM finance_foundation_journals j
      WHERE j.book_id=$1 AND j.candidate_id=o.candidate_id AND j.mode='LIVE' AND j.kind='ORIGINAL' AND j.accounting_date<=$4)),
    supplied AS (SELECT external_key key,code,day,currency,amount FROM finance_exchange_expected WHERE book_id=$1 AND system=$5),
    expected AS (SELECT * FROM supplied WHERE day<=$4 ${
      native
        ? `UNION ALL SELECT key,code,day,currency,amount FROM native_rows n WHERE n.day<=$4
      AND ($8 OR n.kind IN ('AP','FA') OR EXISTS(SELECT 1 FROM observed o WHERE o.key=n.key))
      AND NOT EXISTS(SELECT 1 FROM supplied x WHERE x.key=n.key)`
        : ''
    }),
    pairs AS (SELECT coalesce(x.key,o.key) key,coalesce(x.code,o.code) code,
      x.day expected_on,x.currency expected_currency,x.amount expected_amount,
      CASE WHEN o.day<=$4 THEN o.day END received_on,CASE WHEN o.day<=$4 THEN o.currency END received_currency,
      CASE WHEN o.day<=$4 THEN o.amount END received_amount,
      j.id journal_id,j.accounting_date posted_on,j.transaction_currency posted_currency,rev.accounting_date reversed_on,
      CASE WHEN o.exempt IS DISTINCT FROM 'MEASUREMENT_POSTED' THEN (SELECT sum(l.transaction_debit) FROM finance_foundation_lines l WHERE l.journal_id=j.id) END journal_amount,
      CASE WHEN x.key IS NULL THEN 'UNDECLARED' WHEN o.key IS NULL OR o.day>$4 THEN 'MISSING' WHEN (x.code,x.day,x.currency,x.amount) IS DISTINCT FROM (o.code,o.source_day,o.currency,o.amount) THEN 'SOURCE_MISMATCH'
      WHEN rev.id IS NOT NULL THEN 'REVERSED' WHEN o.exempt IS NOT NULL THEN o.exempt
      WHEN j.id IS NULL AND a.action='REJECTED_INACTIVE' THEN 'REJECTED' WHEN j.id IS NULL THEN 'AWAITING_POSTING'
      WHEN j.transaction_currency<>o.currency THEN 'CURRENCY_MISMATCH' ELSE 'POSTED' END status
      FROM expected x FULL JOIN observed o ON o.key=x.key
      LEFT JOIN finance_foundation_journals j ON j.book_id=$1 AND j.mode='LIVE' AND j.kind='ORIGINAL' AND j.candidate_id=o.candidate_id AND j.accounting_date<=$4
      LEFT JOIN finance_foundation_journals rev ON rev.reversal_of=j.id AND rev.mode='LIVE' AND rev.accounting_date<=$4
      LEFT JOIN LATERAL (
        SELECT e.action FROM finance_approval_requests r JOIN finance_approval_events e ON e.request_id=r.id
        WHERE r.candidate_id=o.candidate_id AND e.action IN ('REQUESTED_INACTIVE','REJECTED_INACTIVE')
          AND (e.occurred_at AT TIME ZONE $7)::date<=$4
        ORDER BY r.expires_at DESC,r.id DESC,e.occurred_at DESC,(e.action='REJECTED_INACTIVE') DESC LIMIT 1
      ) a ON true),
    activity AS (SELECT *,expected_on BETWEEN $3 AND $4 AND expected_currency=$6 in_expected,
      received_on BETWEEN $3 AND $4 AND received_currency=$6 in_received,
      posted_on BETWEEN $3 AND $4 AND posted_currency=$6 in_posted,
      reversed_on BETWEEN $3 AND $4 AND posted_currency=$6 in_reversed FROM pairs)
    SELECT key,code,least(CASE WHEN in_expected THEN expected_on END,CASE WHEN in_received THEN received_on END,
      CASE WHEN in_posted THEN posted_on END,CASE WHEN in_reversed THEN reversed_on END)::text AS day,
      expected_on::text,expected_currency,expected_amount::text,received_on::text,received_currency,received_amount::text,
      posted_on::text,posted_currency,journal_amount::text,reversed_on::text,journal_id,
      (CASE WHEN in_expected THEN expected_amount END)::text expected,
      (CASE WHEN in_received THEN received_amount END)::text received,
      (CASE WHEN in_posted OR in_reversed THEN journal_amount *
        ((CASE WHEN in_posted THEN 1 ELSE 0 END)-(CASE WHEN in_reversed THEN 1 ELSE 0 END)) END)::text posted,
      coalesce(in_posted OR in_reversed,false) posted_in_period,
      CASE WHEN status='POSTED' AND journal_amount<>expected_amount THEN 'AMOUNT_MISMATCH' ELSE status END status
    FROM activity WHERE in_expected OR in_received OR in_posted OR in_reversed ORDER BY day,key`;
  const rows: {
    key: string;
    code: string;
    day: string;
    expected: string | null;
    received: string | null;
    posted: string | null;
    posted_in_period: boolean;
    status: string;
  }[] = await m.query(
    sql,
    native ? [...inputs, b.book_role === 'PRIMARY'] : inputs,
  );
  const sum = (field: 'expected' | 'received' | 'posted') =>
    rows.reduce((v, r) => v.plus(r[field] ?? 0), new Money(0)).toFixed();
  return {
    system,
    currency,
    from,
    to,
    expected: sum('expected'),
    received: sum('received'),
    posted: sum('posted'),
    expectedCount: rows.filter((r) => r.expected !== null).length,
    receivedCount: rows.filter((r) => r.received !== null).length,
    postedCount: rows.filter((r) => r.posted_in_period).length,
    exceptions: rows.filter(
      (r) =>
        ![
          'POSTED',
          'MEMORANDUM',
          'MEMORANDUM_VOIDED',
          'ARCHIVED',
          'ALREADY_CAPITALIZED',
          'MEASUREMENT_POSTED',
          'SUPERSEDED',
          'LINKED_ADJUSTMENT',
          'NO_MOVEMENT',
        ].includes(r.status),
    ).length,
    rows,
  };
}
