import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { StatusBadge, humanizeStatus } from '@/components/shared/StatusBadge';
import type { SignatureRequestRecord } from '@/modules/tenant/engagement/api';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalAudience } from '../api';

const SIGNATURE_FILTER_KEYS = ['status'] as const;
type SignatureFilterKey = (typeof SIGNATURE_FILTER_KEYS)[number];

const STATUS_OPTIONS = [
  'SENT',
  'PARTIALLY_SIGNED',
  'COMPLETED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
].map((value) => ({ label: humanizeStatus(value), value }));

export function PortalSignaturesPage({
  audience,
}: {
  audience: PortalAudience;
}) {
  const basePath = `/apps/${audience}/signatures`;

  const { tableProps, state } = useServerTable<
    SignatureRequestRecord,
    SignatureFilterKey
  >({
    queryKey: ['portal', audience, 'signatures'],
    fetcher: (params, signal) =>
      portalApi.pageSignatures(audience, params, signal),
    filterKeys: SIGNATURE_FILTER_KEYS,
    defaultSortBy: 'created_at',
  });

  const columns: Column<SignatureRequestRecord>[] = [
    {
      key: 'request_no',
      header: 'Request',
      sortable: true,
      cell: (request) => (
        <Link
          to={`${basePath}/${request.id}`}
          className="font-medium text-slate-900 hover:text-blue-700"
        >
          {request.request_no}
        </Link>
      ),
    },
    {
      key: 'signature_provider',
      header: 'Provider',
      sortable: true,
      cell: (request) => request.signature_provider,
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (request) => <StatusBadge status={request.status} />,
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      cell: (request) => formatDateTime(request.created_at),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Signature requests" />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search signature requests…"
        filters={tableFilters(state.filters, [
          { key: 'status', label: 'Status', options: STATUS_OPTIONS },
        ])}
        emptyMessage="No signature requests."
      />
    </div>
  );
}
