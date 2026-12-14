import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Pencil, Trash2, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionCard, KeyValueGrid } from '@/components/shared/DetailSections';
import { EmptyState } from '@/components/shared/ContentStates';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { sharedUnderwritePaths } from '@/modules/tenant/underwrite/paths';
import { CustomerStatusBadge } from '../components/CustomerStatusBadge';
import {
  useCustomer,
  useCustomerAuditHistory,
  useCustomerVersions,
  useDeleteCustomer,
  useRestoreCustomer,
  getCustomerDisplayName,
} from '../hooks';
import { useMotorVehiclesByCustomer } from '@/modules/tenant/motor/hooks';
import { usePageTitle } from '@/modules/shared/meta/page-title';
import { hasPermission } from '@/lib/auth/permissions';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';

function maskIdentifier(value: string | null | undefined) {
  if (!value) return '—';
  const suffix = value.slice(-4);
  return `${'*'.repeat(Math.max(4, value.length - 4))}${suffix}`;
}

function formatDateTime(value: string | Date | null | undefined) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString();
}

function humanize(value: string) {
  const words = value.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function snapshotLabel(snapshot: Record<string, unknown>) {
  return (
    String(snapshot.displayName ?? '') ||
    String(snapshot.companyName ?? '') ||
    [snapshot.firstName, snapshot.middleName, snapshot.lastName]
      .filter(Boolean)
      .join(' ') ||
    'Customer snapshot'
  );
}

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: customer, isLoading } = useCustomer(id);
  usePageTitle(customer && `Customer ${getCustomerDisplayName(customer)}`);
  const { data: versions = [] } = useCustomerVersions(id);
  const user = useAuthStore((state) => state.user);
  const canReadAudit = hasPermission(user, 'customers:audit-history:read');
  const { data: auditHistory = [] } = useCustomerAuditHistory(
    canReadAudit ? id : undefined,
  );
  const { data: customerVehicles } = useMotorVehiclesByCustomer(id);
  const deleteMutation = useDeleteCustomer();
  const restoreMutation = useRestoreCustomer();

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[500px] w-full" />
      </div>
    );
  }

  if (!customer) {
    return (
      <>
        <PageHeader title="Customer" />
        <EmptyState
          title="Customer not found"
          action={
            <Button
              variant="outline"
              onClick={() => navigate(sharedUnderwritePaths.customers)}
            >
              Back to customers
            </Button>
          }
        />
      </>
    );
  }

  const customerName = getCustomerDisplayName(customer);
  const vehicles = customerVehicles?.data ?? [];
  const currentVersion =
    versions.find((version) => version.is_current_version)?.version_number ??
    1;

  return (
    <div className="space-y-5">
      <PageHeader
        title={customerName}
        status={<CustomerStatusBadge status={customer.status} />}
        meta={`${customer.customer_no} · ${humanize(customer.customer_type)}`}
        action={
          <>
            <Button
              variant="outline"
              onClick={() => setRestoreOpen(true)}
              disabled={customer.status === 'ACTIVE'}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Restore
            </Button>
            <Button variant="outline" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Archive
            </Button>
            <Button
              onClick={() =>
                navigate(sharedUnderwritePaths.customerEdit(customer.id))
              }
            >
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Overview">
          <KeyValueGrid
            columns={2}
            items={[
              { label: 'Customer no.', value: customer.customer_no },
              { label: 'Type', value: humanize(customer.customer_type) },
              { label: 'Status', value: humanize(customer.status) },
              { label: 'Current version', value: currentVersion },
            ]}
          />
        </SectionCard>

        <SectionCard title="Identification">
          <KeyValueGrid
            columns={2}
            items={[
              { label: 'ID type', value: customer.id_type || '—' },
              { label: 'ID number', value: maskIdentifier(customer.id_number) },
              { label: 'NIN', value: maskIdentifier(customer.nida_no) },
              { label: 'Voter no.', value: maskIdentifier(customer.voter_no) },
              {
                label: 'Passport',
                value: maskIdentifier(customer.passport_no),
              },
              { label: 'TIN', value: maskIdentifier(customer.tin) },
              {
                label: 'Incorporation cert.',
                value: maskIdentifier(customer.incorporation_certificate_no),
              },
            ]}
          />
        </SectionCard>

        <SectionCard title="Contact">
          <KeyValueGrid
            columns={2}
            items={[
              { label: 'Phone', value: customer.phone || '—' },
              { label: 'Email', value: customer.email || '—' },
              {
                label: 'Alternate phone',
                value: customer.alternate_phone || '—',
              },
              { label: 'Contact name', value: customer.contact_name || '—' },
              { label: 'Contact role', value: customer.contact_role || '—' },
              { label: 'Contact phone', value: customer.contact_phone || '—' },
              { label: 'Contact email', value: customer.contact_email || '—' },
            ]}
          />
        </SectionCard>

        <SectionCard title="Address">
          <KeyValueGrid
            columns={2}
            items={[
              { label: 'Country', value: customer.country || '—' },
              { label: 'Country code', value: customer.country_code || '—' },
              { label: 'Region', value: customer.region || '—' },
              { label: 'District', value: customer.district || '—' },
              { label: 'Ward', value: customer.ward || '—' },
              { label: 'Street', value: customer.street || '—' },
              {
                label: 'Postal address',
                value: customer.postal_address || '—',
              },
            ]}
          />
        </SectionCard>

        <SectionCard
          title={
            customer.customer_type === 'INDIVIDUAL'
              ? 'Personal details'
              : 'Company details'
          }
        >
          <KeyValueGrid
            columns={2}
            items={
              customer.customer_type === 'INDIVIDUAL'
                ? [
                    { label: 'First name', value: customer.first_name || '—' },
                    {
                      label: 'Middle name',
                      value: customer.middle_name || '—',
                    },
                    { label: 'Last name', value: customer.last_name || '—' },
                    { label: 'Gender', value: customer.gender || '—' },
                    {
                      label: 'Date of birth',
                      value: customer.date_of_birth || '—',
                    },
                    {
                      label: 'Nationality',
                      value: customer.nationality || '—',
                    },
                  ]
                : [
                    {
                      label: 'Company name',
                      value: customer.company_name || '—',
                    },
                    {
                      label: 'Registration no.',
                      value: customer.registration_no || '—',
                    },
                    {
                      label: 'Incorporation cert. no.',
                      value: customer.incorporation_certificate_no || '—',
                    },
                    { label: 'TIN', value: customer.tin || '—' },
                    { label: 'VRN', value: customer.vrn || '—' },
                  ]
            }
          />
        </SectionCard>

        <SectionCard
          title="Vehicles"
          flush
          action={
            (customerVehicles?.pagination.total ?? 0) > 5 ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  navigate(
                    `${sharedUnderwritePaths.motorVehicles}?customer_id=${customer.id}`,
                  )
                }
              >
                View all vehicles
              </Button>
            ) : undefined
          }
        >
          {vehicles.length === 0 ? (
            <EmptyState title="No vehicles linked to this customer" />
          ) : (
            <ul className="divide-y divide-slate-200">
              {vehicles.map((vehicle) => (
                <li key={vehicle.id}>
                  <Link
                    to={sharedUnderwritePaths.motorVehicleDetail(vehicle.id)}
                    className="block px-5 py-3 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-slate-900">
                        {vehicle.registration_no ??
                          vehicle.chassis_no ??
                          vehicle.id}
                      </span>
                      <StatusBadge status={vehicle.status} />
                    </div>
                    <div className="mt-0.5 text-[13px] text-slate-600">
                      {[vehicle.make, vehicle.model, vehicle.manufacture_year]
                        .filter(Boolean)
                        .join(' ') || 'Vehicle details pending'}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      Verification:{' '}
                      {humanize(vehicle.verification_status ?? 'NOT_VERIFIED')}
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>

      <SectionCard title="Version history" flush>
        {versions.length === 0 ? (
          <EmptyState title="No versions recorded" />
        ) : (
          <ul className="divide-y divide-slate-200">
            {versions.map((version) => (
              <li
                key={version.id ?? version.version_number}
                className="px-5 py-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-medium text-slate-900">
                    Version {version.version_number}
                    {version.is_current_version ? ' - Current' : ''}
                  </div>
                  <span className="text-xs text-slate-500">
                    {formatDateTime(version.created_at)}
                  </span>
                </div>
                <div className="mt-1 grid gap-1 text-[13px] text-slate-600 md:grid-cols-3">
                  <span>{snapshotLabel(version.customer_snapshot)}</span>
                  <span>
                    ID:{' '}
                    {maskIdentifier(
                      String(
                        version.customer_snapshot.primaryIdNumber ??
                          version.customer_snapshot.idNumber ??
                          '',
                      ),
                    )}
                  </span>
                  <span>
                    Phone:{' '}
                    {String(
                      version.customer_snapshot.primaryPhone ??
                        version.customer_snapshot.phone ??
                        '—',
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {canReadAudit && (
        <SectionCard title="Audit history" flush>
          {auditHistory.length === 0 ? (
            <EmptyState title="No audit entries available" />
          ) : (
            <ul className="divide-y divide-slate-200">
              {auditHistory.map((entry) => (
                <li key={entry.id} className="px-5 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium text-slate-900">
                      {humanize(entry.action)}
                    </div>
                    <span className="text-xs text-slate-500">
                      {formatDateTime(entry.created_at)}
                    </span>
                  </div>
                  <div className="mt-1 text-[13px] text-slate-600">
                    Fields changed:{' '}
                    {entry.fields_changed?.length
                      ? entry.fields_changed.join(', ')
                      : 'None'}
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500">
                    Source: {humanize(entry.source)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Archive customer?"
        description="The customer will be archived. Historical policyholder snapshots are kept."
        confirmLabel="Archive customer"
        loading={deleteMutation.isPending}
        onConfirm={() =>
          deleteMutation.mutate(customer.id, {
            onSuccess: () => navigate(sharedUnderwritePaths.customers),
          })
        }
      />

      <ConfirmDialog
        open={restoreOpen}
        onOpenChange={setRestoreOpen}
        variant="default"
        title="Restore customer?"
        description="The customer will become active again."
        confirmLabel="Restore customer"
        loading={restoreMutation.isPending}
        onConfirm={() =>
          restoreMutation.mutate(customer.id, {
            onSuccess: () => setRestoreOpen(false),
          })
        }
      />
    </div>
  );
}
