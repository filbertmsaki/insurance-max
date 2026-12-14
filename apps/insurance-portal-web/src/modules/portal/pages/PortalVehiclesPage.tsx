import {
  DataTable,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';

import { portalApi, type CustomerPortalVehicle } from '../api';

const COLUMNS: Column<CustomerPortalVehicle>[] = [
  {
    key: 'vehicle',
    header: 'Vehicle',
    cell: (vehicle) => (
      <div>
        <div className="font-medium text-slate-900">
          {vehicle.registration_no ?? 'Not registered'}
        </div>
        <div className="text-xs text-slate-500">
          {[vehicle.make, vehicle.model].filter(Boolean).join(' ') || 'Vehicle'}
        </div>
      </div>
    ),
  },
  {
    key: 'insurer',
    header: 'Insurer',
    cell: (vehicle) => vehicle.company_name,
  },
  {
    key: 'chassis',
    header: 'Chassis',
    hideOnMobile: true,
    cell: (vehicle) => vehicle.chassis_no ?? '—',
  },
  {
    key: 'expiry',
    header: 'Expiry',
    cell: (vehicle) => vehicle.latest_policy_expiry ?? '—',
  },
  {
    key: 'status',
    header: 'Status',
    cell: (vehicle) => (
      <StatusBadge status={vehicle.latest_policy_status ?? vehicle.status} />
    ),
  },
];

export function PortalVehiclesPage() {
  const { tableProps } = useServerTable<CustomerPortalVehicle>({
    queryKey: ['customer-marketplace', 'vehicles'],
    fetcher: (params, signal) => portalApi.pageCustomerVehicles(params, signal),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="My vehicles" />

      <DataTable
        {...tableProps}
        columns={COLUMNS}
        rowKey={(vehicle) => vehicle.id}
        searchPlaceholder="Search registration, chassis, make or model"
        emptyMessage="Vehicles will appear here after they are linked to your covers."
        showColumnVisibility={false}
      />
    </div>
  );
}
