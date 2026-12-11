import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import type { FoundationScope } from '../foundation/api';
import { setupApi } from './api';

export function HistoricalJournalArchive({
  scope,
  identity,
}: {
  scope: FoundationScope;
  identity: string[];
}) {
  const client = useQueryClient();
  const key = ['historical-journal-archive', ...identity, scope.bookId];
  const [reason, setReason] = useState('');
  const status = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => setupApi.historicalJournalArchive(scope, signal),
    retry: false,
  });
  const archive = useMutation({
    mutationFn: (opening: { id: string; hash: string }) =>
      setupApi.archiveHistoricalJournals(scope, opening, reason.trim()),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  const book = status.data;
  return (
    <section
      aria-labelledby="journal-archive-heading"
      className="finance-form-surface space-y-3"
    >
      <h2 id="journal-archive-heading" className="text-lg font-semibold">
        Historical journal archive
      </h2>
      {status.isPending && <p role="status">Checking historical journals…</p>}
      {status.isError && <p role="alert">{getApiErrorMessage(status.error)}</p>}
      {book === null && (
        <p>Enable the reviewed primary book to locate its cutover opening.</p>
      )}
      {book && (
        <>
          <p>
            Opening date {book.opening.date}. {book.archived} archived,{' '}
            {book.remaining} ready to archive.
          </p>
          {book.requiresReview > 0 && (
            <p>
              {book.requiresReview} entries need reconciliation because they are
              dated on or after cutover or share a source event with the current
              ledger.
            </p>
          )}
          {book.remaining > 0 && (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                if (reason.trim()) archive.mutate(book.opening);
              }}
            >
              <label className="finance-field">
                Reason for archiving
                <Textarea
                  value={reason}
                  maxLength={2000}
                  required
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <Button
                type="submit"
                disabled={archive.isPending || !reason.trim()}
              >
                Archive historical journals
              </Button>
            </form>
          )}
          {archive.isSuccess && (
            <p role="status">
              Archived {archive.data.archivedThisBatch} journals in this batch.
            </p>
          )}
          {archive.isError && (
            <p role="alert">{getApiErrorMessage(archive.error)}</p>
          )}
        </>
      )}
    </section>
  );
}
