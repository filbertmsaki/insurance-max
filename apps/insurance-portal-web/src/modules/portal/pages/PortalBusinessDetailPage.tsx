import { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';

import { ErrorState } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import {
  portalApi,
  type PortalAudience,
  type PortalBusinessRecord,
} from '../api';
import { usePageTitle } from '@/modules/shared/meta/page-title';

type PortalDetailResource =
  | 'quotations'
  | 'policies'
  | 'invoices'
  | 'receipts'
  | 'claims'
  | 'complaints'
  | 'requests'
  | 'customers'
  | 'commissions';

const titles: Record<PortalDetailResource, string> = {
  quotations: 'Quotation',
  policies: 'Policy',
  invoices: 'Invoice',
  receipts: 'Receipt',
  claims: 'Claim',
  complaints: 'Complaint',
  requests: 'Service request',
  customers: 'Customer',
  commissions: 'Commission',
};

const hiddenFields = new Set([
  'id',
  'payload',
  'attachments',
  'events',
  'payment_proof',
]);

export function PortalBusinessDetailPage({
  audience,
  resource,
}: {
  audience: PortalAudience;
  resource: PortalDetailResource;
}) {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['portal', audience, resource, id],
    enabled: Boolean(id),
    queryFn: () => portalApi.getBusinessRecord(audience, resource, id!),
  });
  const record = query.data;
  const title = titles[resource];
  usePageTitle(record && `${title} ${primaryReference(record)}`);
  const fields = useMemo(() => (record ? flattenRecord(record) : []), [record]);
  const attachments = arrayOfObjects(record?.attachments);
  const events = arrayOfObjects(record?.events);
  const paymentProof = objectRecord(record?.payment_proof);

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        meta={record ? primaryReference(record) : undefined}
        status={record ? <StatusBadge status={status(record)} /> : undefined}
      />

      {query.isError ? (
        <ErrorState
          description={`${title} could not be loaded.`}
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : !record ? (
        <Skeleton className="h-48 w-full" />
      ) : (
        <>
          <SectionCard title="Summary">
            <KeyValueGrid items={fields} />
          </SectionCard>

          {paymentProof ? (
            <SectionCard title="Payment proof">
              <KeyValueGrid items={flattenRecord(paymentProof)} />
            </SectionCard>
          ) : null}

          {attachments.length > 0 ? (
            <SectionCard title="Attachments" flush>
              <ul className="divide-y divide-slate-200">
                {attachments.map((attachment) => (
                  <li
                    key={String(attachment.id)}
                    className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-slate-900">
                        {text(attachment.original_file_name) ?? 'Attachment'}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {[
                          text(attachment.document_type),
                          text(attachment.mime_type),
                          date(attachment.created_at),
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        void portalApi.downloadRequestAttachment(
                          String(attachment.id),
                          text(attachment.original_file_name) ?? 'attachment',
                        )
                      }
                    >
                      <Download className="h-4 w-4" aria-hidden="true" />
                      Download
                    </Button>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}

          {events.length > 0 ? (
            <SectionCard title="Timeline" flush>
              <ol className="divide-y divide-slate-200">
                {events.map((event, index) => (
                  <li key={String(event.id ?? index)} className="px-5 py-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge
                        status={text(event.new_status) ?? 'UPDATE'}
                      />
                      <span className="text-xs text-slate-500">
                        {date(event.created_at)}
                      </span>
                    </div>
                    {text(event.message) ? (
                      <p className="mt-1.5 text-sm text-slate-700">
                        {text(event.message)}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            </SectionCard>
          ) : null}
        </>
      )}
    </div>
  );
}

function flattenRecord(record: Record<string, unknown>) {
  return Object.entries(record)
    .filter(([key, value]) => !hiddenFields.has(key) && value !== null)
    .map(([key, value]) => ({
      label: humanizeStatus(key),
      value: display(value),
    }))
    .filter((field) => field.value !== '-');
}

function display(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '-';
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? `${value.length} item(s)` : '-';
  }

  if (value instanceof Date) {
    return formatDateTime(value.toISOString());
  }

  if (typeof value === 'object') {
    const nested = value as Record<string, unknown>;
    return (
      text(nested.name) ??
      text(nested.policy_no) ??
      text(nested.quotation_no) ??
      text(nested.invoice_no) ??
      text(nested.customer_no) ??
      text(nested.id) ??
      '-'
    );
  }

  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return formatDateTime(value);
  }

  return String(value);
}

function primaryReference(record: PortalBusinessRecord) {
  return (
    text(record.request_no) ??
    text(record.policy_no) ??
    text(record.quotation_no) ??
    text(record.invoice_no) ??
    text(record.receipt_no) ??
    text(record.claim_no) ??
    text(record.complaint_no) ??
    text(record.customer_no) ??
    text(record.id) ??
    'Portal record detail'
  );
}

function status(record: PortalBusinessRecord) {
  return (
    text(record.status) ??
    text(record.policy_status) ??
    text(record.quotation_status) ??
    'UNKNOWN'
  );
}

function text(value: unknown) {
  const result = typeof value === 'string' ? value.trim() : value?.toString();
  return result || null;
}

function date(value: unknown) {
  return value ? formatDateTime(String(value)) : null;
}

function arrayOfObjects(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> =>
        Boolean(item && typeof item === 'object'),
      )
    : [];
}

function objectRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : null;
}
