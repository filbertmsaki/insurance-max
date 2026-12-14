import { useNavigate } from 'react-router-dom';
import { Eye } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalBusinessRecord } from '../api';

const REQUEST_FILTER_KEYS = ['status', 'request_type'] as const;
type RequestFilterKey = (typeof REQUEST_FILTER_KEYS)[number];

const toOptions = (values: string[]) =>
  values.map((value) => ({ label: humanizeStatus(value), value }));
const STATUS_OPTIONS = toOptions([
  'DRAFT',
  'SUBMITTED',
  'IN_REVIEW',
  'ADDITIONAL_INFO_REQUIRED',
  'APPROVED',
  'REJECTED',
  'COMPLETED',
  'CANCELLED',
]);
const TYPE_OPTIONS = toOptions([
  'QUOTATION_ASSISTANCE',
  'ENDORSEMENT',
  'CANCELLATION',
  'RENEWAL',
  'CLAIM_NOTIFICATION',
  'PAYMENT_PROOF',
]);

const columns: Column<PortalBusinessRecord>[] = [
  {
    key: 'request_no',
    header: 'Request',
    cell: (request) => text(request.request_no),
  },
  { key: 'actor', header: 'Actor', cell: (request) => actorLabel(request) },
  {
    key: 'request_type',
    header: 'Type',
    cell: (request) => text(request.request_type),
  },
  {
    key: 'subject',
    header: 'Subject',
    hideOnMobile: true,
    cell: (request) => text(request.subject),
  },
  {
    key: 'submitted_at',
    header: 'Submitted',
    cell: (request) => date(request.submitted_at ?? request.created_at),
  },
  {
    key: 'status',
    header: 'Status',
    cell: (request) => (
      <StatusBadge
        status={status(request)}
        tone={
          status(request) === 'ADDITIONAL_INFO_REQUIRED' ? 'warning' : undefined
        }
      />
    ),
  },
];

export function PortalRequestsReviewPage() {
  const navigate = useNavigate();
  const { tableProps, state } = useServerTable<
    PortalBusinessRecord,
    RequestFilterKey
  >({
    queryKey: ['tenant', 'portal', 'requests'],
    fetcher: (params, signal) => portalApi.pageAdminRequests(params, signal),
    filterKeys: REQUEST_FILTER_KEYS,
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Portal requests" />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search request or subject"
        filters={tableFilters(state.filters, [
          { key: 'status', label: 'Status', options: STATUS_OPTIONS },
          { key: 'request_type', label: 'Type', options: TYPE_OPTIONS },
        ])}
        rowActions={[
          {
            label: 'Review',
            icon: Eye,
            onClick: (request) =>
              navigate(`/apps/portal-requests/${request.id}`),
          },
        ]}
        emptyMessage="No portal requests yet."
      />
    </div>
  );
}

function status(record: PortalBusinessRecord) {
  return text(record.status) ?? 'UNKNOWN';
}

function text(value: unknown) {
  const result = typeof value === 'string' ? value.trim() : value?.toString();
  return result || '—';
}

function date(value: unknown) {
  return value ? formatDateTime(String(value)) : '—';
}

function actorLabel(record: PortalBusinessRecord) {
  const actor = record.portal_actor as Record<string, unknown> | undefined;
  const intermediary = actor?.intermediary_company as
    | Record<string, unknown>
    | undefined;
  const customer = actor?.customer as Record<string, unknown> | undefined;
  const user = actor?.user as Record<string, unknown> | undefined;

  return (
    text(intermediary?.name) ||
    text(customer?.customer_no) ||
    text(user?.name) ||
    text(actor?.actor_type)
  );
}
