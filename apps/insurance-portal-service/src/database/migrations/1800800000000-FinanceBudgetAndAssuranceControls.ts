import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceBudgetAndAssuranceControls1800800000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE INDEX finance_budget_order_source ON finance_budget_reservations(book_id,source,item);
      CREATE INDEX finance_budget_request_conversion ON finance_budget_reservations(book_id,request_id) WHERE request_id IS NOT NULL;
      CREATE INDEX finance_budget_settlement_history ON finance_budget_settlements(reservation,journal);
      ALTER TABLE finance_budget_overrides ADD COLUMN last_used_at timestamptz;
      UPDATE finance_budget_overrides o SET last_used_at=(
        SELECT max(h.at) FROM (
          SELECT e.created_at AS at FROM finance_control_events e WHERE e.book_id=o.book_id AND e.source=o.source AND e.action='APPROVE' AND e.next_state='APPROVED'
          UNION ALL SELECT e.at FROM finance_ap_events e WHERE e.book_id=o.book_id AND e.record_id=o.source AND e.action='APPROVED'
          UNION ALL SELECT j.created_at FROM finance_foundation_journals j WHERE j.book_id=o.book_id AND j.mode='LIVE' AND
            (j.candidate_id=o.source OR EXISTS (SELECT 1 FROM finance_ap_records p WHERE p.book_id=o.book_id AND p.id=o.source AND p.candidate_id=j.candidate_id))
        ) h
      ) WHERE o.used>0;

      UPDATE finance_budget_reservations r SET request_id=(o.data->'details'->>'budgetRequestId')::uuid
        FROM finance_ap_records o WHERE o.book_id=r.book_id AND o.id=r.source AND o.kind='ORDER'
        AND r.request_id IS NULL AND o.data->'details'->>'budgetRequestId' IS NOT NULL;
      INSERT INTO finance_budget_reservations(book_id,line_id,source,item,day,quantity,remaining_qty,amount,remaining,currency,scale,rate)
        SELECT r.book_id,dest.id,r.source,r.item,c.starts,r.quantity,r.remaining_qty,r.amount,r.remaining,r.currency,r.scale,r.rate
        FROM finance_plan_documents d JOIN finance_budget_reservations r ON r.book_id=d.book_id AND r.source=d.id AND r.line_id=(d.body->>'line')::uuid
        JOIN finance_budget_lines orig ON orig.id=r.line_id JOIN finance_budget_cycles c ON c.book_id=d.book_id AND c.starts>d.day
        JOIN finance_budget_lines dest ON dest.cycle=c.id AND dest.account=orig.account AND (orig.dimensions || jsonb_strip_nulls(jsonb_build_object('BRANCH',d.branch))) @> dest.dimensions
        WHERE d.kind='REQUEST' ON CONFLICT(book_id,line_id,source,item) DO NOTHING;
      -- Each cycle can represent the same order. A conversion consumes the original request only once.
      CREATE VIEW finance_budget_request_orders AS
        SELECT DISTINCT ON (r.book_id,r.source,r.item) r.book_id,r.source,r.item,r.request_id,r.amount,ap.doc_date
        FROM finance_budget_reservations r JOIN finance_ap_records ap ON ap.book_id=r.book_id AND ap.id=r.source AND ap.kind='ORDER'
        WHERE r.request_id IS NOT NULL ORDER BY r.book_id,r.source,r.item,r.day,r.id;

      CREATE FUNCTION finance_budget_request_open(target_book uuid,target_request uuid,original_amount numeric,cutoff date,book_zone text)
      RETURNS numeric LANGUAGE sql STABLE AS $$
        SELECT CASE WHEN EXISTS (SELECT 1 FROM finance_control_events v WHERE v.book_id=target_book AND v.source=target_request
          AND v.action='WITHDRAW' AND (v.created_at AT TIME ZONE book_zone)::date<=cutoff) THEN 0
        ELSE original_amount-coalesce((SELECT sum(o.amount) FROM finance_budget_request_orders o WHERE o.book_id=target_book
          AND o.request_id=target_request AND o.doc_date<=cutoff AND NOT EXISTS (SELECT 1 FROM finance_ap_events e
          WHERE e.book_id=o.book_id AND e.record_id=o.source AND e.action='VOID_PURCHASE' AND (e.at AT TIME ZONE book_zone)::date<=cutoff)),0) END
      $$;
      CREATE FUNCTION finance_budget_open_at(target_lines uuid[],through_date date)
      RETURNS TABLE(reservation_id uuid,line_id uuid,source uuid,open_amount numeric)
      LANGUAGE sql STABLE AS $$
        WITH selected AS (
          SELECT r.*,least(c.ends,coalesce(through_date,c.ends)) cutoff,b.timezone
          FROM finance_budget_reservations r JOIN finance_budget_lines l ON l.id=r.line_id
          JOIN finance_budget_cycles c ON c.id=l.cycle JOIN LATERAL (SELECT timezone FROM finance_operating_setups WHERE book_id=l.book_id ORDER BY withdrawn_at DESC NULLS FIRST LIMIT 1) b ON true
          WHERE r.line_id=ANY(target_lines) AND r.day<=least(c.ends,coalesce(through_date,c.ends))
        )
        SELECT r.id,r.line_id,r.source,CASE
          WHEN d.kind='REQUEST' THEN finance_budget_request_open(r.book_id,r.source,r.amount,r.cutoff,r.timezone)
          WHEN EXISTS(SELECT 1 FROM finance_ap_events e WHERE e.book_id=r.book_id AND e.record_id=r.source
                AND e.action='VOID_PURCHASE' AND (e.at AT TIME ZONE r.timezone)::date<=r.cutoff) THEN 0
          ELSE r.amount-coalesce((SELECT sum(s.amount) FROM finance_budget_settlements s
            JOIN finance_foundation_journals j ON j.id=s.journal WHERE s.reservation=r.id AND j.accounting_date<=r.cutoff),0)
          END FROM selected r LEFT JOIN finance_plan_documents d ON d.book_id=r.book_id AND d.id=r.source
      $$;

      ALTER TABLE data_retention_policies ADD COLUMN finance_effective_from date, ADD COLUMN finance_timezone text;
      UPDATE data_retention_policies p SET finance_effective_from=d.day,finance_timezone=b.timezone
        FROM finance_plan_documents d JOIN finance_operating_setups b ON b.book_id=d.book_id
        WHERE p.company_id=b.company_id AND d.kind='RETENTION' AND p.rules->>'approval'=d.id::text;
      CREATE FUNCTION finance_refresh_retention(target_company uuid) RETURNS void LANGUAGE sql AS $$
        WITH versions AS (
          SELECT p.*, (now() AT TIME ZONE p.finance_timezone)::date today FROM data_retention_policies p
          WHERE p.finance_effective_from IS NOT NULL AND p.status<>'SUSPENDED' AND (target_company IS NULL OR p.company_id=target_company)
        ), current_versions AS (
          SELECT DISTINCT ON(company_id,policy_code) id,company_id,policy_code FROM versions
          WHERE finance_effective_from<=today ORDER BY company_id,policy_code,finance_effective_from DESC,version_number DESC
        ), expected AS (
          SELECT v.id,CASE WHEN v.finance_effective_from>v.today THEN 'SCHEDULED' WHEN a.id=v.id THEN 'ACTIVE' ELSE 'RETIRED' END state
          FROM versions v LEFT JOIN current_versions a USING(company_id,policy_code)
        ) UPDATE data_retention_policies p SET status=e.state FROM expected e WHERE p.id=e.id AND p.status<>e.state
      $$;
      SELECT finance_refresh_retention(NULL);
      UPDATE regulatory_obligation_instances i SET status='ACKNOWLEDGED',completed_at=coalesce(i.completed_at,a.at)
      FROM (SELECT r.id,r.company_id,min(s.acknowledged_at) AS at FROM regulatory_returns r JOIN regulatory_return_submissions s
        ON s.regulatory_return_id=r.id AND s.company_id=r.company_id WHERE r.status='ACKNOWLEDGED' AND s.acknowledged_at IS NOT NULL GROUP BY r.id,r.company_id) a
      WHERE i.active_return_id=a.id AND i.company_id=a.company_id AND i.status='SUBMITTED';
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM data_retention_policies WHERE status='SCHEDULED' AND finance_effective_from IS NOT NULL)
      THEN RAISE EXCEPTION 'Resolve scheduled retention policies before reverting effective dating'; END IF; END $$;
      DROP FUNCTION finance_refresh_retention(uuid);
      ALTER TABLE data_retention_policies DROP COLUMN finance_timezone,DROP COLUMN finance_effective_from;
      ALTER TABLE finance_budget_overrides DROP COLUMN last_used_at;
      DROP FUNCTION finance_budget_open_at(uuid[],date); DROP FUNCTION finance_budget_request_open(uuid,uuid,numeric,date,text); DROP VIEW finance_budget_request_orders;
      DROP INDEX finance_budget_order_source,finance_budget_request_conversion,finance_budget_settlement_history;`);
  }
}
