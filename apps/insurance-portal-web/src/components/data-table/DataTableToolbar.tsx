import { useRef, useState, type ReactNode } from 'react';
import { Download, Ellipsis, RefreshCw } from 'lucide-react';
import { ColumnVisibilityMenu } from '@/components/shared/ColumnVisibilityMenu';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  ActiveFilterRow,
  FilterButton,
  FilterPanelFrame,
} from '@/components/ui/filter-panel';
import { DataTableExport } from './DataTableExport';
import { DataTableFilterDraft } from './DataTableFilters';
import { DataTableRefresh } from './DataTableRefresh';
import { DataTableSearch } from './DataTableSearch';
import type {
  Column,
  DataTableExport as ExportOptions,
  DataTableFilter,
} from './types';

/** Removable chips for the applied filters. */
function appliedTableFilters(
  filters: DataTableFilter[],
  onChange: (changes: Record<string, string>) => void,
) {
  return filters
    .filter((filter) => filter.value)
    .map((filter) => {
      const option =
        filter.options?.find((item) => item.value === filter.value)?.label ??
        filter.value!;
      const label = `${filter.label}: ${option}`;
      return {
        id: filter.key,
        label,
        onRemove: () => onChange({ [filter.key]: '' }),
      };
    });
}

/**
 * Search and a Filter button; the filters open in the shared filter panel
 * and applied ones show as removable chips. Page actions stay visible;
 * Export, Refresh and Columns sit on the right from 768px and Refresh and
 * Export move into a ⋯ menu on phones.
 */
export function DataTableToolbar<T>({
  columns,
  visible,
  onVisibilityChange,
  showColumnVisibility,
  search,
  onSearchChange,
  searchPlaceholder,
  searchDebounceMs = 400,
  filters,
  onFilterChange,
  onFiltersChange,
  toolbarActions,
  onRefresh,
  isRefreshing,
  exportOptions,
}: {
  columns: Column<T>[];
  visible: Record<string, boolean>;
  onVisibilityChange: (key: string, value: boolean) => void;
  showColumnVisibility: boolean;
  search?: string;
  onSearchChange?: (value: string) => void;
  searchPlaceholder?: string;
  searchDebounceMs?: number;
  filters?: DataTableFilter[];
  onFilterChange?: (key: string, value: string) => void;
  onFiltersChange?: (changes: Record<string, string>) => void;
  toolbarActions?: ReactNode;
  onRefresh?: () => void;
  isRefreshing?: boolean;
  exportOptions?: ExportOptions;
}) {
  const [open, setOpen] = useState(false);
  const filterButton = useRef<HTMLButtonElement>(null);

  const hasToolbar =
    Boolean(onSearchChange) ||
    Boolean(filters?.length) ||
    Boolean(toolbarActions) ||
    Boolean(onRefresh) ||
    Boolean(exportOptions) ||
    showColumnVisibility;
  if (!hasToolbar) return null;

  const filterList = filters ?? [];
  const applyChanges = (changes: Record<string, string>) => {
    if (onFiltersChange) onFiltersChange(changes);
    else
      for (const [key, value] of Object.entries(changes))
        onFilterChange?.(key, value);
  };
  const applied = appliedTableFilters(filterList, applyChanges);
  const canExport = Boolean(
    exportOptions?.onExportPage || exportOptions?.onExportAll,
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {onSearchChange || filterList.length ? (
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-2">
            {onSearchChange && (
              <div className="min-w-0 flex-1">
                <DataTableSearch
                  value={search ?? ''}
                  onChange={onSearchChange}
                  debounceMs={searchDebounceMs}
                  placeholder={searchPlaceholder}
                />
              </div>
            )}
            {filterList.length > 0 && (
              <FilterButton
                ref={filterButton}
                count={applied.length}
                open={open}
                onClick={() => setOpen(true)}
              />
            )}
            {onRefresh || canExport ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label="More table actions"
                    className="shrink-0 md:hidden"
                  >
                    <Ellipsis className="h-4 w-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {onRefresh && (
                    <DropdownMenuItem
                      disabled={isRefreshing}
                      onSelect={() => onRefresh()}
                    >
                      <RefreshCw className="h-4 w-4" aria-hidden />
                      Refresh
                    </DropdownMenuItem>
                  )}
                  {exportOptions?.onExportPage && (
                    <DropdownMenuItem onSelect={exportOptions.onExportPage}>
                      <Download className="h-4 w-4" aria-hidden />
                      Export current page
                    </DropdownMenuItem>
                  )}
                  {exportOptions?.onExportAll && (
                    <DropdownMenuItem
                      onSelect={() => void exportOptions.onExportAll?.()}
                    >
                      <Download className="h-4 w-4" aria-hidden />
                      Export all matching records
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        ) : null}
        <div className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2">
          {toolbarActions}
          <div className="flex items-center gap-2 max-md:hidden">
            <DataTableExport options={exportOptions} />
            <DataTableRefresh
              onRefresh={onRefresh}
              isRefreshing={isRefreshing}
            />
            {showColumnVisibility && (
              <ColumnVisibilityMenu
                columns={columns}
                visible={visible}
                onChange={onVisibilityChange}
              />
            )}
          </div>
        </div>
      </div>

      <ActiveFilterRow
        filters={applied}
        onClearAll={() =>
          applyChanges(
            Object.fromEntries(applied.map((filter) => [filter.id, ''])),
          )
        }
        filterButton={filterButton}
      />

      {filterList.length > 0 && (
        <FilterPanelFrame
          open={open}
          onOpenChange={setOpen}
          description="Narrow the records in this table"
          filterButton={filterButton}
        >
          <DataTableFilterDraft
            filters={filterList}
            onApply={(changes) => {
              applyChanges(changes);
              setOpen(false);
            }}
          />
        </FilterPanelFrame>
      )}
    </div>
  );
}
