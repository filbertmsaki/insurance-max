import { useEffect, useState } from 'react';
import { useDebouncedValue } from './hooks/useDebouncedValue';
import { Search, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

export function DataTableSearch({
  value,
  onChange,
  debounceMs,
  placeholder = 'Search records...',
}: {
  value: string;
  onChange: (value: string) => void;
  debounceMs: number;
  placeholder?: string;
}) {
  const [draftSearch, setDraftSearch] = useState(value);
  const debouncedSearch = useDebouncedValue(draftSearch, debounceMs);
  const [syncedSearch, setSyncedSearch] = useState(value);

  // Adopt external changes (clear filters, back navigation) into the input.
  if (value !== syncedSearch) {
    setSyncedSearch(value);
    if (debouncedSearch === syncedSearch) setDraftSearch(value);
  }

  useEffect(() => {
    // Only commit once the debounce has settled on the latest draft.
    if (
      onChange &&
      debouncedSearch === draftSearch &&
      debouncedSearch !== value
    ) {
      onChange(debouncedSearch);
    }
  }, [debouncedSearch, draftSearch, onChange, value]);

  return (
    <div className="relative w-full min-w-0 sm:w-72">
      <Search
        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
        aria-hidden="true"
      />
      <Input
        value={draftSearch}
        onChange={(event) => setDraftSearch(event.target.value)}
        placeholder={placeholder}
        className="pl-9 pr-9"
        aria-label={placeholder}
      />
      {draftSearch && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Clear search"
          onClick={() => setDraftSearch('')}
          className="absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2"
        >
          <X className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}
