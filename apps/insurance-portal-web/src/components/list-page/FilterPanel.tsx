import { useId, useRef, useState, type ReactNode } from 'react';
import type { QueryKey } from '@tanstack/react-query';
import { format, startOfMonth, subDays } from 'date-fns';
import { Ellipsis, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DatePicker } from '@/components/ui/date-picker';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ActiveFilterRow,
  FilterButton,
  FilterPanelBody,
  FilterPanelFooter,
  FilterPanelFrame,
  FilterSelectField,
} from '@/components/ui/filter-panel';
import {
  NO_FILTERS,
  activeFilterChips,
  appliedValues,
  sameFilters,
  withFilters,
  type FilterSetup,
} from './filterValues';
import { SummaryChips } from './ListHeader';
import {
  SearchField,
  TableTools,
  TypeChips,
  type TableToolsProps,
} from './ListToolbar';
import type { DateRangeFilterDef, ListQuery, ListResult } from './types';
import { useListPreview } from './useListData';
import type { FilterValues, ListStateApi } from './useListState';

/*
 * Toolbar of the list page: only search and a Filter button. Quick view, type
 * and filters open in the shared filter panel (see components/ui/filter-panel)
 * as a draft that takes effect on Apply. Applied filters show as removable
 * chips and are kept in the address bar.
 */

export interface FilterBarProps<T> {
  list: ListStateApi;
  setup: FilterSetup;
  noun: { one: string; many: string };
  searchPlaceholder: string;
  typeLabel: string;
  total: number;
  loading: boolean;
  queryKey: QueryKey;
  fetchRows: (query: ListQuery, signal: AbortSignal) => Promise<ListResult<T>>;
  /** Refresh and column settings (beside Filter from 768px; Refresh in ⋯ below). */
  tools: TableToolsProps<T>;
}

/** Search, Filter button, active-filter chips and the result count. */
export function FilterBar<T>({
  list,
  setup,
  noun,
  searchPlaceholder,
  typeLabel,
  total,
  loading,
  queryKey,
  fetchRows,
  tools,
}: FilterBarProps<T>) {
  const [open, setOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);
  const applied = appliedValues(list);
  const chips = activeFilterChips(setup, applied);
  // Search-only lists (e.g. the TIRA queues) have no panel to open.
  const filterable = Boolean(
    setup.summaryChips?.length ||
    setup.typeChips?.length ||
    setup.filters.length,
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <SearchField
          value={list.state.search}
          onChange={list.setSearch}
          placeholder={searchPlaceholder}
          className="flex-1"
        />
        {filterable ? (
          <FilterButton
            ref={filterButton}
            count={chips.length}
            open={open}
            onClick={() => setOpen(true)}
          />
        ) : null}
        <TableTools {...tools} size="icon" className="max-md:hidden" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="More list actions"
              className="shrink-0 md:hidden"
            >
              <Ellipsis className="h-4 w-4" aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={tools.refreshing}
              onSelect={() => tools.onRefresh()}
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <ActiveFilterRow
        filters={chips.map((chip) => ({
          id: chip.id,
          label: chip.label,
          name: chip.name,
          onRemove: () => list.applyFilters(chip.clear(applied)),
        }))}
        onClearAll={() => list.applyFilters(NO_FILTERS)}
        filterButton={filterButton}
      />

      {/* Phones: the list's own count line sits right below the toolbar. */}
      <p
        className="text-[13px] text-[var(--color-text-muted)] tabular-nums max-md:hidden"
        aria-live="polite"
      >
        {loading
          ? `Loading ${noun.many}…`
          : `${total} ${total === 1 ? noun.one : noun.many}`}
      </p>

      {filterable ? (
        <FilterPanelFrame
          open={open}
          onOpenChange={setOpen}
          description={`Narrow the ${noun.many} list`}
          filterButton={filterButton}
        >
          <ListFilterDraft
            list={list}
            setup={setup}
            noun={noun}
            typeLabel={typeLabel}
            queryKey={queryKey}
            fetchRows={fetchRows}
            onDone={() => setOpen(false)}
          />
        </FilterPanelFrame>
      ) : null}
    </div>
  );
}

function PanelSection({
  title,
  children,
}: {
  title: string;
  children: (labelId: string) => ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className="text-[13px] font-semibold text-slate-900">
        {title}
      </h3>
      {children(id)}
    </section>
  );
}

type DatePreset = 'today' | 'last7' | 'month' | 'custom';

const DATE_PRESETS: Array<{ id: DatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'custom', label: 'Custom' },
];

function presetRange(preset: Exclude<DatePreset, 'custom'>) {
  const today = new Date();
  const iso = (date: Date) => format(date, 'yyyy-MM-dd');
  const from =
    preset === 'today'
      ? today
      : preset === 'last7'
        ? subDays(today, 6)
        : startOfMonth(today);
  return { from: iso(from), to: iso(today) };
}

function presetOf(from: string, to: string): DatePreset | '' {
  if (!from && !to) return '';
  for (const preset of ['today', 'last7', 'month'] as const) {
    const range = presetRange(preset);
    if (range.from === from && range.to === to) return preset;
  }
  return 'custom';
}

