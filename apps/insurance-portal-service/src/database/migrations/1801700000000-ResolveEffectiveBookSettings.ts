import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ResolveEffectiveBookSettings1801700000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE VIEW finance_effective_book_settings AS
      SELECT a.id,a.company_id,a.tenant_id,a.legal_entity_id,a.book_id,a.book_role,a.starts_on,a.ends_before,
        a.timezone,a.setup_id,a.release_id,a.controls,
        r.subject_hash AS release_hash,ctx.id AS context_id,ctx.subject_hash AS context_hash,ctx.payload AS context,
        opening.id AS opening_id,opening.subject_hash AS opening_hash,(opening.payload->>'date')::date AS opening_date,
        coalesce(f.action='ENABLE' AND f.release_id=a.release_id,false) AS ledger_enabled,
        coalesce(g.action='ENABLE' AND g.release_id=a.release_id,false) AS source_posting_enabled,
        g.action IS NOT NULL AND (g.action<>'ENABLE' OR g.release_id<>a.release_id) AS source_posting_paused,
        (statement_timestamp() AT TIME ZONE a.timezone)::date AS local_date
      FROM finance_operating_setups a
      JOIN finance_foundation_documents r ON r.id=a.release_id AND r.book_id=a.book_id
      JOIN finance_foundation_documents ctx ON ctx.id=r.parent_id AND ctx.book_id=a.book_id
      LEFT JOIN finance_foundation_documents opening ON opening.id::text=r.payload->>'openingId'
        AND opening.book_id=a.book_id AND opening.kind='OPENING' AND opening.mode='LIVE'
      LEFT JOIN LATERAL (
        SELECT action,release_id FROM finance_foundation_deployments
        WHERE book_id=a.book_id ORDER BY sequence DESC LIMIT 1
      ) f ON true
      LEFT JOIN LATERAL (
        SELECT action,release_id FROM finance_gl_deployments
        WHERE book_id=a.book_id AND company_id=a.company_id ORDER BY sequence DESC LIMIT 1
      ) g ON true
      WHERE a.withdrawn_at IS NULL;
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query('DROP VIEW finance_effective_book_settings');
  }
}
