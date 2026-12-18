import {
  forwardRef,
  useId,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react';
import { SlidersHorizontal, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { useIsPhone } from '@/modules/tenant/quotations/utils/useIsPhone';

/*
 * The standard filter pattern of every register: a Filter button beside the
 * search box opens the filters in the shared bottom sheet (phone, <768px) or
 * a centred modal (tablet and desktop). Changes there are a draft until
 * Apply; applied filters show as removable chips under the toolbar.
 */

/** "Filter" / "Filter · 3", blue while filters are applied. */
export const FilterButton = forwardRef<
  HTMLButtonElement,
  { count: number; open: boolean; onClick: () => void }
>(({ count, open, onClick }, ref) => (
  <Button
    ref={ref}
    type="button"
    variant="outline"
    aria-haspopup="dialog"
    aria-expanded={open}
    aria-label={count ? `Filter, ${count} active` : 'Filter'}
    onClick={onClick}
    className={cn(
      'shrink-0',
      count > 0 &&
        'border-[var(--color-primary-600)] text-[var(--color-primary-600)] hover:bg-[var(--color-primary-50)]',
    )}
  >
    <SlidersHorizontal className="h-4 w-4" aria-hidden />
    {count ? `Filter · ${count}` : 'Filter'}
  </Button>
));
FilterButton.displayName = 'FilterButton';

export function FilterChip({
  label,
  removeLabel = `Remove ${label}`,
  onRemove,
  className,
}: {
  label: string;
  removeLabel?: string;
  onRemove: () => void;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-[var(--radius-badge)] bg-[var(--color-primary-50)] pr-1 pl-3 text-[13px] font-medium text-[var(--color-primary-800)]',
        className,
      )}
    >
      {label}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={removeLabel}
        onClick={onRemove}
      >
        <X className="h-3.5 w-3.5" aria-hidden />
      </Button>
    </span>
  );
}

export interface ActiveFilter {
  id: string;
  label: string;
  /** Read after "Remove filter:", e.g. "Date issued 01/11/26–18/11/26". */
  name?: string;
  onRemove: () => void;
}

/**
 * One row of removable chips plus "Clear all"; nothing at all when no filter
 * is applied. It scrolls sideways on phones instead of wrapping. A removed
 * chip hands focus to the next chip, or back to the Filter button.
 */
export function ActiveFilterRow({
  filters,
  onClearAll,
  filterButton,
}: {
  filters: ActiveFilter[];
  onClearAll: () => void;
  filterButton: RefObject<HTMLButtonElement | null>;
}) {
  const row = useRef<HTMLDivElement>(null);
  if (!filters.length) return null;
  const focusAfterRemoval = (index: number) =>
    window.requestAnimationFrame(() => {
      const buttons = row.current?.querySelectorAll<HTMLButtonElement>(
        'button[aria-label^="Remove filter:"]',
      );
      const next = buttons?.[Math.min(index, buttons.length - 1)];
      (next ?? filterButton.current)?.focus();
    });
  return (
    <div
      ref={row}
      role="group"
      aria-label="Active filters"
      className="flex items-center gap-1.5 max-md:overflow-x-auto max-md:[scrollbar-width:none] md:flex-wrap"
    >
      {filters.map((filter, index) => (
        <FilterChip
          key={filter.id}
          label={filter.label}
          removeLabel={`Remove filter: ${filter.name ?? filter.label}`}
          onRemove={() => {
            filter.onRemove();
            focusAfterRemoval(index);
          }}
          className="shrink-0 whitespace-nowrap"
        />
      ))}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="shrink-0"
        onClick={() => {
          onClearAll();
          window.requestAnimationFrame(() => filterButton.current?.focus());
        }}
      >
        Clear all
      </Button>
    </div>
  );
}

/**
 * The bottom sheet (phone) or centred modal holding the filters, with a
 * "Filters" header and close button. Its content is mounted only while open,
 * so every opening starts a fresh draft. Escape, the backdrop, a downward
 * swipe and ✕ close it without applying; focus returns to the Filter button.
 */
export function FilterPanelFrame({
  open,
  onOpenChange,
  description,
  filterButton,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** For assistive technology, e.g. "Narrow the claims list". */
  description: string;
  filterButton: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const phone = useIsPhone();
  const returnFocus = (event: Event) => {
    event.preventDefault();
    filterButton.current?.focus();
  };
  const content = open ? (
    <div className="flex min-h-0 flex-col">
      <div className="sticky top-0 z-10 flex items-center justify-between gap-2 bg-[var(--color-surface)] px-4 py-3 md:px-6 md:pt-5">
        {phone ? (
          // The sheet names itself "Filters" for assistive technology.
          <p aria-hidden className="text-base font-semibold text-slate-900">
            Filters
          </p>
        ) : (
          <>
            <DialogTitle>Filters</DialogTitle>
            <DialogDescription className="sr-only">
              {description}
            </DialogDescription>
          </>
        )}
        <DialogClose asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Close filters"
            className="text-[var(--color-text-muted)]"
          >
            <X className="h-4 w-4" aria-hidden />
          </Button>
        </DialogClose>
      </div>
      {children}
    </div>
  ) : null;

  return phone ? (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title="Filters"
      description={description}
      className="max-h-[85dvh] pb-0"
      onCloseAutoFocus={returnFocus}
    >
      {content}
    </BottomSheet>
  ) : (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        hideClose
        onCloseAutoFocus={returnFocus}
        className="max-w-[540px] gap-0 p-0"
      >
        {content}
      </DialogContent>
    </Dialog>
  );
}

/** The panel's scrolling sections. */
export function FilterPanelBody({ children }: { children: ReactNode }) {
  return <div className="space-y-5 px-4 pt-1 pb-5 md:px-6">{children}</div>;
}

/** Sticky footer: [Reset] [Apply]. */
export function FilterPanelFooter({
  onReset,
  resetDisabled,
  onApply,
  applyLabel = 'Apply filters',
  busy,
}: {
  onReset: () => void;
  resetDisabled: boolean;
  onApply: () => void;
  applyLabel?: string;
  busy?: boolean;
}) {
  return (
    <div className="sticky bottom-0 z-10 flex gap-2 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] md:px-6 md:pb-4">
      <Button
        type="button"
        variant="outline"
        disabled={resetDisabled}
        onClick={onReset}
      >
        Reset
      </Button>
      <Button
        type="button"
        className="flex-1"
        aria-busy={busy || undefined}
        onClick={onApply}
      >
        {applyLabel}
      </Button>
    </div>
  );
}

/** A labelled single-choice filter; '' is the "all" option. */
export function FilterSelectField({
  label,
  allLabel,
  options,
  value,
  onChange,
}: {
  label: string;
  allLabel: string;
  options: Array<{ value: string; label: string }>;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-[13px] font-semibold text-slate-900"
      >
        {label}
      </label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full"
      >
        <option value="">{allLabel}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** A labelled exact-value filter, e.g. a request ID; empty means any. */
export function FilterTextField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-2">
      <label
        htmlFor={id}
        className="block text-[13px] font-semibold text-slate-900"
      >
        {label}
      </label>
      <Input
        id={id}
        value={value}
        placeholder={placeholder}
        maxLength={200}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}
