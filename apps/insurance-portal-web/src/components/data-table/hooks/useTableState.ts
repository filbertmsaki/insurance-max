import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { SortOrder } from '@/types';

export const TABLE_PAGE_SIZES = [10, 20, 50, 100] as const;
const MAX_PAGE_SIZE = 100;

export interface TableStateOptions<F extends string = string> {
  /** Module-specific filter keys tracked alongside page/search/sort. */
  filterKeys?: readonly F[];
  defaultSortBy?: string;
  defaultSortOrder?: SortOrder;
  defaultLimit?: number;
  /** Filter values applied on first render (e.g. a tab's preset status). */
  initialFilters?: Partial<Record<F, string>>;
  /**
   * Keep applied filters in the address bar (default true when there are
   * filter keys), so refresh, Back and shared links keep them. Turn off for
   * tables inside another record's page.
   */
  urlFilters?: boolean;
  /**
   * Prefix for this table's query params when one page shows several
   * filtered tables, e.g. "invoice_" → `?invoice_status=PAID`.
   */
  urlParamPrefix?: string;
}

export interface TableQueryParams<F extends string = string> {
  page: number;
  limit: number;
  search?: string;
  sortBy?: string;
  sortOrder?: SortOrder;
  filters: Partial<Record<F, string>>;
}

interface InternalState {
  page: number;
  limit: number;
  search: string;
  sortBy?: string;
  sortOrder: SortOrder;
  filters: Record<string, string>;
}

function clampLimit(value: number) {
  return Math.min(Math.max(Math.floor(value) || 1, 1), MAX_PAGE_SIZE);
}

const MAX_URL_VALUE = 200;

/** This table's filter values in a query string (keys it doesn't own are ignored). */
function readUrlFilters(
  search: string,
  keys: readonly string[],
  prefix: string,
): Record<string, string> {
  const params = new URLSearchParams(search);
  const filters: Record<string, string> = {};
  for (const key of keys) {
    const value = params.get(prefix + key)?.trim();
    if (value && value.length <= MAX_URL_VALUE) filters[key] = value;
  }
  return filters;
}

/** The query string with this table's filter params replaced. */
function withUrlFilters(
  search: string,
  keys: readonly string[],
  prefix: string,
  filters: Record<string, string>,
) {
  const params = new URLSearchParams(search);
  for (const key of keys) {
    if (filters[key]) params.set(prefix + key, filters[key]);
    else params.delete(prefix + key);
  }
  const next = params.toString();
  return next ? `?${next}` : '';
}

/**
 * Controlled table state (page, page size, search, sort, filters). Search,
 * sort and page live in component memory only, so customer search terms
 * never reach the address bar or server logs. Applied filters are also kept
 * in the query string (see `urlFilters`), which wins on first render. Each
 * hook instance is independent; give tables that share a page a
 * `urlParamPrefix`. Search, filter, sort and page-size changes reset to page 1.
 */
