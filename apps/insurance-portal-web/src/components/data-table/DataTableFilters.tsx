import { useState } from 'react';
import {
  FilterPanelBody,
  FilterPanelFooter,
  FilterSelectField,
  FilterTextField,
} from '@/components/ui/filter-panel';
import type { DataTableFilter } from './types';

/*
 * The table's filters inside the shared filter panel (sheet on phones, modal
 * from 768px). Choices are a draft until Apply.
 */

/**
 * Mounted only while the panel is open, so each opening starts from the
 * applied filters; closing without Apply drops the draft.
 */
export function DataTableFilterDraft({
  filters,
  onApply,
}: {
  filters: DataTableFilter[];
  onApply: (changes: Record<string, string>) => void;
}) {
  const [draft, setDraft] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      filters.map((filter) => [filter.key, filter.value ?? '']),
    ),
  );
  const anySet = Object.values(draft).some(Boolean);

  return (
    <>
      <FilterPanelBody>
        {filters.map((filter) => {
          const change = (value: string) =>
            setDraft((current) => ({ ...current, [filter.key]: value }));
          return filter.kind === 'text' ? (
            <FilterTextField
              key={filter.key}
              label={filter.label}
              placeholder={filter.placeholder}
              value={draft[filter.key] ?? ''}
              onChange={change}
            />
          ) : (
            <FilterSelectField
              key={filter.key}
              label={filter.label}
              allLabel={
                filter.placeholder ?? `All ${filter.label.toLowerCase()}`
              }
              options={filter.options ?? []}
              value={draft[filter.key] ?? ''}
              onChange={change}
            />
          );
        })}
      </FilterPanelBody>
      <FilterPanelFooter
        onReset={() =>
          setDraft(
            Object.fromEntries(filters.map((filter) => [filter.key, ''])),
          )
        }
        resetDisabled={!anySet}
        onApply={() => {
          const changes = Object.fromEntries(
            filters
              .map((filter) => [filter.key, (draft[filter.key] ?? '').trim()])
              .filter(
                ([key, value]) =>
                  (filters.find((filter) => filter.key === key)?.value ??
                    '') !== value,
              ),
          );
          onApply(changes);
        }}
      />
    </>
  );
}
