import type { EntityManager } from 'typeorm';
import type { CycleArea } from '@insurance-max/contracts';

export async function cycleRegisters(
  m: EntityManager,
  book: string,
  area: CycleArea,
) {
  if (area === 'closing') return {};
  if (area === 'statutory') {
    const returns = await m.query(
      `SELECT r.reference,r.currency,r.data->>'from' AS starts,r.data->>'end' AS ends,r.amount::text assessed,
     coalesce(pay.total,0)::text paid,greatest(0,r.amount-coalesce(pay.total,0))::text outstanding,(coalesce((r.data->>'credit')::numeric,0)+greatest(0,coalesce(pay.total,0)-r.amount))::text refundable,r.data->'filing'->>'reference' acknowledgement
     FROM finance_cycle_documents r LEFT JOIN LATERAL(SELECT sum(p.amount) total FROM finance_cycle_documents p WHERE p.book_id=r.book_id AND p.kind='TAX_PAYMENT'
       AND p.state='POSTED' AND p.data->>'root'=r.data->>'root')pay ON true
     WHERE r.book_id=$1 AND r.kind='TAX_RETURN' AND (r.state='POSTED' OR r.state='APPROVED' AND NOT r.financial) AND NOT EXISTS
       (SELECT 1 FROM finance_cycle_documents a WHERE a.book_id=r.book_id AND a.kind='TAX_RETURN' AND (a.state='POSTED' OR a.state='APPROVED' AND NOT a.financial) AND a.data->>'supersedes'=r.id::text)
     ORDER BY r.day DESC,r.reference`,
      [book],
    );
    return { returns };
  }
  const deposits = await m.query(
    `SELECT r.reference,r.currency,r.amount::text received,coalesce(a.applied,0)::text allocated,
   (r.amount-coalesce(a.applied,0))::text unidentified FROM finance_cycle_documents r LEFT JOIN LATERAL(
     SELECT sum(CASE d.kind WHEN 'SUSPENSE_APPLY' THEN d.amount ELSE -d.amount END) applied FROM finance_cycle_documents d
     WHERE d.book_id=r.book_id AND d.state='POSTED' AND (d.kind='SUSPENSE_APPLY' AND d.data->>'origin'=r.id::text OR d.kind='SUSPENSE_UNAPPLY' AND d.data->>'deposit'=r.id::text))a ON true
   WHERE r.book_id=$1 AND r.state='POSTED' AND r.kind='SUSPENSE_RECEIPT' ORDER BY r.day,r.reference`,
    [book],
  );
  const investments = await m.query(
    `SELECT lot.reference,lot.data->>'instrument' instrument,lot.data->>'classification' classification,lot.currency,
   ((lot.data->>'quantity')::numeric-coalesce(v.sold,0))::text units,(lot.amount+coalesce(v.delta,0))::text carrying_amount,coalesce(v.income,0)::text income
   FROM finance_cycle_documents lot LEFT JOIN LATERAL(SELECT sum((d.data->>'sold')::numeric) sold,sum((d.data->>'change')::numeric) delta,
   sum(d.amount) FILTER(WHERE d.kind='INVESTMENT_INCOME') income FROM finance_cycle_documents d WHERE d.book_id=lot.book_id AND d.state='POSTED' AND d.data->>'origin'=lot.id::text)v ON true
   WHERE lot.book_id=$1 AND lot.kind='INVESTMENT_BUY' AND lot.state='POSTED' ORDER BY lot.day,lot.reference`,
    [book],
  );
  const partners = await m.query(
    `WITH items AS(SELECT c.name counterparty,agreement.data->>'channel' channel,i.currency,i.data->>'entry' entry,
   CASE WHEN i.data->>'entry'='PREMIUM' THEN invoice.balance_amount WHEN i.kind='COMMISSION_EARNED' THEN i.amount WHEN i.data->>'entry'='COMMISSION' THEN commission.balance_amount ELSE 0 END amount
   FROM finance_cycle_documents i JOIN finance_cycle_documents agreement ON agreement.id::text=i.data->>'agreement' JOIN companies c ON c.id::text=i.data->>'party'
   LEFT JOIN invoices invoice ON invoice.id=CASE WHEN i.data->>'entry'='PREMIUM' THEN (i.data->>'source')::uuid END AND invoice.company_id=i.company_id
   LEFT JOIN commission_transactions commission ON commission.id=CASE WHEN i.kind='PARTNER_ITEM' AND i.data->>'entry'='COMMISSION' THEN (i.data->>'source')::uuid END AND commission.company_id=i.company_id
   WHERE i.book_id=$1 AND i.kind IN ('PARTNER_ITEM','COMMISSION_EARNED') AND (i.state='POSTED' OR i.state='APPROVED' AND NOT i.financial)
     AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents s WHERE s.book_id=i.book_id AND s.kind='PARTNER_SETTLE' AND (s.state='POSTED' OR s.state='APPROVED' AND NOT s.financial) AND s.data->'items' ? i.id::text))
   SELECT counterparty,channel,currency,coalesce(sum(amount) FILTER(WHERE entry='PREMIUM'),0)::text due_from,coalesce(sum(amount) FILTER(WHERE entry='COMMISSION'),0)::text due_to
   FROM items GROUP BY counterparty,channel,currency ORDER BY counterparty,channel,currency`,
    [book],
  );
  return { deposits, investments, partners };
}
