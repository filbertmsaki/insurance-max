import { Checkbox } from '@/components/ui/checkbox';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/shared/DetailSections';
import { Field } from '../journals/GlFields';
import { choices, currentRows, type Info, type Register } from './ap-model';
export function PaymentSchedule({
  registry,
  scope,
  date,
  branch,
  currency,
  identity,
  prepare,
}: {
  registry: Register;
  scope: { bookId?: string; legalEntityId?: string };
  date: string;
  branch: string;
  currency: string;
  identity: string;
  prepare: boolean;
}) {
  const [discounts, D] = useState(false),
    [selection, select] = useState<
      Record<string, { itemId: string; bankId: string; requestKey: string }>
    >({});
  const qc = useQueryClient(),
    key = [
      'ap-schedule',
      identity,
      scope.bookId,
      date,
      discounts,
      branch,
      currency,
    ];
  const due = useQuery({
    queryKey: key,
    enabled: !!date,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<Info[]>('/tenant/finance/payables/schedule', {
          params: {
            ...scope,
            payOn: date,
            discounts,
            branch: branch || undefined,
            currency: currency || undefined,
          },
          signal,
        })
      ).data,
  });
  const schedule = useMutation({
    mutationFn: () =>
      apiClient.post('/tenant/finance/payables/schedule', {
        scope,
        payOn: date,
        takeDiscount: discounts,
        selections: Object.values(selection),
      }),
    onSuccess: async () => {
      select({});
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['ap-schedule', identity] }),
        qc.invalidateQueries({ queryKey: ['accounts-payable', identity] }),
      ]);
    },
  });
  return (
    <SectionCard
      title="Open bills eligible for payment"
      contentClassName="space-y-3"
    >
      <label>
        <Checkbox
          className="finance-choice-control"
          checked={discounts}
          onCheckedChange={(checked) => {
            D(checked === true);
            select({});
          }}
        />{' '}
        Include bills eligible for early payment discounts
      </label>
      {due.isError && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(due.error)}
        </p>
      )}
      {due.data?.length === 0 && (
        <p className="text-sm text-slate-500">
          No unreserved bills are due for this selection.
        </p>
      )}
      {due.data?.map((r) => (
        <div
          className="flex flex-wrap items-center gap-3 border-b border-slate-100 py-2"
          key={r.id}
        >
          <label>
            <Checkbox
              className="finance-choice-control"
              disabled={!prepare}
              checked={!!selection[r.id]}
              onCheckedChange={(checked) => {
                const next = { ...selection };
                if (checked === true) {
                  const banks = currentRows(registry.records, 'BANK').filter(
                    (b) => b.party === r.party && b.currency === r.currency,
                  );
                  next[r.id] = {
                    itemId: r.id,
                    bankId: banks.length === 1 ? banks[0].id : '',
                    requestKey: crypto.randomUUID(),
                  };
                } else delete next[r.id];
                select(next);
              }}
            />{' '}
            {r.reference} · {r.currency} {r.available} · Due {r.dueDate}
          </label>
          {selection[r.id] && (
            <Field
              label="Pay to account"
              value={selection[r.id].bankId}
              options={choices(
                currentRows(registry.records, 'BANK').filter(
                  (b) => b.party === r.party && b.currency === r.currency,
                ),
              )}
              change={(bankId) =>
                select({ ...selection, [r.id]: { ...selection[r.id], bankId } })
              }
            />
          )}
        </div>
      ))}
      {prepare && (
        <div className="flex justify-end">
          <Button
            disabled={
              schedule.isPending ||
              !Object.keys(selection).length ||
              Object.values(selection).some((x) => !x.bankId)
            }
            onClick={() => schedule.mutate()}
          >
            Prepare selected payment requests
          </Button>
        </div>
      )}
      {schedule.isSuccess && (
        <p role="status" className="finance-form-success">
          Payment requests are ready for independent approval.
        </p>
      )}
      {schedule.isError && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(schedule.error)}
        </p>
      )}
    </SectionCard>
  );
}
