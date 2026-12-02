import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/components/shared/PageHeader';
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
    <main className="space-y-5">
      <PageHeader title={title} />
      {books.error && <p role="alert">{getApiErrorMessage(books.error)}</p>}
      {active && books.isLoading && (
        <p role="status">Loading accounting books…</p>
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
    </main>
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
    <div className="overflow-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h} className="border-b px-3 py-2 font-medium">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (
                <td key={j} className="border-b px-3 py-2">
                  {v ?? '—'}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="text-sm text-muted-foreground">{empty}</p>
  );
}
