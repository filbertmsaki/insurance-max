import { formatDate, toDate } from './format';
import type { Chip, FilterDef } from './types';
import type { FilterValues, ListStateApi, ListUrlSync } from './useListState';

/*
 * Filter values of the panel layout: active-filter chips and the address-bar
 * params that keep applied filters across refresh, Back and shared links.
 */

export interface FilterSetup {
  summaryChips?: Chip[];
  typeChips?: Chip[];
  filters: FilterDef[];
}

export const NO_FILTERS: FilterValues = { view: '', type: '', filters: {} };
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function chipIds(chips: Chip[] | undefined) {
  return (chips ?? []).map((chip) => chip.id).filter((id) => id !== 'all');
}

/** The allowed value matching `raw` (any letter case), or ''. */
function allowedValue(raw: string | null, allowed: string[]) {
  if (!raw) return '';
  const lower = raw.toLowerCase();
  return allowed.find((value) => value.toLowerCase() === lower) ?? '';
}

function isoDate(raw: string | null) {
  return raw && ISO_DATE.test(raw) && toDate(raw) ? raw : '';
}

/**
 * Address-bar params for the applied filters, e.g.
 * `?view=active&type=fleet&tira=failed&from=2026-11-01&to=2026-11-18`.
 * Unknown values in a link are ignored.
 */
export function filterUrlSync({
  summaryChips,
  typeChips,
  filters,
}: FilterSetup): ListUrlSync {
  const views = chipIds(summaryChips);
  const types = chipIds(typeChips);
  const keys = [
    ...(views.length ? ['view'] : []),
    ...(types.length ? ['type'] : []),
  ];
  for (const def of filters) {
    if (def.kind === 'select') {
      keys.push(def.param ?? def.key, ...(def.paramAliases ?? []));
    } else {
      keys.push(def.fromParam ?? def.fromKey, def.toParam ?? def.toKey);
    }
  }
  return {
    keys,
    read: (params) => {
      const values: Record<string, string> = {};
      for (const def of filters) {
        if (def.kind === 'select') {
          const raw = [def.param ?? def.key, ...(def.paramAliases ?? [])]
            .map((name) => params.get(name))
            .find(Boolean);
          const value = def.loadedOptions
            ? (raw?.trim() ?? '')
            : allowedValue(
                raw ?? null,
                def.options.map((option) => option.value),
              );
          if (value) values[def.key] = value;
        } else {
          const from = isoDate(params.get(def.fromParam ?? def.fromKey));
          const to = isoDate(params.get(def.toParam ?? def.toKey));
          if (from) values[def.fromKey] = from;
          if (to) values[def.toKey] = to;
        }
      }
      return {
        view: allowedValue(params.get('view'), views),
        type: allowedValue(params.get('type'), types),
        filters: values,
      };
    },
    write: ({ view, type, filters: values }) => {
      const params = new URLSearchParams();
      if (view) params.set('view', view.toLowerCase());
      if (type) params.set('type', type.toLowerCase());
      for (const def of filters) {
        if (def.kind === 'select') {
          const value = values[def.key];
          if (value)
            params.set(
              def.param ?? def.key,
              def.loadedOptions ? value : value.toLowerCase(),
            );
        } else {
          const from = values[def.fromKey];
          const to = values[def.toKey];
          if (from) params.set(def.fromParam ?? def.fromKey, from);
          if (to) params.set(def.toParam ?? def.toKey, to);
        }
      }
      return params;
    },
  };
}

export function withFilters(
  values: FilterValues,
  changes: Record<string, string>,
): FilterValues {
  const filters = { ...values.filters };
  for (const [key, value] of Object.entries(changes)) {
    if (value) filters[key] = value;
    else delete filters[key];
  }
  return { ...values, filters };
}

function dateRangeLabel(from: string | undefined, to: string | undefined) {
  if (from && to) return `${formatDate(from)}–${formatDate(to)}`;
  if (from) return `From ${formatDate(from)}`;
  return `Until ${formatDate(to)}`;
}

export interface ActiveChip {
  id: string;
  label: string;
  /** Read after "Remove filter:", e.g. "Date issued 01/11/26–18/11/26". */
  name: string;
  clear: (values: FilterValues) => FilterValues;
}

/** One chip per filter that is not at its default. */
export function activeFilterChips(
  { summaryChips, typeChips, filters }: FilterSetup,
  values: FilterValues,
): ActiveChip[] {
  const chips: ActiveChip[] = [];
  if (values.view) {
    const label =
      summaryChips?.find((chip) => chip.id === values.view)?.label ??
      values.view;
    chips.push({
      id: 'view',
      label,
      name: label,
      clear: (current) => ({ ...current, view: '' }),
    });
  }
  if (values.type) {
    const label =
      typeChips?.find((chip) => chip.id === values.type)?.label ?? values.type;
    chips.push({
      id: 'type',
      label,
      name: label,
      clear: (current) => ({ ...current, type: '' }),
    });
  }
  for (const def of filters) {
    if (def.kind === 'select') {
      const value = values.filters[def.key];
      if (!value) continue;
      const option =
        def.options.find((item) => item.value === value)?.label ??
        (def.loadedOptions ? '…' : value);
      const label = `${def.chipLabel ?? def.label}: ${option}`;
      chips.push({
        id: def.key,
        label,
        name: label,
        clear: (current) => withFilters(current, { [def.key]: '' }),
      });
    } else {
      const from = values.filters[def.fromKey];
      const to = values.filters[def.toKey];
      if (!from && !to) continue;
      const label = dateRangeLabel(from, to);
      chips.push({
        id: def.fromKey,
        label,
        name: `${def.label} ${label}`,
        clear: (current) =>
          withFilters(current, { [def.fromKey]: '', [def.toKey]: '' }),
      });
    }
  }
  return chips;
}

export function sameFilters(a: FilterValues, b: FilterValues) {
  const keys = new Set([...Object.keys(a.filters), ...Object.keys(b.filters)]);
  return (
    a.view === b.view &&
    a.type === b.type &&
    [...keys].every((key) => (a.filters[key] ?? '') === (b.filters[key] ?? ''))
  );
}

export function appliedValues(list: ListStateApi): FilterValues {
  const { view, type, filters } = list.state;
  return { view, type, filters };
}
