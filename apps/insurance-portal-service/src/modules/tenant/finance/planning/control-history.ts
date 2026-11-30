import type { EntityManager } from 'typeorm';

export async function controlHistory(m: EntityManager, book: string) {
  return m.query(
    `WITH ap_changes AS (
      SELECT e.*,coalesce(e.record_state,CASE
        WHEN e.action='SUBMIT' THEN 'PENDING'
        WHEN e.action IN ('APPROVED','IMPORT_OPENING') THEN 'APPROVED'
        WHEN e.action='REJECTED' THEN 'REJECTED'
        WHEN e.action IN ('CANCEL','VOID_PURCHASE','VOID_OPENING') THEN 'CANCELLED' END) changed_state
      FROM finance_ap_events e WHERE e.book_id=$1
    ), ap_groups AS (
      SELECT e.*,count(changed_state) OVER(PARTITION BY record_id ORDER BY id) state_group FROM ap_changes e
    ), ap_states AS (
      SELECT e.*,max(changed_state) OVER(PARTITION BY record_id,state_group) state_after FROM ap_groups e
    ), review_states AS (
      SELECT e.*,coalesce(record_state,CASE WHEN action IN ('REQUESTED_INACTIVE','APPROVED_INACTIVE') THEN 'OPEN_INACTIVE' ELSE action END) state_after
      FROM finance_approval_events e WHERE e.book_id=$1
    ), config_states AS (
      SELECT e.*,coalesce(record_state,CASE WHEN action='CREATED' THEN 'DRAFT' ELSE action END) state_after
      FROM finance_configuration_events e WHERE e.book_id=$1
    ), history AS (
    SELECT 'AUD-'||lpad(e.seq::text,greatest(6,length(e.seq::text)),'0') event_id,e.source,e.kind,e.action,e.previous,e.next_state,coalesce(e.actor,a.actor_subject_id) actor,coalesce(e.person,a.actor_natural_person_id) person,e.role_code,e.amount,e.currency,e.reason,e.evidence,e.created_at
      FROM finance_control_events e LEFT JOIN finance_foundation_journal_audits a ON e.role_code='POSTER' AND a.book_id=e.book_id AND a.journal_id::text=e.evidence->>'journal' WHERE e.book_id=$1
    UNION ALL SELECT 'POL-'||e.id::text,e.policy_id,'CONFIG_POLICY',e.action,e.from_state,e.to_state,e.actor_subject_id,e.actor_natural_person_id,NULL,NULL,NULL,e.reason,
      jsonb_build_object('hash',e.event_hash),e.recorded_at FROM finance_policy_events e WHERE e.book_id=$1
    UNION ALL SELECT 'SET-'||e.id::text,e.version_id,'CONFIG_SETUP',e.action,e.from_state,e.to_state,e.actor_subject_id,e.actor_natural_person_id,NULL,NULL,NULL,e.reason,
      jsonb_build_object('hash',e.event_hash),e.created_at FROM finance_setup_events e WHERE e.book_id=$1
    UNION ALL SELECT 'REV-'||e.id::text,r.candidate_id,'GL_APPROVAL',e.action,lag(e.state_after) OVER(PARTITION BY r.id ORDER BY e.occurred_at,e.id),e.state_after,
      e.actor_subject_id,e.actor_natural_person_id,r.subject#>>'{profile,roleCode}',r.amount,r.currency,e.reason,jsonb_build_object('request',r.id,'decision',e.decision_id),e.occurred_at
      FROM review_states e JOIN finance_approval_requests r ON r.id=e.request_id WHERE e.book_id=$1
    UNION ALL SELECT 'PER-'||e.id::text,e.period_id,'CONFIG_PERIOD',e.state,lag(e.state) OVER(PARTITION BY e.period_id ORDER BY e.revision),e.state,e.actor_subject_id,e.actor_natural_person_id,NULL,NULL,NULL,e.reason,jsonb_build_object('hash',e.evidence_hash),e.recorded_at FROM finance_foundation_period_events e WHERE e.book_id=$1
    UNION ALL SELECT 'AP-'||e.id::text,r.id,'AP_'||r.kind,e.action,
      lag(e.state_after) OVER(PARTITION BY r.id ORDER BY e.id),e.state_after,e.actor,NULL::uuid,
      CASE WHEN e.action IN ('APPROVED','REJECTED') THEN 'REVIEWER' WHEN e.action='SUBMIT_GL' THEN 'POSTING_REQUEST' ELSE 'PREPARER' END,
      r.amount,r.currency,e.reason,coalesce(e.evidence,r.data->'evidence'),e.at
      FROM ap_states e JOIN finance_ap_records r ON r.id=e.record_id WHERE e.book_id=$1
    UNION ALL SELECT 'CFG-'||e.id::text,e.release_id,'CONFIG_'||r.kind,e.action,lag(e.state_after) OVER(PARTITION BY e.release_id ORDER BY e.occurred_at,e.id),
      e.state_after,e.actor_subject_id,e.actor_natural_person_id,NULL,NULL,NULL,e.reason,e.details,e.occurred_at
      FROM config_states e JOIN finance_configuration_releases r ON r.id=e.release_id WHERE e.book_id=$1
    UNION ALL SELECT 'GL-'||a.id::text,j.id,'GL_JOURNAL','POST','APPROVED','POSTED',a.actor_subject_id,a.actor_natural_person_id,'POSTER',
      (SELECT sum(l.functional_debit) FROM finance_foundation_lines l WHERE l.journal_id=j.id),j.functional_currency,
      a.reason,jsonb_build_object('journal',j.id,'number',j.journal_no),j.created_at FROM finance_foundation_journals j
      JOIN finance_foundation_journal_audits a ON a.journal_id=j.id WHERE j.book_id=$1 AND j.mode='LIVE'
    ), refs AS (
      SELECT id,reference FROM finance_ap_records WHERE book_id=$1
      UNION ALL SELECT id,reference FROM finance_ar_documents WHERE book_id=$1
      UNION ALL SELECT id,reference FROM finance_fa_documents WHERE book_id=$1
      UNION ALL SELECT id,reference FROM finance_cb_documents WHERE book_id=$1
      UNION ALL SELECT id,name FROM finance_fr_documents WHERE book_id=$1
      UNION ALL SELECT id,title FROM finance_plan_documents WHERE book_id=$1
      UNION ALL SELECT id,reference FROM finance_assurance_cases WHERE book_id=$1
      UNION ALL SELECT id,policy_code||' v'||version FROM finance_policy_versions WHERE book_id=$1
      UNION ALL SELECT id,step||' v'||version FROM finance_setup_versions WHERE book_id=$1
      UNION ALL SELECT id,configuration_key||' v'||version FROM finance_configuration_releases WHERE book_id=$1
      UNION ALL SELECT id,period_code FROM finance_foundation_periods WHERE book_id=$1
      UNION ALL SELECT j.id,concat_ws(' / ',j.journal_no,p.snapshot->>'reference') FROM finance_foundation_journals j
        LEFT JOIN finance_operating_postings p ON p.candidate_id=j.candidate_id WHERE j.book_id=$1
      UNION ALL SELECT c.id,coalesce(p.snapshot->>'reference',c.payload->>'economicComponent') FROM finance_journal_candidates c
        LEFT JOIN finance_operating_postings p ON p.candidate_id=c.id WHERE c.book_id=$1
    ) SELECT h.*,coalesce(r.reference,h.evidence->>'reference',h.evidence->>'number') reference,
      coalesce(nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),u.email,
        CASE WHEN h.role_code='SCHEDULED_MONITOR' THEN 'Scheduled monitoring' END) actor_name
      FROM history h LEFT JOIN refs r ON r.id=h.source
      LEFT JOIN LATERAL (SELECT i.source_user_id FROM finance_foundation_identity_bindings i
        WHERE i.book_id=$1 AND (i.subject_id=h.actor OR i.natural_person_id=h.person OR i.natural_person_id=h.actor)
        AND i.valid_from<=h.created_at ORDER BY (i.subject_id=h.actor) DESC NULLS LAST,i.valid_from DESC,i.id LIMIT 1) identity_at_event ON true
      LEFT JOIN users u ON u.id=coalesce(identity_at_event.source_user_id,h.actor)
        AND EXISTS(SELECT 1 FROM company_users cu JOIN finance_operating_setups b ON b.company_id=cu.company_id WHERE b.book_id=$1 AND cu.user_id=u.id)
      ORDER BY h.created_at DESC,h.event_id`,
    [book],
  );
}
