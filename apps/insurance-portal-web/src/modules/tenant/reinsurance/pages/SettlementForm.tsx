import { NativeSelect } from '@/components/ui/native-select';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { reinsuranceApi } from '../api';

const types = [
  ['PREMIUM', 'Premium'],
  ['CLAIM_RECOVERY', 'Claim recovery'],
  ['COMMISSION', 'Commission'],
  ['NET_ACCOUNT', 'Net account'],
  ['ADJUSTMENT', 'Adjustment'],
];

export function SettlementForm({ identity }: { identity: string }) {
  const cache = useQueryClient();
  const [requestKey, setRequestKey] = useState(() => crypto.randomUUID());
  const [open, setOpen] = useState(false);
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const [party, setParty] = useState('');
  const [type, setType] = useState('PREMIUM');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('OUT');
  const [method, setMethod] = useState('');
  const [currency, setCurrency] = useState('');
  const [gross, setGross] = useState('');
  const [deduction, setDeduction] = useState('');
  const options = useQuery({
    queryKey: ['reinsurance', 'settlement-options', identity],
    enabled: open,
    queryFn: ({ signal }) => reinsuranceApi.settlementOptions(signal),
  });
  const data = options.data;
  const methods =
    data?.methods.filter(
      (r) =>
        r.direction === 'BOTH' ||
        r.direction === (direction === 'IN' ? 'INCOMING' : 'OUTGOING'),
    ) ?? [];
  const selected =
    methods.find((m) => m.method === method)?.method ??
    (methods.length === 1 ? methods[0].method : '');
  const create = useMutation({
    mutationFn: () =>
      reinsuranceApi.createSettlement({
        request_key: requestKey,
        finance_dimensions: Object.fromEntries(
          Object.entries({
            ...(data?.activeBranch ? { BRANCH: data.activeBranch } : {}),
            ...dimensions,
          }).filter(([, value]) => !!value),
        ),
        counterparty_company_id: party,
        settlement_type: type,
        cash_direction: direction,
        currency: currency || data!.functionalCurrency,
        gross_amount: gross,
        deduction_amount: deduction || '0',
        payment_method: selected,
      }),
    onSuccess: async () => {
      setRequestKey(crypto.randomUUID());
      setGross('');
      setDeduction('');
      await cache.invalidateQueries({
        queryKey: ['reinsurance', 'settlements'],
      });
    },
  });
  const selectClass =
    'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
  return (
    <details
      className="rounded-lg border p-4"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">
        New reinsurance settlement
      </summary>
      {options.isLoading && open && (
        <p role="status">Loading settlement options…</p>
      )}
      {options.error && <p role="alert">{getApiErrorMessage(options.error)}</p>}
      {data && (
        <form
          className="mt-4 grid gap-4 md:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (party && selected && !create.isPending) create.mutate();
          }}
        >
          <label>
            Counterparty
            <NativeSelect
              className={selectClass}
              value={party}
              required
              onChange={(e) => setParty(e.target.value)}
            >
              <option value="">Select counterparty</option>
              {data.counterparties.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Settlement type
            <NativeSelect
              className={selectClass}
              value={type}
              onChange={(e) => {
                const kind = e.target.value;
                setType(kind);
                if (kind === 'PREMIUM' || kind === 'CLAIM_RECOVERY') {
                  setDirection(kind === 'CLAIM_RECOVERY' ? 'IN' : 'OUT');
                  setMethod('');
                }
              }}
            >
              {types.map(([v, label]) => (
                <option key={v} value={v}>
                  {label}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Cash direction
            <NativeSelect
              className={selectClass}
              value={direction}
              onChange={(e) => {
                setDirection(e.target.value as 'IN' | 'OUT');
                setMethod('');
              }}
            >
              <option value="OUT">Outgoing payment</option>
              <option value="IN">Incoming receipt</option>
            </NativeSelect>
          </label>
          <label>
            Currency
            <NativeSelect
              className={selectClass}
              value={currency || data.functionalCurrency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {data.currencies.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </NativeSelect>
          </label>
          <label>
            Gross amount
            <Input
              required
              type="number"
              step="0.01"
              min="0.01"
              value={gross}
              onChange={(e) => setGross(e.target.value)}
            />
          </label>
          <label>
            Deduction
            <Input
              type="number"
              step="0.01"
              min="0"
              value={deduction}
              onChange={(e) => setDeduction(e.target.value)}
            />
          </label>
          <label>
            Payment method
            <NativeSelect
              className={selectClass}
              value={selected}
              required
              onChange={(e) => setMethod(e.target.value)}
            >
              <option value="">Select payment method</option>
              {methods.map((m) => (
                <option key={m.method} value={m.method}>
                  {m.method.replaceAll('_', ' ')} · {m.accountCode}
                </option>
              ))}
            </NativeSelect>
          </label>
          {data.dimensions.map((field) => {
            const value =
              dimensions[field.code] ??
              (field.code === 'BRANCH' ? (data.activeBranch ?? '') : '');
            const setValue = (v: string) =>
              setDimensions((all) => ({ ...all, [field.code]: v }));
            return (
              <label key={field.code}>
                {field.label}
                {field.options ? (
                  <NativeSelect
                    className={selectClass}
                    value={value}
                    required={field.required}
                    onChange={(e) => setValue(e.target.value)}
                  >
                    <option value="">Select {field.label.toLowerCase()}</option>
                    {field.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  <Input
                    value={value}
                    required={field.required}
                    onChange={(e) => setValue(e.target.value)}
                  />
                )}
              </label>
            );
          })}
          {!data.counterparties.length && (
            <p role="status">
              A treaty participant, premium account or recovery is needed to
              select a counterparty.
            </p>
          )}
          <div className="self-end">
            <Button
              type="submit"
              disabled={!selected || !party || !gross || create.isPending}
            >
              Create draft
            </Button>
          </div>
        </form>
      )}
      {create.error && <p role="alert">{getApiErrorMessage(create.error)}</p>}
      {create.data && (
        <p role="status">Created settlement {create.data.settlement_no}.</p>
      )}
    </details>
  );
}
