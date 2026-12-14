import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { CheckCheck, ExternalLink } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import {
  StatusBadge,
  type StatusTone,
} from '@/components/shared/StatusBadge';
import {
  formatDateTime,
  safeInternalLink,
} from '@/modules/tenant/engagement/utils';

import {
  portalApi,
  type PortalAudience,
  type PortalNotificationRecord,
} from '../api';

const NOTIFICATION_FILTER_KEYS = ['unread_only'] as const;
type NotificationFilterKey = (typeof NOTIFICATION_FILTER_KEYS)[number];

const READ_OPTIONS = [{ label: 'Unread only', value: 'true' }];

function severityTone(severity: string | null | undefined): StatusTone {
  switch ((severity ?? '').toUpperCase()) {
    case 'CRITICAL':
    case 'ERROR':
    case 'HIGH':
      return 'danger';
    case 'WARNING':
    case 'MEDIUM':
      return 'warning';
    case 'SUCCESS':
      return 'success';
    case 'INFO':
      return 'info';
    default:
      return 'muted';
  }
}

const columns: Column<PortalNotificationRecord>[] = [
  {
    key: 'title',
    header: 'Notification',
    sortable: true,
    cell: (notification) => (
      <div className="space-y-0.5">
        <div className="font-medium text-slate-900">{notification.title}</div>
        <div className="text-[13px] text-slate-600">{notification.message}</div>
      </div>
    ),
  },
  {
    key: 'severity',
    header: 'Severity',
    sortable: true,
    cell: (notification) => (
      <StatusBadge
        status={notification.severity}
        tone={severityTone(notification.severity)}
      />
    ),
  },
  {
    key: 'read_at',
    header: 'Status',
    cell: (notification) =>
      notification.read_at ? (
        <StatusBadge status="READ" tone="muted" />
      ) : (
        <StatusBadge status="UNREAD" tone="info" />
      ),
  },
  {
    key: 'created_at',
    header: 'Created',
    sortable: true,
    cell: (notification) => formatDateTime(notification.created_at),
  },
];

export function PortalNotificationsPage({
  audience,
}: {
  audience: PortalAudience;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { tableProps, state } = useServerTable<
    PortalNotificationRecord,
    NotificationFilterKey
  >({
    queryKey: ['portal', audience, 'notifications'],
    fetcher: (params, signal) =>
      portalApi.pageNotifications(audience, params, signal),
    filterKeys: NOTIFICATION_FILTER_KEYS,
    defaultSortBy: 'created_at',
  });

  const readMutation = useMutation({
    mutationFn: (id: string) => portalApi.markNotificationRead(audience, id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['portal', audience, 'notifications'],
      });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Notifications" />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search notifications…"
        filters={tableFilters(state.filters, [
          {
            key: 'unread_only',
            label: 'Read state',
            options: READ_OPTIONS,
          },
        ])}
        rowActions={[
          {
            label: 'Mark read',
            icon: CheckCheck,
            hidden: (notification) => Boolean(notification.read_at),
            onClick: (notification) => readMutation.mutate(notification.id),
          },
          {
            label: 'Open',
            icon: ExternalLink,
            hidden: (notification) =>
              !safeInternalLink(notification.action_url),
            onClick: (notification) => {
              const link = safeInternalLink(notification.action_url);
              if (link) navigate(link);
            },
          },
        ]}
        emptyMessage="No notifications."
      />
    </div>
  );
}
