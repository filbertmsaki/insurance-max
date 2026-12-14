import { Link } from 'react-router-dom';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { StatusBadge } from '@/components/shared/StatusBadge';
import type { CommunicationThreadRecord } from '@/modules/tenant/engagement/api';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalAudience } from '../api';

const THREAD_FILTER_KEYS = ['status'] as const;
type ThreadFilterKey = (typeof THREAD_FILTER_KEYS)[number];

const STATUS_OPTIONS = [
  { label: 'Open', value: 'OPEN' },
  { label: 'Closed', value: 'CLOSED' },
];

export function PortalMessagesPage({ audience }: { audience: PortalAudience }) {
  const basePath = `/apps/${audience}/messages`;

  const { tableProps, state } = useServerTable<
    CommunicationThreadRecord,
    ThreadFilterKey
  >({
    queryKey: ['portal', audience, 'messages'],
    fetcher: (params, signal) =>
      portalApi.pageMessages(audience, params, signal),
    filterKeys: THREAD_FILTER_KEYS,
    defaultSortBy: 'updated_at',
  });

  const columns: Column<CommunicationThreadRecord>[] = [
    {
      key: 'subject',
      header: 'Thread',
      sortable: true,
      cell: (thread) => (
        <div className="space-y-0.5">
          <Link
            to={`${basePath}/${thread.id}`}
            className="font-medium text-slate-900 hover:text-blue-700"
          >
            {thread.subject}
          </Link>
          <div className="text-xs text-slate-500">{thread.thread_no}</div>
        </div>
      ),
    },
    {
      key: 'thread_type',
      header: 'Type',
      sortable: true,
      cell: (thread) => thread.thread_type,
    },
    {
      key: 'status',
      header: 'Status',
      cell: (thread) => {
        const status = thread.closed_at ? 'CLOSED' : 'OPEN';
        return <StatusBadge status={status} />;
      },
    },
    {
      key: 'updated_at',
      header: 'Updated',
      sortable: true,
      cell: (thread) => formatDateTime(thread.updated_at),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader title="Messages" />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search conversations…"
        filters={tableFilters(state.filters, [
          { key: 'status', label: 'Status', options: STATUS_OPTIONS },
        ])}
        emptyMessage="No conversations yet."
      />
    </div>
  );
}
