import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';

type DimensionField = {
  code: string;
  label: string;
  required: boolean;
  options?: { value: string; label: string }[];
};
export function DocumentDimensions({
  kind,
  documentId,
  values,
  onChange,
}: {
  kind: 'invoice' | 'receipt';
  documentId: string;
  values: Record<string, string>;
  onChange: (v: Record<string, string>) => void;
}) {
  const fields = useQuery({
    queryKey: ['finance', 'document-dimensions', kind, documentId],
    queryFn: async () =>
      (
        await apiClient.get<DimensionField[]>(
          '/tenant/finance/document-dimensions/' + kind,
        )
      ).data,
  });
  if (fields.isError)
    return (
      <p role="alert" className="finance-form-error">The book’s financial dimensions could not be loaded.</p>
    );
  if (!fields.data?.length) return null;
  const update = (key: string, value: string) => {
    const next = { ...values };
    if (value) next[key] = value;
    else delete next[key];
    onChange(next);
  };
  return (
    <fieldset className="finance-form-section grid w-full gap-3 sm:grid-cols-2">
      <legend className="font-medium">Financial dimensions</legend>
      {fields.data.map((f) => (
        <label className="finance-field" key={f.code}>
          {f.label}
          {f.required ? ' (required)' : ''}
          {f.options ? (
            <NativeSelect
              containerClassName="finance-select"
              value={values[f.code] ?? ''}
              onChange={(e) => update(f.code, e.target.value)}
            >
              <option value="">Use document value</option>
              {f.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </NativeSelect>
          ) : (
            <Input
              value={values[f.code] ?? ''}
              maxLength={200}
              onChange={(e) => update(f.code, e.target.value)}
            />
          )}
        </label>
      ))}
    </fieldset>
  );
}
