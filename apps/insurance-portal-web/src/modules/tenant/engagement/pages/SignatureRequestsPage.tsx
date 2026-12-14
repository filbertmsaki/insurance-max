import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { toast } from 'sonner';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

import { engagementApi, type SignatureRequestRecord } from '../api';
import { engagementTone, formatDateTime } from '../utils';

const SIGNATURE_FILTER_KEYS = ['status'] as const;
type SignatureFilterKey = (typeof SIGNATURE_FILTER_KEYS)[number];

const SIGNATURE_STATUS_OPTIONS = [
  'DRAFT',
  'SENT',
  'PARTIALLY_SIGNED',
  'COMPLETED',
  'DECLINED',
  'CANCELLED',
  'EXPIRED',
].map((value) => ({ label: humanizeStatus(value), value }));

const columns: Column<SignatureRequestRecord>[] = [
  {
    key: 'request_no',
    header: 'Request',
    sortable: true,
    cell: (request) => (
      <Link
        to={`/apps/signatures/${request.id}`}
        className="font-medium text-slate-900 hover:text-blue-700"
      >
        {request.request_no}
      </Link>
    ),
  },
  {
    key: 'signature_provider',
    header: 'Provider',
    sortable: true,
    cell: (request) => request.signature_provider,
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    cell: (request) => (
      <StatusBadge
        status={request.status}
        tone={engagementTone(request.status)}
      />
    ),
  },
  {
    key: 'created_at',
    header: 'Created',
    sortable: true,
    cell: (request) => formatDateTime(request.created_at),
  },
];

export function SignatureRequestsPage() {
  const queryClient = useQueryClient();
  const [documentId, setDocumentId] = useState('');
  const [participantName, setParticipantName] = useState('');
  const [participantEmail, setParticipantEmail] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const { tableProps, state } = useServerTable<
    SignatureRequestRecord,
    SignatureFilterKey
  >({
    queryKey: ['engagement', 'signature-requests'],
    fetcher: (params, signal) =>
      engagementApi.pageSignatureRequests(params, signal),
    filterKeys: SIGNATURE_FILTER_KEYS,
    defaultSortBy: 'created_at',
  });

  const createMutation = useMutation({
    mutationFn: () =>
      engagementApi.createSignatureRequest({
        document_id: documentId,
        participants: [
          {
            participant_type: 'EXTERNAL',
            name: participantName,
            email: participantEmail,
            signing_order: 1,
          },
        ],
      }),
    onSuccess: () => {
      toast.success('Signature request created');
      setDocumentId('');
      setParticipantName('');
      setParticipantEmail('');
      setCreateOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'signature-requests'],
      });
    },
  });

  return (
    <div>
      <PageHeader
        title="Signature requests"
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New request
          </Button>
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search signature requests…"
        filters={tableFilters(state.filters, [
          {
            key: 'status',
            label: 'Status',
            options: SIGNATURE_STATUS_OPTIONS,
          },
        ])}
        emptyMessage="No signature requests yet"
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>New signature request</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="signature-document-id">Document UUID</Label>
              <Input
                id="signature-document-id"
                value={documentId}
                onChange={(e) => setDocumentId(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="signature-name">Signer name</Label>
              <Input
                id="signature-name"
                value={participantName}
                onChange={(e) => setParticipantName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="signature-email">Signer email</Label>
              <Input
                id="signature-email"
                value={participantEmail}
                onChange={(e) => setParticipantEmail(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
            >
              Create request
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