export function useTableState<F extends string = string>(
  options: TableStateOptions<F> = {},
) {
  const {
    filterKeys = [] as readonly F[],
    defaultSortBy,
    defaultSortOrder = 'DESC',
    defaultLimit = 10,
    initialFilters,
    urlFilters = true,
    urlParamPrefix = '',
  } = options;
  const location = useLocation();
  const navigate = useNavigate();
  const syncUrl = urlFilters && filterKeys.length > 0;

  const createInitial = useCallback(
    (): InternalState => ({
      page: 1,
      limit: clampLimit(defaultLimit),
      search: '',
      sortBy: defaultSortBy,
      sortOrder: defaultSortOrder,
      filters: Object.fromEntries(
        Object.entries(initialFilters ?? {}).filter(([, v]) => Boolean(v)),
      ) as Record<string, string>,
    }),
    // Defaults are module constants; re-reading them on every render is unnecessary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [state, setState] = useState<InternalState>(() => {
    const initial = createInitial();
    const fromUrl = syncUrl
      ? readUrlFilters(location.search, filterKeys, urlParamPrefix)
      : {};
    return Object.keys(fromUrl).length
      ? { ...initial, filters: fromUrl }
      : initial;
  });

  // A link to this page with other filters applies them; the address bar
  // matching what this table wrote changes nothing.
  const [seenSearch, setSeenSearch] = useState(location.search);
  if (syncUrl && seenSearch !== location.search) {
    setSeenSearch(location.search);
    const fromUrl = readUrlFilters(location.search, filterKeys, urlParamPrefix);
    if (
      withUrlFilters('', filterKeys, urlParamPrefix, fromUrl) !==
      withUrlFilters('', filterKeys, urlParamPrefix, state.filters)
    ) {
      setState({ ...state, filters: fromUrl, page: 1 });
    }
  }

  useEffect(() => {
    if (!syncUrl) return;
    const search = withUrlFilters(
      location.search,
      filterKeys,
      urlParamPrefix,
      state.filters,
    );
    if (search !== location.search) {
      // Replaces this entry, so filter changes never pile up behind Back.
      navigate(
        { pathname: location.pathname, search, hash: location.hash },
        { replace: true, state: location.state },
      );
    }
    // filterKeys is expected to be a stable module constant
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location, navigate, state.filters, syncUrl, urlParamPrefix]);

  const setPage = useCallback(
    (p: number) =>
      setState((s) => ({ ...s, page: Math.max(1, Math.floor(p) || 1) })),
    [],
  );
  const setLimit = useCallback(
    (l: number) => setState((s) => ({ ...s, limit: clampLimit(l), page: 1 })),
    [],
  );
  const setSearch = useCallback(
    (value: string) =>
      setState((s) => {
        const search = value.trim();
        return search === s.search ? s : { ...s, search, page: 1 };
      }),
    [],
  );
  const setSort = useCallback(
    (key: string, order: SortOrder) =>
      setState((s) => ({ ...s, sortBy: key, sortOrder: order, page: 1 })),
    [],
  );
  /** Applies several filter changes in one update (e.g. cascading parent/child filters). */
  const setFilters = useCallback(
    (changes: Partial<Record<F, string | null | undefined>>) =>
      setState((s) => {
        const filters = { ...s.filters };
        for (const [key, value] of Object.entries(changes)) {
          if (value) filters[key] = value as string;
          else delete filters[key];
        }
        return { ...s, filters, page: 1 };
      }),
    [],
  );
  const setFilter = useCallback(
    (key: F, value: string) =>
      setFilters({ [key]: value } as Partial<Record<F, string>>),
    [setFilters],
  );
  const clearFilters = useCallback(
    () => setState((s) => ({ ...s, search: '', filters: {}, page: 1 })),
    [],
  );
  /** Restores defaults, e.g. when the active user or company changes. */
  const reset = useCallback(() => setState(createInitial()), [createInitial]);

  const filterSignature = filterKeys
    .map((key) => state.filters[key] ?? '')
    .join('\u0000');
  const filters = useMemo(() => {
    const result: Partial<Record<F, string>> = {};
    filterKeys.forEach((key) => {
      if (state.filters[key]) result[key] = state.filters[key];
    });
    return result;
    // filterKeys is expected to be a stable module constant
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterSignature]);

  const { page, limit, search, sortBy, sortOrder } = state;
  const query: TableQueryParams<F> = useMemo(
    () => ({
      page,
      limit,
      search: search || undefined,
      sortBy,
      sortOrder: sortBy ? sortOrder : undefined,
      filters,
    }),
    [filters, limit, page, search, sortBy, sortOrder],
  );

  return {
    ...query,
    query,
    hasActiveFilters: Boolean(search) || Object.keys(filters).length > 0,
    setPage,
    setLimit,
    setSearch,
    setSort,
    setFilter,
    setFilters,
    clearFilters,
    reset,
  };
}

export type TableState<F extends string = string> = ReturnType<
  typeof useTableState<F>
>;

/** Flattens table state into API query params: `{ page, limit, search, sortBy, sortOrder, ...filters }`. */
export function toListParams<F extends string>(query: TableQueryParams<F>) {
  return {
    page: query.page,
    limit: query.limit,
    ...(query.search ? { search: query.search } : {}),
    ...(query.sortBy
      ? { sortBy: query.sortBy, sortOrder: query.sortOrder }
      : {}),
    ...query.filters,
  };
}
