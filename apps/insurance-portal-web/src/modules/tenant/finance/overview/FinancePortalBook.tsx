import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/PageHeader';
import { Alert } from '@/components/ui/alert';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage } from '@/lib/api-error';
import {
  FinanceBookWorkspace,
  FinanceBookEmpty,
} from '../FinanceBookNavigation';
import { foundationReadApi, type FoundationScope } from '../foundation/api';

export function FinancePortalBook({
  title,
  children,
}: {
  title: string;
  children: (
    scope: FoundationScope,
    identity: string,
    permissions: string[],
  ) => ReactNode;
}) {
  const { user, authorizationContext: a } = useAuthStore();
  const active =
    !!user &&
    user.scope === 'company' &&
    a?.scope === 'company' &&
    a.companyId === user.companyId &&
    a.userId === user.id &&
    a.companyMembershipId === user.companyMembershipId;
  const identity = [
    a?.companyId,
    a?.userId,
    a?.sessionId,
    a?.authorizationVersion,
  ].join('/');
  const books = useQuery({
    queryKey: ['finance-portal-books', identity],
    enabled: active,
    queryFn: ({ signal }) => foundationReadApi.scopes(signal),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={title} />
      {books.error && (
        <Alert variant="destructive">{getApiErrorMessage(books.error)}</Alert>
      )}
      {active && books.isLoading && (
        <div role="status" aria-label="Loading accounting books">
          <Skeleton className="h-11 w-full max-w-sm" />
        </div>
      )}
      {active &&
        books.data &&
        (books.data.length ? (
          <FinanceBookWorkspace books={books.data}>
            {(s) => children(s, identity, a!.permissions)}
          </FinanceBookWorkspace>
        ) : (
          <FinanceBookEmpty />
        ))}
    </div>
  );
}

export function formatMoney(value: string) {
  const [whole, fraction = ''] = String(value).split('.');
  const digits = fraction.replace(/0+$/, '');
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (digits ? '.' + digits : '')
  );
}
export function DataTable({
  headers,
  rows,
  empty = 'No records for this selection.',
}: {
  headers: string[];
  rows: ReactNode[][];
  empty?: string;
}) {
  return rows.length ? (
    <div className="overflow-hidden rounded-md border border-slate-200">
      <Table>
        <TableHeader>
          <TableRow>
            {headers.map((h) => (
              <TableHead key={h}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, i) => (
            <TableRow key={i}>
              {r.map((v, j) => (
                <TableCell key={j}>{v ?? '—'}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  ) : (
    <p className="rounded-md border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-500">
      {empty}
    </p>
  );
}
