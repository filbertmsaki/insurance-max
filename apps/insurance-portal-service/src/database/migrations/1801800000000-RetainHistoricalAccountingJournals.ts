import type { MigrationInterface, QueryRunner } from 'typeorm';

export class RetainHistoricalAccountingJournals1801800000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE finance_historical_journal_archive (
        original_id uuid PRIMARY KEY,
        company_id uuid NOT NULL REFERENCES companies(id),
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        opening_id uuid NOT NULL REFERENCES finance_foundation_documents(id),
        opening_hash text NOT NULL,
        accounting_date date NOT NULL,
        entry_hash text NOT NULL,
        journal jsonb NOT NULL,
        archived_by uuid NOT NULL,
        archive_authority_id uuid NOT NULL REFERENCES finance_foundation_authorities(id),
        archive_reason text NOT NULL CHECK (btrim(archive_reason)<>'' AND length(archive_reason)<=2000),
        archived_at timestamptz NOT NULL DEFAULT statement_timestamp()
      );
      CREATE INDEX finance_historical_journal_archive_book
        ON finance_historical_journal_archive(company_id,book_id,accounting_date,original_id);
      CREATE TRIGGER finance_historical_journal_archive_immutable
        BEFORE UPDATE OR DELETE ON finance_historical_journal_archive
        FOR EACH ROW EXECUTE FUNCTION finance_foundation_immutable();
      CREATE TRIGGER finance_historical_journal_archive_preserved
        BEFORE TRUNCATE ON finance_historical_journal_archive
        FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    const [archive] = await q.query(
      'SELECT EXISTS (SELECT 1 FROM finance_historical_journal_archive) AS retained',
    );
    if (archive.retained)
      throw new Error(
        'Preserve the archived accounting journals before reverting this migration.',
      );
    await q.query('DROP TABLE finance_historical_journal_archive');
  }
}
