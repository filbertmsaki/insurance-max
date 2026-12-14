import type { FormEvent } from 'react';
import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download } from 'lucide-react';
import { toast } from 'sonner';

import { ErrorState } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  StatusBadge,
  humanizeStatus,
  type StatusTone,
} from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatDateTime } from '@/modules/tenant/engagement/utils';
import { getApiErrorMessage } from '@/lib/api-error';

import {
  portalApi,
  type PortalBusinessRecord,
  type PortalRequestStatus,
} from '../api';
import { usePageTitle } from '@/modules/shared/meta/page-title';

const reviewStatuses: PortalRequestStatus[] = [
  'IN_REVIEW',
  'ADDITIONAL_INFO_REQUIRED',
  'APPROVED',
  'REJECTED',
];

export function PortalRequestReviewDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [nextStatus, setNextStatus] =
    useState<PortalRequestStatus>('IN_REVIEW');
  const [reason, setReason] = useState('');
  const [completion, setCompletion] = useState({
    result_type: '',
    result_id: '',
    result_reference: '',
    reason: '',
  });
  const [paymentReason, setPaymentReason] = useState('');

  const query = useQuery({
    queryKey: ['tenant', 'portal', 'requests', id],
    enabled: Boolean(id),
    queryFn: () => portalApi.getAdminRequest(id!),
  });
  usePageTitle(
    text(query.data?.request_no) && `Request ${text(query.data?.request_no)}`,
  );

  const record = query.data;
  const fields = useMemo(() => (record ? flattenRecord(record) : []), [record]);
  const attachments = arrayOfObjects(record?.attachments);
  const events = arrayOfObjects(record?.events);
  const paymentProof = objectRecord(record?.payment_proof);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: ['tenant', 'portal', 'requests'],
      }),
      queryClient.invalidateQueries({
        queryKey: ['tenant', 'portal', 'requests', id],
      }),
    ]);
  };

  const transitionMutation = useMutation({
    mutationFn: () =>
      portalApi.transitionAdminRequest(id!, {
        status: nextStatus,
        reason: reason.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success('Request status updated');
      setReason('');
      await invalidate();
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const completeMutation = useMutation({
    mutationFn: () =>
      portalApi.completeAdminRequest(id!, {
        result_type: completion.result_type.trim() || undefined,
        result_id: completion.result_id.trim() || undefined,
        result_reference: completion.result_reference.trim() || undefined,
        reason: completion.reason.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success('Request completed');
      await invalidate();
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const paymentMutation = useMutation({
    mutationFn: (status: 'VERIFIED' | 'REJECTED') =>
      portalApi.reviewPaymentProof(id!, {
        status,
        reason: paymentReason.trim() || undefined,
      }),
    onSuccess: async (_, status) => {
      toast.success(
        status === 'VERIFIED'
          ? 'Payment proof verified'
          : 'Payment proof rejected',
      );
      setPaymentReason('');
      await invalidate();
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const submitTransition = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    transitionMutation.mutate();
  };

  const submitCompletion = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    completeMutation.mutate();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={text(record?.request_no) ?? 'Request review'}
        meta={text(record?.subject) ?? undefined}
        status={
          record ? (
            <StatusBadge
              status={status(record)}
              tone={requestTone(status(record))}
            />
          ) : undefined
        }
      />

      {query.isError ? (
        <ErrorState
          description="This portal request could not be loaded."
          onRetry={() => {
            void query.refetch();
          }}
        />
      ) : !record ? (
        <div className="space-y-5">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : (
        <>
          <SectionCard title="Summary">
            <KeyValueGrid items={fields} />
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Review decision">
              <form className="space-y-4" onSubmit={submitTransition}>
                <div className="space-y-2">
                  <Label htmlFor="portal-request-status">Status</Label>
                  <Select
                    value={nextStatus}
                    onValueChange={(value) =>
                      setNextStatus(value as PortalRequestStatus)
                    }
                  >
                    <SelectTrigger id="portal-request-status">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {reviewStatuses.map((item) => (
                        <SelectItem key={item} value={item}>
                          {humanizeStatus(item)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="portal-request-reason">Reason</Label>
                  <Textarea
                    id="portal-request-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    placeholder="Required when requesting information or rejecting."
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={transitionMutation.isPending}>
                    Apply decision
                  </Button>
                </div>
              </form>
            </SectionCard>

            <SectionCard title="Complete request">
              <form className="space-y-4" onSubmit={submitCompletion}>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="portal-result-type">Result type</Label>
                    <Input
                      id="portal-result-type"
                      value={completion.result_type}
                      onChange={(event) =>
                        setCompletion((current) => ({
                          ...current,
                          result_type: event.target.value,
                        }))
                      }
                      placeholder="CLAIM, RECEIPT, ENDORSEMENT"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="portal-result-id">Result ID</Label>
                    <Input
                      id="portal-result-id"
                      value={completion.result_id}
                      onChange={(event) =>
                        setCompletion((current) => ({
                          ...current,
                          result_id: event.target.value,
                        }))
                      }
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="portal-result-ref">Result reference</Label>
                    <Input
                      id="portal-result-ref"
                      value={completion.result_reference}
                      onChange={(event) =>
                        setCompletion((current) => ({
                          ...current,
                          result_reference: event.target.value,
                        }))
                      }
                      placeholder="Official receipt, claim, endorsement, or renewal reference"
                    />
                  </div>
                  <div className="space-y-2 sm:col-span-2">
                    <Label htmlFor="portal-complete-reason">Note</Label>
                    <Textarea
                      id="portal-complete-reason"
                      value={completion.reason}
                      onChange={(event) =>
                        setCompletion((current) => ({
                          ...current,
                          reason: event.target.value,
                        }))
                      }
                    />
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button type="submit" disabled={completeMutation.isPending}>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    Complete
                  </Button>
                </div>
              </form>
            </SectionCard>
          </div>

          {paymentProof ? (
            <SectionCard title="Payment proof">
              <div className="space-y-4">
                <KeyValueGrid items={flattenRecord(paymentProof)} />
                <div className="space-y-2">
                  <Label htmlFor="payment-review-reason">Review note</Label>
                  <Textarea
                    id="payment-review-reason"
                    value={paymentReason}
                    onChange={(event) => setPaymentReason(event.target.value)}
                  />
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => paymentMutation.mutate('REJECTED')}
                    disabled={paymentMutation.isPending}
                  >
                    Reject proof
                  </Button>
                  <Button
                    type="button"
                    onClick={() => paymentMutation.mutate('VERIFIED')}
                    disabled={paymentMutation.isPending}
                  >
                    Verify proof
                  </Button>
                </div>
              </div>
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
                        void portalApi.downloadAdminRequestAttachment(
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
                        tone={
                          text(event.new_status)
                            ? requestTone(text(event.new_status)!)
                            : 'muted'
                        }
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

function requestTone(value: string): StatusTone | undefined {
  return value === 'ADDITIONAL_INFO_REQUIRED' ? 'warning' : undefined;
}

const hiddenFields = new Set([
  'id',
  'payload',
  'attachments',
  'events',
  'payment_proof',
]);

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
  if (value === null || value === undefined || value === '') return '-';
  if (Array.isArray(value))
    return value.length ? `${value.length} item(s)` : '-';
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

function status(record: PortalBusinessRecord) {
  return text(record.status) ?? 'UNKNOWN';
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
