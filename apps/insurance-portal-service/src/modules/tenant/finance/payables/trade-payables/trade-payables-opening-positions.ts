// Older supplier imports have no branch. Use the certified opening and unmatched foreign
// GL entries at cutover to recover their branch totals only when the supplier amounts tie.
// The report supplies posted revaluation rates, $1 (book) and $2 (report date).
export const supplierOpeningPositions = `
  imported_items AS (
    SELECT i.data->'details'->>'controlAccount' account,nullif(i.data->'dimensions'->>'BRANCH','') branch,
      i.currency,i.posted_date posted_on,i.reviewed_at imported_at,
      CASE WHEN i.kind='CREDIT' THEN -i.amount ELSE i.amount END amount,o.functional_amount carrying,
      batch.id import_id,batch.currency book_currency,(batch.data->'details'->>'certificateId')::uuid certificate_id
    FROM finance_ap_opening_items o JOIN finance_ap_status i ON i.id=o.item_id
    JOIN finance_ap_records batch ON batch.id=o.import_id WHERE o.book_id=$1 AND i.posted_date<=$2),
  unassigned AS (
    SELECT import_id,certificate_id,account,currency,posted_on,imported_at,sum(amount) amount,sum(carrying) carrying
    FROM imported_items WHERE branch IS NULL AND currency<>book_currency
    GROUP BY import_id,certificate_id,account,currency,posted_on,imported_at),
  cutover_rates AS (
    SELECT DISTINCT ON (u.import_id,fx.branch,fx.currency) u.import_id,fx.*
    FROM unassigned u JOIN revaluation_rates fx ON fx.account_code=u.account AND fx.currency=u.currency
    WHERE fx.accounting_date<=u.posted_on AND fx.created_at<=u.imported_at AND NOT EXISTS (
      SELECT 1 FROM finance_foundation_journals rev WHERE rev.book_id=$1 AND rev.reversal_of=fx.journal_id AND rev.mode='LIVE'
        AND rev.accounting_date<=u.posted_on AND rev.created_at<=u.imported_at)
    ORDER BY u.import_id,fx.branch,fx.currency,fx.accounting_date DESC,fx.sequence DESC),
  cutover_sources AS (
    SELECT u.import_id,u.currency,s.*
    FROM unassigned u JOIN finance_foundation_documents cert ON cert.id=u.certificate_id
    CROSS JOIN LATERAL (
      SELECT x.branch,x."foreign" amount,x.carrying,(cert.payload->>'date')::date AS posted_on,0::bigint AS sequence FROM finance_gl_fx_opening_sets o
      CROSS JOIN LATERAL jsonb_to_recordset(o.payload) x(branch text,currency text,"foreign" numeric,carrying numeric)
      WHERE o.opening_id=u.certificate_id AND o.account_code=u.account AND x.currency=u.currency
      UNION ALL
      SELECT DISTINCT fx.branch,o.foreign_amount,o.carrying_amount,(cert.payload->>'date')::date,0::bigint
      FROM revaluations fx JOIN finance_gl_fx_openings o ON o.opening_id=fx.opening_id AND o.position_key=fx.position_key
      WHERE fx.book_id=$1 AND fx.account_code=u.account AND fx.currency=u.currency AND fx.opening_id=u.certificate_id
        AND fx.accounting_date<=$2 AND NOT EXISTS (SELECT 1 FROM finance_gl_fx_opening_sets s WHERE s.opening_id=o.opening_id AND s.account_code=o.account_code)
      UNION ALL
      SELECT l.dimensions->>'BRANCH',l.transaction_credit-l.transaction_debit,l.functional_credit-l.functional_debit,j.accounting_date,j.sequence
      FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id AND l.account_code=u.account
      WHERE j.book_id=$1 AND j.mode='LIVE' AND j.transaction_currency=u.currency AND j.created_at<=u.imported_at
        AND j.accounting_date BETWEEN (cert.payload->>'date')::date AND u.posted_on
        AND NOT EXISTS (SELECT 1 FROM finance_ap_records d WHERE d.book_id=$1 AND d.candidate_id=j.candidate_id)
      UNION ALL
      SELECT i.branch,-i.amount,-i.carrying,i.posted_on,NULL::bigint FROM imported_items i
      WHERE i.import_id=u.import_id AND i.currency=u.currency AND i.branch IS NOT NULL
    ) s),
  cutover_portions AS (
    SELECT s.import_id,s.currency,s.branch,sum(s.amount) amount,
      CASE WHEN fx.journal_id IS NULL THEN sum(s.carrying) ELSE round(sum(s.amount)*fx.rate,fx.currency_scale) END carrying
    FROM cutover_sources s LEFT JOIN cutover_rates fx ON fx.import_id=s.import_id AND fx.branch=s.branch AND fx.currency=s.currency
      AND s.posted_on<=fx.rate_date AND s.sequence<fx.sequence
    GROUP BY s.import_id,s.currency,s.branch,fx.journal_id,fx.rate,fx.currency_scale),
  cutover_by_branch AS (
    SELECT import_id,currency,branch,sum(amount) amount,sum(carrying) carrying FROM cutover_portions
    GROUP BY import_id,currency,branch HAVING sum(amount)<>0 OR sum(carrying)<>0),
  cutover_totals AS (
    SELECT b.*,count(*) OVER batch branches,sum(amount) OVER batch total_amount,sum(carrying) OVER batch total_carrying
    FROM cutover_by_branch b WINDOW batch AS (PARTITION BY import_id,currency)),
  opening_entries AS (
    SELECT account,branch,currency,posted_on,imported_at,amount,carrying FROM imported_items WHERE branch IS NOT NULL OR currency=book_currency
    UNION ALL
    SELECT u.account,b.branch,u.currency,u.posted_on,u.imported_at,coalesce(b.amount,u.amount),
      CASE WHEN b.branches>1 THEN b.carrying ELSE u.carrying END
    FROM unassigned u LEFT JOIN cutover_totals b ON b.import_id=u.import_id AND b.currency=u.currency
      AND b.total_amount=u.amount AND (b.branches=1 OR b.total_carrying=u.carrying))`;
