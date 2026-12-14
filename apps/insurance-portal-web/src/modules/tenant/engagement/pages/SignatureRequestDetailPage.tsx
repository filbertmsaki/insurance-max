import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';

import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { engagementApi } from '../api';
import { engagementTone, formatDateTime } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function SignatureRequestDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [cancelReason, setCancelReason] = useState('No longer required');
  const [issuedTokens, setIssuedTokens] = useState<
    Array<{ participant_id: string; name: string; token: string }>
  >([]);

  const requestQuery = useQuery({
    queryKey: ['engagement', 'signature-request', id],
    queryFn: () => engagementApi.getSignatureRequest(id),
    enabled: Boolean(id),
  });
  usePageTitle(
    requestQuery.data?.request_no &&
      `Signature Request ${requestQuery.data.request_no}`,
  );

  const refresh = () => {
    queryClient.invalidateQueries({
      queryKey: ['engagement', 'signature-request', id],
    });
    queryClient.invalidateQueries({
      queryKey: ['engagement', 'signature-requests'],
    });
  };

  const sendMutation = useMutation({
    mutationFn: () => engagementApi.sendSignatureRequest(id),
    onSuccess: (data) => {
      setIssuedTokens(data.issued_tokens);
      toast.success('Signature request sent');
      refresh();
    },
  });

  const remindMutation = useMutation({
    mutationFn: () => engagementApi.remindSignatureRequest(id),
    onSuccess: refresh,
  });

  const reconcileMutation = useMutation({
    mutationFn: () => engagementApi.reconcileSignatureRequest(id),
    onSuccess: refresh,
  });

  const cancelMutation = useMutation({
    mutationFn: () => engagementApi.cancelSignatureRequest(id, cancelReason),
    onSuccess: refresh,
  });

  const request = requestQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={request?.request_no ?? 'Signature request'}
        status={
          request ? (
            <StatusBadge
              status={request.status}
              tone={engagementTone(request.status)}
            />
          ) : undefined
        }
        action={
          <>
            <Button variant="outline" onClick={() => remindMutation.mutate()}>
              Remind
            </Button>
            <Button
              variant="outline"
              onClick={() => reconcileMutation.mutate()}
            >
              Reconcile
            </Button>
            <Button onClick={() => sendMutation.mutate()}>Send</Button>
          </>
        }
      />

      {request ? (
        <>
          <SectionCard title="Details">
            <KeyValueGrid
              columns={4}
              items={[
                {
                  label: 'Status',
                  value: (
                    <StatusBadge
                      status={request.status}
                      tone={engagementTone(request.status)}
                    />
                  ),
                },
                { label: 'Provider', value: request.signature_provider },
                { label: 'Created', value: formatDateTime(request.created_at) },
                { label: 'Expires', value: formatDateTime(request.expires_at) },
              ]}
            />
          </SectionCard>

          <SectionCard title="Participants" flush>
            {(request.participants ?? []).length ? (
              <ul className="divide-y divide-slate-100">
                {(request.participants ?? []).map((participant) => (
                  <li
                    key={participant.id}
                    className="flex items-center justify-between gap-3 px-5 py-3"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-900">
                        {participant.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {participant.email ??
                          participant.phone ??
                          participant.participant_type}
                      </p>
                    </div>
                    <StatusBadge
                      status={participant.status}
                      tone={engagementTone(participant.status)}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-5 py-6 text-sm text-slate-500">
                No participants.
              </p>
            )}
          </SectionCard>

          {issuedTokens.length ? (
            <SectionCard title="Public signing links" flush>
              <ul className="divide-y divide-slate-100">
                {issuedTokens.map((item) => (
                  <li key={item.participant_id} className="px-5 py-3 text-sm">
                    <p className="font-medium text-slate-900">{item.name}</p>
                    <p className="mt-0.5 break-all text-slate-600">
                      {window.location.origin}/signatures/respond/{item.token}
                    </p>
                  </li>
                ))}
              </ul>
            </SectionCard>
          ) : null}

          <SectionCard title="Cancel request" className="max-w-3xl">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-2">
                <Label htmlFor="cancel-reason">Reason</Label>
                <Input
                  id="cancel-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
              </div>
              <Button
                variant="danger-outline"
                onClick={() => cancelMutation.mutate()}
              >
                Cancel request
              </Button>
            </div>
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
