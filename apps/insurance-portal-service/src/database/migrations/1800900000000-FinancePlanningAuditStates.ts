import { MigrationInterface, QueryRunner } from 'typeorm';

export class FinancePlanningAuditStates1800900000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE FUNCTION finance_capture_event_state() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        CASE TG_TABLE_NAME
          WHEN 'finance_ap_events' THEN
            SELECT state INTO STRICT NEW.record_state FROM finance_ap_records WHERE id=NEW.record_id AND book_id=NEW.book_id;
          WHEN 'finance_configuration_events' THEN
            SELECT state INTO STRICT NEW.record_state FROM finance_configuration_releases WHERE id=NEW.release_id AND book_id=NEW.book_id;
          WHEN 'finance_approval_events' THEN
            SELECT state INTO STRICT NEW.record_state FROM finance_approval_requests WHERE id=NEW.request_id AND book_id=NEW.book_id;
        END CASE;
        RETURN NEW;
      END $$;
    `);
    for (const table of [
      'finance_ap_events',
      'finance_configuration_events',
      'finance_approval_events',
    ]) {
      await q.query(`ALTER TABLE ${table} ADD COLUMN record_state text;
        CREATE TRIGGER capture_record_state BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION finance_capture_event_state()`);
    }
    // An acknowledgment supplied with the original filing was received at submission time.
    await q.query(`
      WITH receipts AS (
        UPDATE regulatory_return_submissions s SET status='ACKNOWLEDGED', acknowledged_at=coalesce(s.acknowledged_at,s.submitted_at)
        FROM regulatory_returns r
        WHERE s.regulatory_return_id=r.id AND s.company_id=r.company_id AND s.status='SUBMITTED' AND r.status='SUBMITTED'
        AND coalesce(nullif(btrim(s.acknowledgement_reference),''),nullif(btrim(s.acknowledgement_code),''),nullif(btrim(s.acknowledgement_message),'')) IS NOT NULL
        AND (r.obligation_instance_id IS NULL OR EXISTS (SELECT 1 FROM regulatory_obligation_instances i
          WHERE i.id=r.obligation_instance_id AND i.company_id=r.company_id AND i.active_return_id=r.id AND i.status='SUBMITTED'))
        RETURNING s.regulatory_return_id,s.acknowledged_at
      ), filings AS (
        UPDATE regulatory_returns r SET status='ACKNOWLEDGED'
        FROM (SELECT regulatory_return_id,min(acknowledged_at) AS acknowledged_at FROM receipts GROUP BY regulatory_return_id) s
        WHERE r.id=s.regulatory_return_id RETURNING r.id,r.obligation_instance_id,s.acknowledged_at
      )
      UPDATE regulatory_obligation_instances i SET status='ACKNOWLEDGED',completed_at=coalesce(i.completed_at,f.acknowledged_at)
      FROM filings f WHERE i.id=f.obligation_instance_id AND i.active_return_id=f.id
    `);
  }

  async down(q: QueryRunner) {
    for (const table of [
      'finance_approval_events',
      'finance_configuration_events',
      'finance_ap_events',
    ]) {
      await q.query(
        `DROP TRIGGER capture_record_state ON ${table}; ALTER TABLE ${table} DROP COLUMN record_state`,
      );
    }
    await q.query('DROP FUNCTION finance_capture_event_state()');
  }
}
