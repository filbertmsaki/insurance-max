import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from '@/components/shared/ContentStates';
import { SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { portalApi } from '../api';
import { PartnerAmendmentsPanel } from '@/modules/shared/partners/PartnerAmendmentsPanel';

export function IntermediaryRelationshipsPage() {
  const client = useQueryClient();
  const [insurerId, setInsurerId] = useState('');
  const [requestNote, setRequestNote] = useState('');
  const relationshipsQuery = useQuery({
    queryKey: ['intermediary', 'relationships'],
    queryFn: portalApi.intermediaryPartnerRelationships,
  });
  const insurersQuery = useQuery({
    queryKey: ['intermediary', 'relationship-insurers'],
    queryFn: portalApi.relationshipInsurers,
  });
  const requestMutation = useMutation({
    mutationFn: () =>
      portalApi.requestInsurerAppointment(
        insurerId,
        requestNote.trim() || undefined,
      ),
    onSuccess: async () => {
      toast.success('Appointment request sent to the insurer');
      setInsurerId('');
      setRequestNote('');
      await client.invalidateQueries({
        queryKey: ['intermediary', 'relationships'],
      });
    },
    onError: (error) =>
      toast.error(
        error instanceof Error
          ? error.message
          : 'Could not send appointment request',
      ),
  });
  const withdrawMutation = useMutation({
    mutationFn: (id: string) =>
      portalApi.withdrawInsurerAppointment(
        id,
        'Withdrawn by partner organization',
      ),
    onSuccess: async () => {
      toast.success('Appointment request withdrawn');
      await client.invalidateQueries({
        queryKey: ['intermediary', 'relationships'],
      });
    },
    onError: (error) =>
      toast.error(
        error instanceof Error ? error.message : 'Could not withdraw request',
      ),
  });

  const relationships = relationshipsQuery.data ?? [];
  const activeRelationships = relationships.filter(
    (relationship) => relationship.status === 'ACTIVE',
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Insurer connections" />

      <SectionCard title="Request an appointment">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="appointment-insurer">Insurer</Label>
            <Select value={insurerId} onValueChange={setInsurerId}>
              <SelectTrigger id="appointment-insurer">
                <SelectValue placeholder="Choose an insurer" />
              </SelectTrigger>
              <SelectContent>
                {(insurersQuery.data ?? []).map((insurer) => (
                  <SelectItem key={insurer.id} value={insurer.id}>
                    {insurer.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="appointment-note">Request note</Label>
            <Textarea
              id="appointment-note"
              value={requestNote}
              onChange={(e) => setRequestNote(e.target.value)}
              placeholder="Briefly explain the appointment request"
              rows={2}
            />
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <Button
            disabled={!insurerId || requestMutation.isPending}
            onClick={() => requestMutation.mutate()}
          >
            Send request
          </Button>
        </div>
      </SectionCard>

      <SectionCard title="Your insurer appointments" flush>
        {relationshipsQuery.isError ? (
          <ErrorState
            description="Could not load insurer appointments."
            onRetry={() => void relationshipsQuery.refetch()}
          />
        ) : relationshipsQuery.isLoading ? (
          <TableSkeleton rows={3} columns={6} bare />
        ) : relationships.length === 0 ? (
          <EmptyState
            title="No appointments yet"
            description="Send a request to start working with an insurer."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Insurer</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Effective</TableHead>
                <TableHead>Access</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {relationships.map((relationship) => (
                <TableRow key={relationship.id}>
                  <TableCell className="font-medium text-slate-900">
                    {relationship.insurer_company?.name ??
                      relationship.insurer_company?.id}
                  </TableCell>
                  <TableCell>
                    {relationship.partner_type.replaceAll('_', ' ')}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={relationship.status} />
                  </TableCell>
                  <TableCell>
                    {relationship.start_date ?? '—'} –{' '}
                    {relationship.end_date ?? 'Open-ended'}
                  </TableCell>
                  <TableCell>
                    {relationship.status === 'ACTIVE'
                      ? relationship.scope_mode === 'LEGACY'
                        ? 'Legacy grants'
                        : 'Insurer-configured'
                      : 'Unavailable'}
                  </TableCell>
                  <TableCell className="text-right">
                    {relationship.status === 'PENDING' ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={withdrawMutation.isPending}
                        onClick={() => withdrawMutation.mutate(relationship.id)}
                      >
                        Withdraw
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      <SectionCard title="Active agreement terms" flush>
        {relationshipsQuery.isLoading ? (
          <TableSkeleton rows={2} columns={1} bare />
        ) : activeRelationships.length === 0 ? (
          <EmptyState
            title="No active agreements"
            description="Agreement changes become available after an appointment is active."
          />
        ) : (
          <div className="divide-y divide-slate-200">
            {activeRelationships.map((relationship) => (
              <details key={relationship.id} className="group px-5 py-3.5">
                <summary className="cursor-pointer text-sm font-medium text-slate-900">
                  {relationship.insurer_company?.name ??
                    relationship.insurer_company?.id}{' '}
                  · {relationship.partner_type.replaceAll('_', ' ')}
                </summary>
                <div className="mt-3">
                  <PartnerAmendmentsPanel
                    relationshipId={relationship.id}
                    apiRoot="/partner-relationships"
                  />
                </div>
              </details>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
}
