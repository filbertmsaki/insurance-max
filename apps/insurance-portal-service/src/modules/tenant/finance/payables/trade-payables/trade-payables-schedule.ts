import type { EntityManager } from 'typeorm';
import { date } from './trade-payables.types';

export async function paymentSchedule(
  m: EntityManager,
  book: string,
  payOn: string,
  includeDiscounts: boolean,
  branch?: string | string[],
  currency?: string,
  departments?: string[] | null,
  timezone?: string,
) {
  date(payOn);
  return m.query(
    `WITH released_later AS (
      SELECT DISTINCT record_id FROM finance_ap_events WHERE book_id=$1 AND $7::text IS NOT NULL
        AND action IN ('CANCEL','REJECTED','VOID_OPENING','VOID_PURCHASE') AND at>=(($2::date+1)::timestamp AT TIME ZONE $7)
    ), eligible AS NOT MATERIALIZED (
      SELECT d.*,coalesce(d.posted_date,batch.doc_date) effective_posted_date
      FROM finance_ap_status d LEFT JOIN released_later l ON l.record_id=d.id
      LEFT JOIN finance_ap_opening_items o ON l.record_id IS NOT NULL AND o.book_id=d.book_id AND o.item_id=d.id
      LEFT JOIN finance_ap_records batch ON batch.book_id=o.book_id AND batch.id=o.import_id
      WHERE d.book_id=$1 AND (d.state IN ('PENDING','APPROVED') OR l.record_id IS NOT NULL)
    ), capacity AS (
    SELECT i.id,i.reference,i.party,i.currency,i.due_date,i.data->'details' details,sum(v.amount) available
    FROM eligible i JOIN finance_ap_movements v ON v.item_id=i.id JOIN eligible d ON d.id=v.document_id
    WHERE i.kind IN ('BILL','EXPENSE','RETIREMENT') AND i.effective_posted_date<=$2
      AND ($4::text[] IS NULL OR i.data#>>'{dimensions,BRANCH}'=ANY($4)) AND ($5::text IS NULL OR i.currency=$5)
      AND ($6::text[] IS NULL OR i.data#>>'{dimensions,DEPARTMENT}'=ANY($6))
      AND (d.effective_posted_date<=$2 OR (v.amount<0 AND ($7::text IS NULL OR (d.created_at AT TIME ZONE $7)::date<=$2)))
      AND NOT EXISTS(SELECT 1 FROM eligible rev WHERE rev.kind='REVERSAL' AND rev.data->'details'->>'originalId'=i.id::text AND ($7::text IS NULL OR (rev.created_at AT TIME ZONE $7)::date<=$2))
    GROUP BY i.id,i.reference,i.party,i.currency,i.due_date,i.data HAVING sum(v.amount)>0)
    SELECT id,reference,party,currency,due_date::text AS "dueDate",available::text,
      CASE WHEN (details->>'discountBps')::int>0 AND (details->>'discountUntil')::date>=$2 THEN details->>'discountUntil' END AS "discountUntil"
    FROM capacity WHERE due_date<=$2 OR ($3 AND (details->>'discountBps')::int>0 AND (details->>'discountUntil')::date>=$2)
    ORDER BY due_date,party,reference`,
    [
      book,
      payOn,
      includeDiscounts,
      Array.isArray(branch) ? branch : branch ? [branch] : null,
      currency || null,
      departments ?? null,
      timezone || null,
    ],
  );
}
