import { useEffect, useId, useState } from 'react';
import { Columns3, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SearchInput } from '@/components/ui/search-input';
import { SegmentedControl } from '@/components/ui/radio';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Chip, ListColumn } from './types';

/* Toolbar controls of the list page (see FilterPanel for the toolbar). */

const SEARCH_DEBOUNCE_MS = 300;

/** Search box that reports its value 300ms after the user stops typing. */
export function SearchField({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const [synced, setSynced] = useState(value);
  if (synced !== value) {
    // Cleared or restored from outside (e.g. "Clear filters").
    setSynced(value);
    setText(value);
  }
  useEffect(() => {
    if (text.trim() === value) return;
    const timer = window.setTimeout(() => onChange(text), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [onChange, text, value]);

  return (
    <div className={cn('min-w-0', className)}>
      <SearchInput
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        onClear={() => {
          setText('');
          onChange('');
        }}
      />
    </div>
  );
}

export function TypeChips({
  chips,
  value,
  onChange,
  label,
}: {
  chips: Chip[];
  value: string;
  onChange: (value: string) => void;
  label: string;
}) {
  const name = useId();
  return (
    <SegmentedControl
      name={name}
      aria-label={label}
      value={value}
      onChange={onChange}
      options={chips.map((chip) => ({
        value: chip.id === 'all' ? '' : chip.id,
        label: chip.label,
      }))}
    />
  );
}

export interface TableToolsProps<T> {
  columns: ListColumn<T>[];
  hidden: Set<string>;
  onToggleColumn: (key: string, visible: boolean) => void;
  onRefresh: () => void;
  refreshing: boolean;
  density: 'comfortable' | 'compact';
  onDensityChange: (density: 'comfortable' | 'compact') => void;
}

/** Refresh and the column / row-density menu of the table. */
export function TableTools<T>({
  columns,
  hidden,
  onToggleColumn,
  onRefresh,
  refreshing,
  density,
  onDensityChange,
  size = 'icon-sm',
  className,
}: TableToolsProps<T> & { size?: 'icon' | 'icon-sm'; className?: string }) {
  return (
    <div className={cn('flex items-center gap-1.5', className)}>
      <Button
        type="button"
        variant="outline"
        size={size}
        onClick={onRefresh}
        disabled={refreshing}
        aria-label="Refresh"
        title="Refresh"
      >
        <RefreshCw
          className={cn('h-4 w-4', refreshing && 'animate-spin')}
          aria-hidden
        />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size={size}
            aria-label="Columns and density"
            title="Columns"
          >
            <Columns3 className="h-4 w-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>Columns</DropdownMenuLabel>
          {columns.map((column) => (
            <DropdownMenuCheckboxItem
              key={column.key}
              checked={!hidden.has(column.key)}
              disabled={column.mandatory}
              onCheckedChange={(checked) =>
                onToggleColumn(column.key, Boolean(checked))
              }
              onSelect={(event) => event.preventDefault()}
            >
              {column.header}
              {column.mandatory ? (
                <span className="ml-auto text-xs text-slate-600">Always</span>
              ) : null}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Row density</DropdownMenuLabel>
          {(['comfortable', 'compact'] as const).map((value) => (
            <DropdownMenuCheckboxItem
              key={value}
              checked={density === value}
              onCheckedChange={() => onDensityChange(value)}
            >
              {value === 'comfortable' ? 'Comfortable' : 'Compact'}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
