import { useQuery } from '@tanstack/react-query';
import {
  BellRing,
  Building2,
  CarFront,
  Files,
  MessageSquareText,
  PenLine,
  ShieldCheck,
} from 'lucide-react';

import { DashboardCard } from '@/components/shared/DashboardCard';
import { EmptyState, ErrorState } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalAudience } from '../api';

export function PortalDashboardPage({
  audience,
}: {
  audience: PortalAudience;
}) {
  const isCustomer = audience === 'customer';
  const profileQuery = useQuery({
    queryKey: ['portal', audience, 'profile'],
    queryFn: () => portalApi.getProfile(audience),
    enabled: !isCustomer,
  });
  const documentsQuery = useQuery({
    queryKey: ['portal', audience, 'documents'],
    queryFn: () => portalApi.listDocuments(audience),
    enabled: !isCustomer,
  });
  const notificationsQuery = useQuery({
    queryKey: ['portal', audience, 'notifications'],
    queryFn: () => portalApi.listNotifications(audience),
    enabled: !isCustomer,
  });
  const messagesQuery = useQuery({
    queryKey: ['portal', audience, 'messages'],
    queryFn: () => portalApi.listMessages(audience),
    enabled: !isCustomer,
  });
  const signaturesQuery = useQuery({
    queryKey: ['portal', audience, 'signatures'],
    queryFn: () => portalApi.listSignatures(audience),
    enabled: !isCustomer,
  });
  const companiesQuery = useQuery({
    queryKey: ['customer-marketplace', 'companies'],
    queryFn: () => portalApi.listCustomerCompanies(),
    enabled: isCustomer,
  });
  const vehiclesQuery = useQuery({
    queryKey: ['customer-marketplace', 'vehicles'],
    queryFn: () => portalApi.listCustomerVehicles(),
    enabled: isCustomer,
  });

  const unreadNotifications = (notificationsQuery.data ?? []).filter(
    (item) => !item.read_at,
  );
  const openThreads = (messagesQuery.data ?? []).filter(
    (item) => !item.closed_at,
  );
  const pendingSignatures = (signaturesQuery.data ?? []).filter((item) =>
    ['DRAFT', 'SENT', 'PARTIALLY_SIGNED'].includes(item.status),
  );

  if (isCustomer) {
    return (
      <div className="space-y-5">
        <PageHeader title="Dashboard" />

        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <DashboardCard
            title="Available insurers"
            value={companiesQuery.data?.length ?? 0}
            icon={Building2}
            loading={companiesQuery.isLoading}
          />
          <DashboardCard
            title="My vehicles"
            value={vehiclesQuery.data?.length ?? 0}
            icon={CarFront}
            tone="info"
            loading={vehiclesQuery.isLoading}
          />
          <DashboardCard
            title="Active policies"
            value={
              (vehiclesQuery.data ?? []).filter((vehicle) =>
                ['ACTIVE', 'ISSUED', 'IN_FORCE'].includes(
                  String(vehicle.latest_policy_status ?? '').toUpperCase(),
                ),
              ).length
            }
            icon={ShieldCheck}
            tone="success"
            loading={vehiclesQuery.isLoading}
          />
        </section>

        <SectionCard title="Insurance companies" flush>
          {companiesQuery.isError ? (
            <ErrorState
              description="Insurance companies could not be loaded."
              onRetry={() => {
                void companiesQuery.refetch();
              }}
            />
          ) : companiesQuery.isLoading ? (
            <ListSkeleton />
          ) : (companiesQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No companies available" />
          ) : (
            <ul className="divide-y divide-slate-200">
              {companiesQuery.data?.slice(0, 5).map((company) => (
                <li
                  key={company.id}
                  className="flex items-start justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900">
                      {company.name}
                    </div>
                    <div className="mt-0.5 text-[13px] text-slate-500">
                      {company.contact_phone ??
                        company.contact_email ??
                        company.website ??
                        ''}
                    </div>
                  </div>
                  {company.tira_ready ? (
                    <StatusBadge status="READY" tone="success" />
                  ) : (
                    <StatusBadge status="UNAVAILABLE" tone="muted" />
                  )}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>
      </div>
    );
  }

  const profile = profileQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader title="Dashboard" />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DashboardCard
          title="Documents"
          value={documentsQuery.data?.length ?? 0}
          icon={Files}
          loading={documentsQuery.isLoading}
        />
        <DashboardCard
          title="Unread notifications"
          value={unreadNotifications.length}
          icon={BellRing}
          tone="warning"
          loading={notificationsQuery.isLoading}
        />
        <DashboardCard
          title="Open conversations"
          value={openThreads.length}
          icon={MessageSquareText}
          tone="info"
          loading={messagesQuery.isLoading}
        />
        <DashboardCard
          title="Pending signatures"
          value={pendingSignatures.length}
          icon={PenLine}
          loading={signaturesQuery.isLoading}
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-[1.1fr_0.9fr]">
        <SectionCard title="Recent notifications" flush>
          {notificationsQuery.isError ? (
            <ErrorState
              description="Recent notifications could not be loaded."
              onRetry={() => {
                void notificationsQuery.refetch();
              }}
            />
          ) : notificationsQuery.isLoading ? (
            <ListSkeleton />
          ) : (notificationsQuery.data?.length ?? 0) === 0 ? (
            <EmptyState title="No notifications" />
          ) : (
            <ul className="divide-y divide-slate-200">
              {(notificationsQuery.data ?? []).slice(0, 5).map((item) => (
                <li key={item.id} className="px-5 py-3.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">
                        {item.title}
                      </div>
                      <div className="mt-0.5 text-[13px] text-slate-600">
                        {item.message}
                      </div>
                    </div>
                    {item.read_at ? (
                      <StatusBadge status="READ" tone="muted" />
                    ) : (
                      <StatusBadge status={item.severity} tone="info" />
                    )}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {formatDateTime(item.created_at)}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title="Profile">
          {profileQuery.isError ? (
            <ErrorState
              description="Your profile could not be loaded."
              onRetry={() => {
                void profileQuery.refetch();
              }}
            />
          ) : (
            <KeyValueGrid
              columns={2}
              items={[
                {
                  label: 'Account',
                  value:
                    profile?.display_name ??
                    profile?.name ??
                    profile?.company_name ??
                    'Portal account',
                },
                {
                  label: 'Email',
                  value: profile?.email ?? profile?.contact_email ?? '—',
                },
                {
                  label: 'Phone',
                  value: profile?.phone ?? profile?.contact_phone ?? '—',
                },
                {
                  label: 'Reference',
                  value: profile?.customer_no ?? profile?.slug ?? '—',
                },
                {
                  label: 'Status',
                  value:
                    (profile?.status ?? profile?.tira_license_status) ? (
                      <StatusBadge
                        status={
                          (profile?.status ?? profile?.tira_license_status)!
                        }
                      />
                    ) : (
                      '—'
                    ),
                },
              ]}
            />
          )}
        </SectionCard>
      </section>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-3 p-5">
      {Array.from({ length: 3 }).map((_, index) => (
        <Skeleton key={index} className="h-12 w-full" />
      ))}
    </div>
  );
}
