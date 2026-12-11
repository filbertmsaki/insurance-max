import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

type ArchiveScope = {
  companyId: string;
  tenantId: string;
  legalEntityId: string;
  bookId: string;
};

export async function historicalJournalArchiveStatus(
  manager: EntityManager,
  scope: ArchiveScope,
) {
  const [opening]: { id: string; hash: string; date: string }[] =
    await manager.query(
      `SELECT s.opening_id AS id,s.opening_hash AS hash,s.opening_date::text AS date
       FROM finance_effective_book_settings s
       WHERE s.company_id=$1 AND s.tenant_id=$2 AND s.legal_entity_id=$3 AND s.book_id=$4
         AND s.book_role='PRIMARY' AND s.ledger_enabled AND s.opening_id IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM finance_foundation_decisions d
           WHERE d.document_id=s.opening_id AND d.subject_hash=s.opening_hash AND d.state='REVIEWED'
         )`,
      [scope.companyId, scope.tenantId, scope.legalEntityId, scope.bookId],
    );
  if (!opening) return null;
  const [totals]: {
    remaining: number;
    archived: number;
    requiresReview: number;
  }[] = await manager.query(
    `SELECT
       (SELECT count(*)::int FROM finance_historical_journal_archive
        WHERE company_id=$1 AND book_id=$2) AS archived,
       count(*) FILTER (WHERE a.original_id IS NULL AND j.journal_date<$3 AND s.writer='HISTORICAL')::int AS remaining,
       count(*) FILTER (WHERE a.original_id IS NULL AND
         (j.journal_date>=$3 OR s.writer IS DISTINCT FROM 'HISTORICAL'))::int AS "requiresReview"
     FROM finance_journal_entries j
     LEFT JOIN finance_journal_source_ownership s USING (company_id,source_type,source_event_id)
     LEFT JOIN finance_historical_journal_archive a ON a.original_id=j.id
     WHERE j.company_id=$1`,
    [scope.companyId, scope.bookId, opening.date],
  );
  return { opening, ...totals };
}

export async function archiveHistoricalJournalBatch(
  manager: EntityManager,
  scope: ArchiveScope,
  input: {
    openingId: string;
    openingHash: string;
    reason: string;
    actorId: string;
    authorityId: string;
  },
) {
  const preview = await historicalJournalArchiveStatus(manager, scope);
  if (
    preview?.opening.id !== input.openingId ||
    preview.opening.hash !== input.openingHash
  )
    throw new ConflictException(
      'The reviewed opening balances have changed. Refresh them before archiving historical journals.',
    );

  const archived: { original_id: string }[] = await manager.query(
    `WITH batch AS (
       SELECT j.* FROM finance_journal_entries j
       JOIN finance_journal_source_ownership s USING (company_id,source_type,source_event_id)
       WHERE j.company_id=$1 AND j.journal_date<$3 AND s.writer='HISTORICAL'
         AND NOT EXISTS (SELECT 1 FROM finance_historical_journal_archive a WHERE a.original_id=j.id)
       ORDER BY j.journal_date,j.id LIMIT 500
     )
     INSERT INTO finance_historical_journal_archive(
       original_id,company_id,book_id,opening_id,opening_hash,accounting_date,
       entry_hash,journal,archived_by,archive_authority_id,archive_reason
     )
     SELECT j.id,j.company_id,$2,$4,$5,j.journal_date,j.entry_hash,
       to_jsonb(j) || jsonb_build_object('lines',(
         SELECT coalesce(jsonb_agg(
           to_jsonb(l) || jsonb_build_object(
             'debit',l.debit::text,'credit',l.credit::text,
             'account_code',account.account_code,'account_name',account.account_name,'account_type',account.account_type
           )
           ORDER BY l.created_at,l.id
         ),'[]'::jsonb)
         FROM finance_journal_lines l
         LEFT JOIN finance_accounts account ON account.id=l.account_id AND account.company_id=j.company_id
         WHERE l.journal_entry_id=j.id
       )),
       $6,$7,$8
     FROM batch j
     ON CONFLICT (original_id) DO NOTHING
     RETURNING original_id`,
    [
      scope.companyId,
      scope.bookId,
      preview.opening.date,
      input.openingId,
      input.openingHash,
      input.actorId,
      input.authorityId,
      input.reason,
    ],
  );
  return {
    archivedThisBatch: archived.length,
    remaining: preview.remaining - archived.length,
  };
}
