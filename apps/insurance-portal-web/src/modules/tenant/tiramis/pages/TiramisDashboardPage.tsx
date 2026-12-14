import { TiramisMonitoringNav } from '../components/TiramisMonitoringNav';
import { useNavigate } from 'react-router-dom';
import { SectionCard } from '@/components/shared/DetailSections';
import { DashboardCard } from '@/components/shared/DashboardCard';
import { PageHeader } from '@/components/shared/PageHeader';
import { DataTable, type Column } from '@/components/data-table';
import { TiramisStatusBadge } from '../components/TiramisStatusBadge';
import { useTiramisDashboard, useTiramisDashboardTable } from '../hooks';
import type { TiramisTrackingRecord } from '../types';
import { formatDateTime } from '../utils';

export function TiramisDashboardPage() {
  const navigate = useNavigate();
  const { data } = useTiramisDashboard();
  const { tableProps } = useTiramisDashboardTable();

  const columns: Column<TiramisTrackingRecord>[] = [
    {
      key: 'status',
      header: 'Status',
      cell: (row) => <TiramisStatusBadge status={row.status} />,
    },
    {
      key: 'ref',
      header: 'Business Ref',
      cell: (row) => row.businessReference ?? '—',
    },
    {
      key: 'request',
      header: 'Request ID',
      defaultVisible: false,
      cell: (row) => row.tiramisRequestId ?? '—',
    },
    {
      key: 'type',
      header: 'Type',
      defaultVisible: false,
      cell: (row) => row.requestType ?? '—',
    },
    {
      key: 'created',
      header: 'Created',
      defaultVisible: false,
      cell: (row) => formatDateTime(row.createdAt),
    },
  ];

  const total = data?.total ?? data?.pagination?.total ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader title="TIRAMIS dashboard" />
      <TiramisMonitoringNav />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DashboardCard title="Total" value={total} />
        <DashboardCard
          title="Success Rate"
          value={(data?.summary?.successRate ?? 0) + '%'}
        />
        <DashboardCard
          title="Final Success"
          value={data?.summary?.finalSuccess ?? 0}
        />
        <DashboardCard title="Failed" value={data?.summary?.failed ?? 0} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <SectionCard
          title="By status"
          contentClassName="divide-y divide-slate-200"
        >
          {(data?.byStatus ?? []).slice(0, 8).map((item) => (
            <div
              key={item.status}
              className="flex items-center justify-between gap-2 py-2 text-sm"
            >
              <TiramisStatusBadge status={item.status ?? 'UNKNOWN'} />
              <span className="font-medium">{item.count}</span>
            </div>
          ))}
        </SectionCard>
        <SectionCard
          title="By request type"
          contentClassName="divide-y divide-slate-200"
        >
          {(data?.byRequestType ?? []).slice(0, 8).map((item) => (
            <div
              key={item.requestType}
              className="flex items-center justify-between text-sm"
            >
              <span>{item.requestType}</span>
              <span className="font-medium">{item.count}</span>
            </div>
          ))}
        </SectionCard>
        <SectionCard
          title="By source module"
          contentClassName="divide-y divide-slate-200"
        >
          {(data?.bySourceModule ?? []).slice(0, 8).map((item) => (
            <div
              key={item.sourceModule}
              className="flex items-center justify-between text-sm"
            >
              <span>{item.sourceModule}</span>
              <span className="font-medium">{item.count}</span>
            </div>
          ))}
        </SectionCard>
      </div>

      <DataTable
        title="Recent submissions"
        {...tableProps}
        columns={columns}
        rowActions={[
          {
            label: 'Open',
            onClick: (row) => navigate('/apps/tiramis/submissions/' + row.id),
          },
        ]}
        searchPlaceholder="Search business reference or request ID"
        emptyMessage="No submissions yet"
      />
    </div>
  );
}
