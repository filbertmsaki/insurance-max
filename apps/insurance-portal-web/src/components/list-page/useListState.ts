import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import type { SortOrder } from '@/types';

export const LIST_PAGE_SIZES = [10, 20, 25, 50] as const;

export interface ListState {
  page: number;
  limit: number;
  search: string;
  sortBy: string;
  sortOrder: SortOrder;
  view: string;
  type: string;
  filters: Record<string, string>;
  /** Row last opened from this list; highlighted when coming back. */
  selected: string;
}

/** The part of the list state a filter panel applies in one go. */
export type FilterValues = Pick<ListState, 'view' | 'type' | 'filters'>;

/**
 * Keeps the applied filters (never the search text) in the address bar, so
 * refresh, back navigation and shared links keep them.
 */
export interface ListUrlSync {
  /** Every query param the list owns, including accepted older names. */
  keys: string[];
  read: (params: URLSearchParams) => FilterValues;
  write: (values: FilterValues) => URLSearchParams;
}

const HISTORY_KEY = '__listState';

type HistoryRecord = Record<string, unknown> & {
  [HISTORY_KEY]?: Record<string, ListState>;
};

function writeHistory(stateKey: string, state: ListState) {
  const record = (window.history.state as HistoryRecord | null) ?? {};
  window.history.replaceState(
    { ...record, [HISTORY_KEY]: { ...record[HISTORY_KEY], [stateKey]: state } },
    '',
  );
}

function readHistory(stateKey: string): Partial<ListState> | undefined {
  if (typeof window === 'undefined') return undefined;
  const record = window.history.state as HistoryRecord | null;
  return record?.[HISTORY_KEY]?.[stateKey];
}

/** The address bar's search string with the list's own params replaced. */
function withListParams(
  search: string,
  url: ListUrlSync,
  values: FilterValues,
) {
  const params = new URLSearchParams(search);
  for (const key of url.keys) params.delete(key);
  for (const [key, value] of url.write(values)) params.set(key, value);
  const next = params.toString();
  return next ? `?${next}` : '';
}

/**
 * Search, filters, sort, page and page size for one list, saved in the
 * current browser-history entry. Going back from a detail page restores the
 * list as it was. Customer search terms never appear in the address bar or
 * server logs; with `url`, the applied filters (view, type and the filter
 * values) are also kept in the query string, which wins over the history
 * entry. Search, filter, sort and page-size changes return to page 1.
 */
export function useListState({
  stateKey,
  defaultSort,
  url,
}: {
  stateKey: string;
  defaultSort: { key: string; order: SortOrder };
  url?: ListUrlSync;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [state, setState] = useState<ListState>(() => {
    const saved = readHistory(stateKey);
    const limit = Number(saved?.limit);
    const fromUrl = url?.read(new URLSearchParams(location.search));
    return {
      page: Math.max(1, Number(saved?.page) || 1),
      limit: (LIST_PAGE_SIZES as readonly number[]).includes(limit)
        ? limit
        : 20,
      search: typeof saved?.search === 'string' ? saved.search : '',
      sortBy: saved?.sortBy || defaultSort.key,
      sortOrder:
        saved?.sortOrder === 'ASC'
          ? 'ASC'
          : saved?.sortBy
            ? 'DESC'
            : defaultSort.order,
      view: typeof saved?.view === 'string' ? saved.view : '',
      type: typeof saved?.type === 'string' ? saved.type : '',
      filters:
        saved?.filters && typeof saved.filters === 'object'
          ? { ...saved.filters }
          : {},
      selected: typeof saved?.selected === 'string' ? saved.selected : '',
      ...fromUrl,
    };
  });

  // A link to this page with other filters (e.g. the menu's "Failed
  // submissions") applies them; our own address-bar writes match already.
  const [seenSearch, setSeenSearch] = useState(location.search);
  if (url && seenSearch !== location.search) {
    setSeenSearch(location.search);
    const fromUrl = url.read(new URLSearchParams(location.search));
    if (withListParams('', url, fromUrl) !== withListParams('', url, state)) {
      setState({ ...state, ...fromUrl, page: 1 });
    }
  }

  // Keep the history entry in step (replaceState keeps React Router's own
  // keys, so navigation and scroll restoration are unaffected).
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
    if (url) {
      const search = withListParams(location.search, url, state);
      if (search !== location.search) {
        // Replaces this entry, so filter changes never pile up behind Back.
        // It runs first: React Router rewrites the entry's history state.
        navigate(
          { pathname: location.pathname, search, hash: location.hash },
          { replace: true, state: location.state },
        );
      }
    }
    writeHistory(stateKey, state);
  }, [location, navigate, state, stateKey, url]);

  const update = useCallback(
    (patch: Partial<ListState>, resetPage = true) =>
      setState((current) => ({
        ...current,
        ...patch,
        ...(resetPage ? { page: 1 } : {}),
      })),
    [],
  );

  const actions = useMemo(
    () => ({
      // Written straight away: opening a row navigates before effects run.
      setSelected: (selected: string) => {
        writeHistory(stateKey, { ...stateRef.current, selected });
        update({ selected }, false);
      },
      setPage: (page: number) => update({ page: Math.max(1, page) }, false),
      setLimit: (limit: number) => update({ limit }),
      setSearch: (search: string) =>
        setState((current) =>
          current.search === search.trim()
            ? current
            : { ...current, search: search.trim(), page: 1 },
        ),
      setSort: (sortBy: string, sortOrder: SortOrder) =>
        update({ sortBy, sortOrder }),
      setView: (view: string) => update({ view }),
      setType: (type: string) => update({ type }),
      setFilter: (key: string, value: string) =>
        setState((current) => {
          const filters = { ...current.filters };
          if (value) filters[key] = value;
          else delete filters[key];
          return { ...current, filters, page: 1 };
        }),
      setFilters: (changes: Record<string, string>) =>
        setState((current) => {
          const filters = { ...current.filters };
          for (const [key, value] of Object.entries(changes)) {
            if (value) filters[key] = value;
            else delete filters[key];
          }
          return { ...current, filters, page: 1 };
        }),
      /** Applies a filter panel's view, type and filter values at once. */
      applyFilters: (values: FilterValues) =>
        update({
          view: values.view,
          type: values.type,
          filters: Object.fromEntries(
            Object.entries(values.filters).filter(([, value]) => value),
          ),
        }),
      clearFilters: () =>
        update({ search: '', filters: {}, type: '', view: '' }),
    }),
    [stateKey, update],
  );

  return { state, ...actions };
}

export type ListStateApi = ReturnType<typeof useListState>;
