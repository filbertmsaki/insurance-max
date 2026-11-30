import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceReportingCorrections1800600000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE finance_fr_documents DROP CONSTRAINT finance_fr_documents_kind_check,
      ADD CONSTRAINT finance_fr_documents_kind_check CHECK(kind IN ('MAPPING','PACK','GROUP','SHARE','TEMPLATE','SCHEDULE_INPUT'));
      ALTER TABLE finance_fr_deliveries DROP CONSTRAINT finance_fr_deliveries_schedule_id_period_start_recipient_key,
      ADD CONSTRAINT finance_fr_delivery_version UNIQUE(schedule_id,report_id,recipient);
      CREATE INDEX finance_fr_releases ON finance_fr_documents(book_id,kind,starts,ends,version) WHERE state='APPROVED';`);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_fr_documents WHERE kind='SCHEDULE_INPUT') OR
      EXISTS(SELECT 1 FROM finance_fr_deliveries GROUP BY schedule_id,period_start,recipient HAVING count(*)>1)
      THEN RAISE EXCEPTION 'Archive versioned deliveries and schedule inputs before rollback.'; END IF; END $$;
      DROP INDEX finance_fr_releases;
      ALTER TABLE finance_fr_deliveries DROP CONSTRAINT finance_fr_delivery_version, ADD UNIQUE(schedule_id,period_start,recipient);
      ALTER TABLE finance_fr_documents DROP CONSTRAINT finance_fr_documents_kind_check,
      ADD CONSTRAINT finance_fr_documents_kind_check CHECK(kind IN ('MAPPING','PACK','GROUP','SHARE','TEMPLATE'));`);
  }
}
