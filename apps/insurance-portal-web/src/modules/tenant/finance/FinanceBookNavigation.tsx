import type { ReactNode } from 'react';
import type { FoundationScope } from './foundation/api';
import { Field } from './journals/GlFields';
import { useFinanceBook } from './use-finance-view';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/shared/ContentStates';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';

export function FinanceBookEmpty() {
  const permissions = useAuthStore((s) => s.authorizationContext?.permissions);
  const canSetUp = permissions?.includes('finance-foundation:release');
  return (
    <Card>
      <EmptyState
        title="No accounting book is available for this company."
        description={
          canSetUp
            ? undefined
            : 'Ask your company finance administrator to set up a book or grant you access.'
        }
        action={
          canSetUp ? (
            <Button asChild>
              <Link to="/apps/finance/setup">Set up the first accounting book</Link>
            </Button>
          ) : undefined
        }
      />
    </Card>
  );
}

export function FinanceBookWorkspace({
  books,
  children,
}: {
  books: FoundationScope[];
  children: (scope: FoundationScope) => ReactNode;
}) {
  const { selected, selectBook } = useFinanceBook(books);
  return (
    <div className="space-y-5">
      <div className="max-w-sm">
        <Field
        label="Accounting book"
        value={selected?.bookId ?? ''}
        change={selectBook}
        emptyOptionLabel="Select an authorized book"
        options={books.map((book) => ({
          value: book.bookId,
          label: book.entity_code + ' / ' + book.book_code,
        }))}
        />
      </div>
      {selected ? (
        children(selected)
      ) : (
        <p role="status" className="text-sm text-slate-600">
          The linked book is unavailable. Select an authorized accounting book
          to continue.
        </p>
      )}
    </div>
  );
}
