import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PreserveJournalSourceOwnership1801600000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      LOCK TABLE finance_journal_entries, finance_operating_postings
        IN SHARE ROW EXCLUSIVE MODE;
      CREATE TABLE finance_journal_source_ownership (
        company_id uuid NOT NULL REFERENCES companies(id),
        source_type text NOT NULL,
        source_event_id text NOT NULL,
        writer text NOT NULL CHECK (writer IN ('HISTORICAL', 'LEDGER', 'RECONCILIATION_REQUIRED')),
        PRIMARY KEY (company_id, source_type, source_event_id)
      );
      INSERT INTO finance_journal_source_ownership(company_id, source_type, source_event_id, writer)
      SELECT company_id, source_type, source_event_id,
        CASE WHEN count(DISTINCT writer) > 1 THEN 'RECONCILIATION_REQUIRED' ELSE min(writer) END
      FROM (
        SELECT company_id,source_type,source_event_id,'HISTORICAL' AS writer FROM finance_journal_entries
        UNION ALL
        SELECT company_id,source_type,source_event_id,'LEDGER' AS writer FROM finance_operating_postings
      ) sources
      GROUP BY company_id,source_type,source_event_id;

      CREATE FUNCTION finance_reserve_journal_source() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE
        writer_name text := TG_ARGV[0];
        claimed text;
      BEGIN
        INSERT INTO finance_journal_source_ownership AS source(company_id,source_type,source_event_id,writer)
        VALUES (NEW.company_id,NEW.source_type,NEW.source_event_id,writer_name)
        ON CONFLICT (company_id,source_type,source_event_id)
        DO UPDATE SET writer=source.writer WHERE source.writer=EXCLUDED.writer
        RETURNING writer INTO claimed;
        IF claimed IS NULL THEN
          RAISE EXCEPTION USING ERRCODE='23505',CONSTRAINT='finance_journal_source_ownership_pkey',
            MESSAGE='This accounting event already belongs to another ledger entry. Reconcile the existing entry before posting.';
        END IF;
        IF writer_name='HISTORICAL' AND TG_TABLE_NAME='finance_journal_entries' THEN
          IF EXISTS (
            SELECT 1 FROM finance_operating_setups a
            JOIN LATERAL (
              SELECT release_id FROM finance_gl_deployments
              WHERE company_id=a.company_id AND book_id=a.book_id ORDER BY sequence DESC LIMIT 1
            ) d ON d.release_id=a.release_id
            WHERE a.company_id=NEW.company_id AND a.book_role='PRIMARY' AND a.withdrawn_at IS NULL
              AND NEW.journal_date>=a.starts_on
          ) THEN
            RAISE EXCEPTION USING ERRCODE='23514',
              MESSAGE='Record new accounting entries through the company’s reviewed ledger.';
          END IF;
        END IF;
        RETURN NEW;
      END $$;

      CREATE TRIGGER finance_claim_historical_journal_source BEFORE INSERT ON finance_journal_entries
        FOR EACH ROW EXECUTE FUNCTION finance_reserve_journal_source('HISTORICAL');
      CREATE TRIGGER finance_claim_operating_journal_source BEFORE INSERT ON finance_operating_postings
        FOR EACH ROW EXECUTE FUNCTION finance_reserve_journal_source('LEDGER');

      CREATE VIEW finance_journal_source_trace AS
      SELECT s.company_id,s.source_type,s.source_event_id,s.writer,
        old.id AS historical_journal_id,old.source_id AS historical_source_id,
        old.journal_date AS historical_accounting_date,old.entry_hash AS historical_hash,
        p.book_id,p.source_id AS ledger_source_id,p.candidate_id,
        p.snapshot_hash AS ledger_source_hash,j.id AS posted_journal_id
      FROM finance_journal_source_ownership s
      LEFT JOIN finance_journal_entries old USING (company_id,source_type,source_event_id)
      LEFT JOIN finance_operating_postings p ON p.company_id=s.company_id
        AND p.source_type=s.source_type AND p.source_event_id=s.source_event_id
      LEFT JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.mode='LIVE';
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`
      DROP VIEW finance_journal_source_trace;
      DROP TRIGGER finance_claim_operating_journal_source ON finance_operating_postings;
      DROP TRIGGER finance_claim_historical_journal_source ON finance_journal_entries;
      DROP FUNCTION finance_reserve_journal_source();
      DROP TABLE finance_journal_source_ownership;
    `);
  }
}
