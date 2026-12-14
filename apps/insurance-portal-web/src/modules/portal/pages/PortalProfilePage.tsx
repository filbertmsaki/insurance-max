import { useQuery } from '@tanstack/react-query';

import { ErrorState } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Skeleton } from '@/components/ui/skeleton';

import { portalApi, type PortalAudience } from '../api';

export function PortalProfilePage({ audience }: { audience: PortalAudience }) {
  const profileQuery = useQuery({
    queryKey: ['portal', audience, 'profile'],
    queryFn: () => portalApi.getProfile(audience),
  });
  const profile = profileQuery.data;

  const fields =
    audience === 'customer'
      ? [
          { label: 'Display name', value: profile?.display_name },
          { label: 'Customer number', value: profile?.customer_no },
          { label: 'Customer type', value: profile?.customer_type },
          { label: 'Email', value: profile?.email },
          { label: 'Phone', value: profile?.phone },
          { label: 'Alternate phone', value: profile?.alternate_phone },
          { label: 'Region', value: profile?.region },
          { label: 'District', value: profile?.district },
          { label: 'Street', value: profile?.street },
          { label: 'Postal address', value: profile?.postal_address },
          {
            label: 'Status',
            value: profile?.status ? (
              <StatusBadge status={profile.status} />
            ) : null,
          },
        ]
      : [
          { label: 'Name', value: profile?.name },
          { label: 'Company type', value: profile?.company_type },
          { label: 'Email', value: profile?.contact_email },
          { label: 'Phone', value: profile?.contact_phone },
          { label: 'Website', value: profile?.website },
          { label: 'Slug', value: profile?.slug },
          { label: 'TIRA license number', value: profile?.tira_license_number },
          {
            label: 'TIRA license status',
            value: profile?.tira_license_status ? (
              <StatusBadge status={profile.tira_license_status} />
            ) : null,
          },
          {
            label: 'Address',
            value: profile?.address ? JSON.stringify(profile.address) : null,
          },
        ];

  return (
    <div className="space-y-5">
      <PageHeader title="Profile" />

      <SectionCard title="Profile details">
        {profileQuery.isError ? (
          <ErrorState
            description="Your profile could not be loaded."
            onRetry={() => profileQuery.refetch()}
          />
        ) : profileQuery.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : (
          <KeyValueGrid
            items={fields.map((field) => ({
              label: field.label,
              value: field.value || '—',
            }))}
          />
        )}
      </SectionCard>
    </div>
  );
}
