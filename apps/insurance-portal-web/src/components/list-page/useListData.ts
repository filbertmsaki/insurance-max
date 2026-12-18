import { useCallback, useMemo, useState } from 'react';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
  type QueryKey,
} from '@tanstack/react-query';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import type { ListQuery, ListResult } from './types';
import type { ListState } from './useListState';

export function toListQuery(state: ListState): ListQuery {
  return {
    page: state.page,
    limit: state.limit,
    search: state.search || undefined,
    sortBy: state.sortBy,
    sortOrder: state.sortOrder,
    view: state.view || undefined,
    type: state.type || undefined,
    filters: state.filters,
  };
}

function listPageKey(
  queryKey: QueryKey,
  userId: string | null,
  companyId: string | null,
  listQuery: ListQuery,
) {
  return [...queryKey, 'list-page', { userId, companyId }, listQuery];
}

/**
 * Result count and summary-chip counts for filters not applied yet (a filter
 * panel's draft). It is the first page the list would load after Apply, in
 * the same cache, so applying an unchanged draft shows its rows at once.
 */
export function useListPreview<T>({
  queryKey,
  state,
  fetchRows,
}: {
  queryKey: QueryKey;
  state: ListState;
  fetchRows: (query: ListQuery, signal: AbortSignal) => Promise<ListResult<T>>;
}) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const companyId = useAuthStore((s) => s.company?.id ?? null);
  const listQuery = toListQuery({ ...state, page: 1 });
  const query = useQuery({
    queryKey: listPageKey(queryKey, userId, companyId, listQuery),
    queryFn: ({ signal }) => fetchRows(listQuery, signal),
    placeholderData: keepPreviousData,
  });
  return {
    total: query.data?.total,
    summary: query.data?.summary,
    /** Counts shown belong to an earlier draft (or none yet). */
    stale: query.isPending || query.isPlaceholderData,
  };
}

/**
 * One data source for every layout. The cache key includes the active user
 * and company (as `useServerTable` does), so one user's rows are never shown
 * to another. Phones accumulate pages for "Load more"; tablet and desktop
 * show one page at a time from the same query.
 */
export function useListData<T>({
  queryKey,
  state,
  fetchRows,
  rowId,
}: {
  queryKey: QueryKey;
  state: ListState;
  fetchRows: (query: ListQuery, signal: AbortSignal) => Promise<ListResult<T>>;
  rowId: (row: T) => string;
}) {
  const queryClient = useQueryClient();
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const companyId = useAuthStore((s) => s.company?.id ?? null);
  const listQuery = toListQuery(state);
  const fullKey = listPageKey(queryKey, userId, companyId, listQuery);

  const query = useQuery({
    queryKey: fullKey,
    queryFn: ({ signal }) => fetchRows(listQuery, signal),
    placeholderData: keepPreviousData,
  });

  // Phone "Load more": rows from earlier pages of the same search/filters.
  const filterSignature = JSON.stringify({
    queryKey,
    userId,
    companyId,
    query: { ...listQuery, page: 0 },
  });
  const [earlier, setEarlier] = useState<{ signature: string; rows: T[] }>({
    signature: filterSignature,
    rows: [],
  });
  const earlierRows = useMemo(
    () => (earlier.signature === filterSignature ? earlier.rows : []),
    [earlier, filterSignature],
  );

  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);
  const total = query.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / state.limit));

  const updateRow = useCallback(
    (id: string, patch: Partial<T>) => {
      queryClient.setQueriesData<ListResult<T>>(
        { queryKey: [...queryKey, 'list-page'] },
        (data) =>
          data && {
            ...data,
            rows: data.rows.map((row) =>
              rowId(row) === id ? { ...row, ...patch } : row,
            ),
          },
      );
      setEarlier((current) => ({
        ...current,
        rows: current.rows.map((row) =>
          rowId(row) === id ? { ...row, ...patch } : row,
        ),
      }));
    },
    [queryClient, queryKey, rowId],
  );

  /** Keeps the current rows and moves to the next page (phone list). */
  const loadMore = useCallback(
    (setPage: (page: number) => void) => {
      if (
        query.isFetching ||
        query.isPlaceholderData ||
        state.page >= totalPages
      )
        return;
      setEarlier({
        signature: filterSignature,
        rows: [...earlierRows, ...rows],
      });
      setPage(state.page + 1);
    },
    [
      earlierRows,
      filterSignature,
      rows,
      state.page,
      query.isFetching,
      query.isPlaceholderData,
      totalPages,
    ],
  );

  return {
    query,
    rows,
    /** Phone list: every loaded page so far. */
    accumulatedRows: query.isPlaceholderData
      ? earlierRows
      : [...earlierRows, ...rows],
    total,
    totalPages,
    summary: query.data?.summary,
    loading:
      query.isLoading || (query.isPlaceholderData && earlierRows.length === 0),
    fetching: query.isFetching,
    error: query.isError,
    refresh: () => query.refetch(),
    updateRow,
    loadMore,
  };
}