function DateRangeSection({
  def,
  values,
  onChange,
}: {
  def: DateRangeFilterDef;
  values: Record<string, string>;
  onChange: (changes: Record<string, string>) => void;
}) {
  const from = values[def.fromKey] ?? '';
  const to = values[def.toKey] ?? '';
  const [customOpen, setCustomOpen] = useState(false);
  const fromId = useId();
  const toId = useId();
  const matched = presetOf(from, to);
  const selected: DatePreset | '' = customOpen ? 'custom' : matched;

  const choose = (preset: DatePreset) => {
    if (preset === selected) {
      // Pressing the selected preset again removes the date filter.
      setCustomOpen(false);
      onChange({ [def.fromKey]: '', [def.toKey]: '' });
    } else if (preset === 'custom') {
      setCustomOpen(true);
    } else {
      setCustomOpen(false);
      const range = presetRange(preset);
      onChange({ [def.fromKey]: range.from, [def.toKey]: range.to });
    }
  };

  return (
    <PanelSection title={def.label}>
      {(labelId) => (
        <>
          <div
            role="group"
            aria-labelledby={labelId}
            className="flex flex-wrap gap-2"
          >
            {DATE_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                type="button"
                size="sm"
                variant={selected === preset.id ? 'primary' : 'outline'}
                aria-pressed={selected === preset.id}
                onClick={() => choose(preset.id)}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          {selected === 'custom' ? (
            <div className="grid gap-3 md:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor={fromId}
                  className="text-[13px] font-medium text-slate-900"
                >
                  From
                </label>
                <DatePicker
                  id={fromId}
                  aria-label={`${def.label} from (DD/MM/YY)`}
                  value={from}
                  max={to || undefined}
                  onChange={(iso) => onChange({ [def.fromKey]: iso })}
                />
              </div>
              <div className="space-y-1.5">
                <label
                  htmlFor={toId}
                  className="text-[13px] font-medium text-slate-900"
                >
                  To
                </label>
                <DatePicker
                  id={toId}
                  aria-label={`${def.label} to (DD/MM/YY)`}
                  value={to}
                  min={from || undefined}
                  onChange={(iso) => onChange({ [def.toKey]: iso })}
                />
              </div>
            </div>
          ) : null}
        </>
      )}
    </PanelSection>
  );
}

/**
 * The panel's sections and footer. Mounted only while the panel is open, so
 * each opening starts a fresh draft from the applied filters; closing
 * without Apply drops it.
 */
function ListFilterDraft<T>({
  list,
  setup,
  noun,
  typeLabel,
  queryKey,
  fetchRows,
  onDone,
}: {
  list: ListStateApi;
  setup: FilterSetup;
  noun: { one: string; many: string };
  typeLabel: string;
  queryKey: QueryKey;
  fetchRows: (query: ListQuery, signal: AbortSignal) => Promise<ListResult<T>>;
  onDone: () => void;
}) {
  const [draft, setDraft] = useState<FilterValues>(() => appliedValues(list));
  const preview = useListPreview({
    queryKey,
    fetchRows,
    state: { ...list.state, ...draft },
  });
  const { summaryChips, typeChips, filters } = setup;
  const resultLabel =
    preview.total === undefined
      ? 'Show results'
      : `Show ${preview.total} ${preview.total === 1 ? 'result' : 'results'}`;
  const change = (changes: Record<string, string>) =>
    setDraft((current) => withFilters(current, changes));

  return (
    <>
      <FilterPanelBody>
        {summaryChips?.length ? (
          <PanelSection title="Quick view">
            {() => (
              <SummaryChips
                chips={summaryChips}
                counts={preview.summary}
                value={draft.view}
                onChange={(view) =>
                  setDraft((current) => ({ ...current, view }))
                }
                label={`Show ${noun.many}`}
              />
            )}
          </PanelSection>
        ) : null}

        {typeChips?.length ? (
          <PanelSection title="Type">
            {() => (
              <TypeChips
                chips={typeChips}
                value={draft.type}
                onChange={(type) =>
                  setDraft((current) => ({ ...current, type }))
                }
                label={typeLabel}
              />
            )}
          </PanelSection>
        ) : null}

        {filters.map((def) =>
          def.kind === 'select' ? (
            <FilterSelectField
              key={def.key}
              label={def.label}
              allLabel={def.allLabel}
              options={def.options}
              value={draft.filters[def.key] ?? ''}
              onChange={(value) => change({ [def.key]: value })}
            />
          ) : (
            <DateRangeSection
              key={def.fromKey}
              def={def}
              values={draft.filters}
              onChange={change}
            />
          ),
        )}
      </FilterPanelBody>

      <FilterPanelFooter
        onReset={() => setDraft(NO_FILTERS)}
        resetDisabled={sameFilters(draft, NO_FILTERS)}
        onApply={() => {
          list.applyFilters(draft);
          onDone();
        }}
        applyLabel={resultLabel}
        busy={preview.stale}
      />
    </>
  );
}
