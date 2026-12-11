import type { EntityManager } from 'typeorm';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import type { Visibility } from './report-archive';
import { budgetApprovalRoutes } from '../planning/budget-approval';
import type { PlanDocument } from '../planning/budget-program';
import {
  canReviewDecision,
  type DecisionSubject,
} from '../planning/planning-controls';

type Dimensions = Record<string, string>;
export type ApprovalVisibility = { review: Visibility; journal: Visibility };

// Include all lines when deciding whether the whole pending document can be disclosed.
function documentDimensions(lines: string, header: string) {
  return `CASE WHEN jsonb_typeof(${lines})='array' AND ${lines}<>'[]'::jsonb THEN ARRAY(
    SELECT coalesce(${header},'{}'::jsonb) || coalesce(l->'dimensions','{}'::jsonb) FROM jsonb_array_elements(${lines}) l)
    ELSE ARRAY[coalesce(${header},'{}'::jsonb)] END`;
}
export async function overviewAttention(
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  permissions: string[],
  branch: string[] | null,
  departments: string[] | null,
  grants: ApprovalVisibility,
) {
  const companyQueuesAvailable = !branch && !departments;
  const review = permissions.includes(P.FOUNDATION_REVIEW);
  const journal = permissions.includes(P.FOUNDATION_ACCEPT_JOURNAL);
  const pending: {
    id: string;
    reference: string;
    kind: string;
    route: string;
    dims: Dimensions[];
    decision: DecisionSubject | null;
    budget: PlanDocument | null;
  }[] =
    review || journal
      ? await m.query(
          `WITH waiting(id,reference,kind,maker,route,dims) AS (
    SELECT id,reference,kind,maker_person,'payables?view=register',${documentDimensions("data->'lines'", "data->'dimensions'")}
      FROM finance_ap_records WHERE book_id=$1 AND state='PENDING' AND data#>>'{details,employeePerson}' IS DISTINCT FROM $2::uuid::text AND party IS DISTINCT FROM ('E:'||$6::text)
    UNION ALL SELECT d.id,d.reference,d.kind,d.maker_person,'receivables?view=documents',
      ${documentDimensions("d.data->'lines'", "jsonb_strip_nulls(jsonb_build_object('BRANCH',i.branch_id)) || coalesce(i.finance_dimensions,'{}'::jsonb) || coalesce(d.data->'dimensions','{}'::jsonb)")}
      FROM finance_ar_documents d LEFT JOIN invoices i ON i.id=d.invoice_id AND i.company_id=d.company_id WHERE d.book_id=$1 AND d.state='PENDING'
    UNION ALL SELECT id,reference,kind,maker_person,'fixed-assets?view=review-and-history',
      ${documentDimensions("plan->'lines'", "plan#>'{asset,dimensions}'")} FROM finance_fa_documents WHERE book_id=$1 AND state='PENDING'
    UNION ALL SELECT d.id,d.reference,d.kind,d.maker_person,'cash-bank?view=review-and-history',
      ARRAY[coalesce(d.input->'dimensions','{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('BRANCH',coalesce(src.branch::text,d.input#>>'{fields,branch}')))]
      || CASE WHEN d.input#>>'{fields,destination}' IS NULL THEN ARRAY[]::jsonb[] ELSE
         ARRAY[coalesce(d.input->'dimensions','{}'::jsonb) || jsonb_build_object('BRANCH',dst.branch)] END
      FROM finance_cb_documents d LEFT JOIN finance_cb_accounts src ON src.book_id=d.book_id AND src.id::text=d.input#>>'{fields,account}'
      LEFT JOIN finance_cb_accounts dst ON dst.book_id=d.book_id AND dst.id::text=d.input#>>'{fields,destination}' WHERE d.book_id=$1 AND d.state='PENDING'
      AND (d.kind NOT IN ('REPLENISH','WITHDRAW') OR dst.manager_id::text=$6)
    UNION ALL SELECT d.id,d.title,d.kind,d.maker,'budgeting?view=approvals',${documentDimensions("d.body->'lines'", "coalesce(bl.dimensions,jsonb_strip_nulls(jsonb_build_object('BRANCH',d.branch)))")}
      FROM finance_plan_documents d LEFT JOIN finance_budget_lines bl ON bl.book_id=d.book_id AND bl.id::text=d.body->>'line' WHERE d.book_id=$1 AND d.state='PENDING'
    UNION ALL SELECT id,name,kind,maker,'financial-reporting?view=review',ARRAY[]::jsonb[] FROM finance_fr_documents WHERE book_id=$1 AND state='PENDING'
    UNION ALL SELECT id,reference,kind,maker,'cycles',ARRAY[input->'dimensions'] FROM finance_cycle_documents WHERE book_id=$1 AND state='PENDING'
    UNION ALL SELECT r.candidate_id,coalesce(p.snapshot->>'reference',r.candidate_id::text),'Journal',r.maker_natural_person_id,'general-ledger?view=approvals',
      ARRAY(SELECT l.dimensions FROM finance_journal_candidate_lines l WHERE l.candidate_id=r.candidate_id)
      FROM finance_approval_requests r JOIN finance_operating_postings p USING(candidate_id)
      WHERE r.book_id=$1 AND r.state='OPEN_INACTIVE' AND r.expires_at>now() AND p.snapshot->>'integrationMaker' IS DISTINCT FROM $2::uuid::text
      AND ((r.maker_natural_person_id<>$2 AND r.maker_subject_id<>$5)
        OR (r.maker_natural_person_id=$2 AND r.maker_subject_id=$5 AND finance_book_allows_self_review(r.book_id,$5,$2)))
      AND NOT (r.beneficiary->>'mode'='REFERENCED' AND r.beneficiary->'naturalPersonIds' ? $2::uuid::text)
      AND p.snapshot->>'apEmployeePerson' IS DISTINCT FROM $2::uuid::text AND p.snapshot->>'apParty' IS DISTINCT FROM ('E:'||$6::text)
      AND NOT EXISTS(SELECT 1 FROM finance_approval_decisions v WHERE v.request_id=r.id AND (v.actor_natural_person_id=$2 OR v.represented_natural_person_id=$2))
      AND EXISTS(SELECT 1 FROM finance_approval_mandates g WHERE g.book_id=r.book_id AND g.subject_id=$5 AND g.natural_person_id=$2
        AND g.currency=r.currency AND g.max_amount>=r.amount AND g.role_code=r.subject#>>'{profile,roleCode}' AND g.state='ENABLED'
        AND (r.maker_natural_person_id<>$2 OR g.delegated_from_id IS NULL)
        AND g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_to IS NULL OR g.valid_to>now()))
    UNION ALL SELECT id,alias||' / '||purpose,'Collection or fiscal channel',maker,'integrations?view=channels',ARRAY[]::jsonb[] FROM finance_exchange_channels WHERE book_id=$1 AND state='PENDING'
    UNION ALL SELECT id,code,'Source registration',maker,'integrations?view=sources',ARRAY[]::jsonb[] FROM finance_exchange_sources WHERE book_id=$1 AND state='PENDING'
    UNION ALL SELECT r.id,s.code||' / '||r.code,'Event mapping',r.maker,'integrations?view=rules',ARRAY[]::jsonb[] FROM finance_exchange_rules r JOIN finance_exchange_sources s ON s.id=r.source_id WHERE s.book_id=$1 AND r.state='PENDING')
    SELECT w.id,w.reference,w.kind,w.route,to_jsonb(dims) dims,
      CASE WHEN control.action IS NOT NULL THEN jsonb_build_object('action',control.action,'day',control.day,'currency',control.currency,
        'amount',control.amount,'branch',control.branch,'maker',w.maker,'source',w.id,'book',$1::uuid) END decision,
      CASE WHEN pl.kind='BUDGET' THEN to_jsonb(pl) END budget
    FROM waiting w LEFT JOIN finance_plan_documents pl ON w.route='budgeting?view=approvals' AND pl.book_id=$1 AND pl.id=w.id
    LEFT JOIN LATERAL (
      SELECT 'AP_'||d.kind action,d.doc_date AS day,d.currency,d.amount::text,d.data#>>'{dimensions,BRANCH}' branch FROM finance_ap_records d WHERE d.id=w.id AND w.route='payables?view=register'
      UNION ALL SELECT 'AR_'||d.kind,d.effective_date,d.currency,d.amount::text,d.data#>>'{dimensions,BRANCH}' FROM finance_ar_documents d WHERE d.id=w.id AND w.route='receivables?view=documents'
      UNION ALL SELECT 'ASSET_'||d.kind,d.effective_date,d.currency,d.plan->>'amount',coalesce(d.plan#>>'{asset,dimensions,BRANCH}',d.input#>>'{dimensions,BRANCH}') FROM finance_fa_documents d WHERE d.id=w.id AND w.route='fixed-assets?view=review-and-history'
      UNION ALL SELECT pl.kind,pl.day,pl.currency,pl.amount::text,pl.branch WHERE pl.id IS NOT NULL
    ) control ON true
    WHERE (w.kind='Journal' OR w.maker<>$2::uuid) AND (CASE WHEN w.kind='Journal' THEN $4::boolean ELSE $3::boolean
      AND EXISTS(SELECT 1 FROM finance_foundation_authorities g WHERE g.book_id=$1 AND g.subject_id=$5 AND g.natural_person_id=$2 AND g.capability='REVIEW'
      AND g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_to IS NULL OR g.valid_to>now())) END) ORDER BY w.kind,w.reference,w.id`,
          [
            b.book_id,
            a.naturalPersonId,
            review,
            journal,
            a.subjectId,
            a.sourceUserId,
          ],
        )
      : [];
  const approvals: {
    id: string;
    reference: string;
    kind: string;
    route: string;
  }[] = [];
  for (const r of pending) {
    const grant = r.kind === 'Journal' ? grants.journal : grants.review;
    if (r.route === 'cycles' && grant) continue;
    const entire =
      (companyQueuesAvailable && !grant) ||
      (r.dims.length > 0 &&
        r.dims.every(
          (d) =>
            d &&
            (!branch || branch.includes(d.BRANCH)) &&
            (!departments || departments.includes(d.DEPARTMENT)) &&
            (!grant || grant.values.includes(d[grant.dimension])),
        ));
    if (r.budget && r.decision) {
      const routes = await budgetApprovalRoutes(m, r.budget, r.decision);
      if (routes.length) {
        let eligible = false;
        for (const route of routes) {
          if (
            route.remaining > 0 &&
            !departments &&
            (!branch || branch.includes(route.key)) &&
            (!grant ||
              (grant.dimension === 'BRANCH' &&
                grant.values.includes(route.key))) &&
            (await canReviewDecision(m, route.subject, a))
          ) {
            eligible = true;
            break;
          }
        }
        if (!eligible) continue;
      } else if (!entire || !(await canReviewDecision(m, r.decision, a)))
        continue;
    } else if (
      !entire ||
      (r.decision &&
        !(await canReviewDecision(
          m,
          r.decision,
          a,
          !r.route.startsWith('budgeting'),
        )))
    )
      continue;
    approvals.push({
      id: r.id,
      reference: r.reference,
      kind: r.kind,
      route: r.route,
    });
  }
  const alerts = await m.query(
    `SELECT id,title label,kind,due::text AS day,state status,'assurance' route,owner_id owner FROM finance_assurance_cases WHERE book_id=$1 AND state NOT IN ('CLOSED','RESOLVED','CANCELLED')
      AND ($6::text[] IS NULL OR branch_id::text=ANY($6)) AND ($7::text[] IS NULL OR department_id::text=ANY($7))
    UNION ALL SELECT id,obligation_reference,'Regulatory obligation',(due_at AT TIME ZONE $3)::date::text,status,'/apps/regulatory',coalesce(assigned_user_id,assigned_role_id) FROM regulatory_obligation_instances WHERE company_id=$2 AND completed_at IS NULL AND waived_at IS NULL AND $4 AND $8
    UNION ALL SELECT id,coalesce(error,'Import requires review'),'Failed import',updated_at::date::text,state,'integrations?view=monitor',maker FROM finance_exchange_batches WHERE book_id=$1 AND state='FAILED' AND $8
    UNION ALL SELECT id,event_type,'Finance event',created_at::date::text,status,'events',NULL::uuid FROM finance_outbox_events WHERE company_id=$2 AND status IN ('BLOCKED','DEAD_LETTER') AND $5 AND $8
    UNION ALL SELECT p.id,p.period_code,'Period close',(p.ends_before-1)::text,'OPEN','period-closing?period='||p.id::text,NULL::uuid
      FROM finance_foundation_periods p
      WHERE p.book_id=$1 AND p.mode='LIVE' AND p.period_kind='REGULAR' AND p.state='OPEN'
        AND p.ends_before<=(statement_timestamp() AT TIME ZONE $3)::date AND $8
        AND finance_cycle_manages_periods(p.book_id)
    ORDER BY day,label`,
    [
      b.book_id,
      b.company_id,
      b.timezone,
      permissions.includes('regulatory-obligations:read'),
      permissions.includes(P.FINANCE_EVENTS_READ),
      branch,
      departments,
      companyQueuesAvailable,
    ],
  );
  return { approvals, alerts, companyQueuesAvailable };
}
