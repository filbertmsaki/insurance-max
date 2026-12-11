import type { SelectQueryBuilder } from 'typeorm';
import type { FinanceRecordAccess } from '../../common/finance-record-access';
import type { FinanceJournalEntry } from './entities/finance-journal-entry.entity';

export function restrictHistoricalJournals(
  query: SelectQueryBuilder<FinanceJournalEntry>,
  access: FinanceRecordAccess,
): void {
  if (access.kind === 'OWNER') {
    query.andWhere('journal.posted_by = :journalPoster', {
      journalPoster: access.userId,
    });
  } else if (access.kind === 'DIMENSION') {
    query.andWhere(
      `EXISTS (SELECT 1 FROM finance_journal_lines line WHERE line.journal_entry_id=journal.id)
       AND NOT EXISTS (
         SELECT 1 FROM finance_journal_lines line WHERE line.journal_entry_id=journal.id
           AND NOT coalesce((line.dimensions->>:journalDimension)=ANY(CAST(:journalScopeIds AS text[])),false)
       )`,
      { journalDimension: access.name, journalScopeIds: access.ids },
    );
  }
}

export function canReadHistoricalJournal(
  journal: FinanceJournalEntry,
  access: FinanceRecordAccess,
): boolean {
  if (access.kind === 'COMPANY') return true;
  if (access.kind === 'OWNER') return journal.posted_by === access.userId;
  return (
    Array.isArray(journal.lines) &&
    journal.lines.length > 0 &&
    journal.lines.every((line) =>
      access.ids.includes(line.dimensions?.[access.name] ?? ''),
    )
  );
}
