import { useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';

import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from '@/components/shared/ContentStates';
import { SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalAudience } from '../api';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function PortalSignatureDetailPage({
  audience,
}: {
  audience: PortalAudience;
}) {
  const { id = '' } = useParams();
  const signatureQuery = useQuery({
    queryKey: ['portal', audience, 'signatures', id],
    queryFn: () => portalApi.getSignature(audience, id),
    enabled: Boolean(id),
  });
  usePageTitle(
    signatureQuery.data?.request_no &&
      `Signature Request ${signatureQuery.data.request_no}`,
  );

  const request = signatureQuery.data;

  const participants = request?.participants ?? [];
  const events = request?.events ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={request?.request_no ?? 'Signature request'}
        status={request ? <StatusBadge status={request.status} /> : undefined}
      />

      {signatureQuery.isError ? (
        <ErrorState
          description="Signature request detail could not be loaded."
          onRetry={() => signatureQuery.refetch()}
        />
      ) : signatureQuery.isLoading ? (
        <TableSkeleton rows={4} columns={4} />
      ) : (
        <>
          <SectionCard title="Participants" flush>
            {participants.length === 0 ? (
              <EmptyState title="No participants" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Signed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {participants.map((participant) => (
                    <TableRow key={participant.id}>
                      <TableCell>
                        <div className="font-medium text-slate-900">
                          {participant.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {participant.email}
                        </div>
                      </TableCell>
                      <TableCell>{participant.participant_type}</TableCell>
                      <TableCell>
                        <StatusBadge status={participant.status} />
                      </TableCell>
                      <TableCell>
                        {formatDateTime(participant.signed_at)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>

          <SectionCard title="Event history" flush>
            {events.length === 0 ? (
              <EmptyState title="No events recorded" />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Event</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead>Time</TableHead>
                    <TableHead>Notes</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {events.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell>{event.event_type}</TableCell>
                      <TableCell>{event.actor_type}</TableCell>
                      <TableCell>{formatDateTime(event.created_at)}</TableCell>
                      <TableCell>{event.notes ?? '—'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}
