import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { foundationReadApi, type FoundationScope } from '../foundation/api';
import type { SetupOverview } from './api';
import { LedgerEvidencePicker } from './GuidedLedgerDraft';
import { availableEvidence } from './guidedSetup';

export function ExchangeRateDraft({
  scope,
  overview,
  ready,
  submit,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  ready: boolean;
  submit: (input: Record<string, unknown>) => void;
}) {
  const [contextId, setContext] = useState('');
  const [evidenceId, setEvidence] = useState('');
  const [fields, setFields] = useState({
    transactionCurrency: '',
    rate: '',
    rateDate: '',
    validTo: '',
    source: '',
    sourceReference: '',
  });
  const contexts = useQuery({
    queryKey: [
      'finance-setup-ledger',
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'CURRENCY_CONTEXT',
    ],
    queryFn: ({ signal }) =>
      foundationReadApi.documents(scope, 'CURRENCY_CONTEXT', signal),
    select: (rows) => rows.filter((row) => row.state === 'REVIEWED'),
  });
  const context =
    contexts.data?.find((row) => row.id === contextId) ??
    (contexts.data?.length === 1 ? contexts.data[0] : undefined);
  const detail = useQuery({
    queryKey: [
      'finance-setup-ledger',
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'detail',
      context?.id,
      context?.subject_hash,
    ],
    enabled: !!context,
    queryFn: ({ signal }) =>
      foundationReadApi.document(scope, context!, signal),
  });
  const payload = detail.data?.payload;
  const currencies = Object.keys(payload?.currencyScales ?? {}).filter(
    (code) => code !== payload?.functionalCurrency,
  );
  const sources = Array.isArray(payload?.rateSources)
    ? payload.rateSources.filter(
        (value): value is string => typeof value === 'string',
      )
    : [];
  const evidence = availableEvidence(overview).find(
    (item) => item.version_id === evidenceId,
  );
  const textField = (key: keyof typeof fields) => ({
    value: fields[key],
    onChange: (
      event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
    ) => setFields((current) => ({ ...current, [key]: event.target.value })),
  });
  const canSave =
    context &&
    evidence &&
    currencies.includes(fields.transactionCurrency) &&
    sources.includes(fields.source) &&
    fields.sourceReference.trim() &&
    /^(?:0|[1-9]\d{0,11})(?:\.\d{1,18})?$/.test(fields.rate) &&
    /[1-9]/.test(fields.rate) &&
    fields.rateDate &&
    fields.validTo > fields.rateDate;

  return (
    <div className="grid gap-3">
      {(contexts.isError || detail.isError) && (
        <p role="alert">Could not load the reviewed currency settings.</p>
      )}
      <label className="finance-field">
        Reviewed currency settings
        <NativeSelect
          value={context?.id ?? ''}
          onChange={(event) => setContext(event.target.value)}
        >
          <option value="">Select reviewed currency settings</option>
          {contexts.data?.map((row) => (
            <option key={row.id} value={row.id}>
              Version {row.version}
            </option>
          ))}
        </NativeSelect>
      </label>
      {payload && currencies.length === 0 && (
        <p className="text-sm">
          This book has no foreign currencies requiring exchange rates.
        </p>
      )}
      {!!currencies.length && (
        <>
          <label className="finance-field">
            Foreign currency
            <NativeSelect {...textField('transactionCurrency')}>
              <option value="">Select currency</option>
              {currencies.map((code) => (
                <option key={code}>{code}</option>
              ))}
            </NativeSelect>
          </label>
          <label className="finance-field">
            Exchange rate in {String(payload?.functionalCurrency)}
            <Input inputMode="decimal" {...textField('rate')} />
          </label>
          <label className="finance-field">
            Rate date
            <Input type="date" {...textField('rateDate')} />
          </label>
          <label className="finance-field">
            Rate valid until
            <Input type="date" {...textField('validTo')} />
          </label>
          <label className="finance-field">
            Reviewed rate source
            <NativeSelect {...textField('source')}>
              <option value="">Select a rate source</option>
              {sources.map((source) => (
                <option key={source}>{source}</option>
              ))}
            </NativeSelect>
          </label>
          <label className="finance-field">
            Rate source reference
            <Input {...textField('sourceReference')} />
          </label>
          <LedgerEvidencePicker
            label="Supporting exchange rate document"
            overview={overview}
            value={evidenceId}
            onChange={setEvidence}
          />
          <Button
            type="button"
            disabled={!ready || !canSave}
            onClick={() => {
              if (!context || !evidence) return;
              submit({
                ...fields,
                sourceReference: fields.sourceReference.trim(),
                contextId: context.id,
                contextHash: context.subject_hash,
                evidenceHash: evidence.sha256_hash,
              });
            }}
          >
            Save exchange rate for review
          </Button>
        </>
      )}
    </div>
  );
}
