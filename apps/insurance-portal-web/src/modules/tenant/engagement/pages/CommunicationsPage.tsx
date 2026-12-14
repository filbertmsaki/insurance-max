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

import { engagementApi, type CommunicationThreadRecord } from '../api';
import { formatDateTime } from '../utils';

const THREAD_FILTER_KEYS = ['state'] as const;
type ThreadFilterKey = (typeof THREAD_FILTER_KEYS)[number];

const THREAD_STATE_OPTIONS = [
  { label: 'Open', value: 'open' },
  { label: 'Closed', value: 'closed' },
];

const columns: Column<CommunicationThreadRecord>[] = [
  {
    key: 'thread_no',
    header: 'Thread',
    sortable: true,
    cell: (thread) => (
      <>
        <Link
          to={`/apps/communications/${thread.id}`}
          className="font-medium text-slate-900 hover:text-blue-700"
        >
          {thread.thread_no}
        </Link>
        <div className="text-sm text-slate-500">{thread.subject}</div>
      </>
    ),
  },
  {
    key: 'thread_type',
    header: 'Type',
    sortable: true,
    cell: (thread) => thread.thread_type,
  },
  {
    key: 'resource_type',
    header: 'Resource',
    sortable: true,
    hideOnMobile: true,
    cell: (thread) => (
      <>
        {thread.resource_type ?? '—'}
        {thread.resource_id ? (
          <div className="text-xs text-slate-500">{thread.resource_id}</div>
        ) : null}
      </>
    ),
  },
  {
    key: 'updated_at',
    header: 'Last activity',
    sortable: true,
    cell: (thread) => formatDateTime(thread.updated_at),
  },
];

export function CommunicationsPage() {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const { tableProps, state } = useServerTable<
    CommunicationThreadRecord,
    ThreadFilterKey
  >({
    queryKey: ['engagement', 'communications', 'threads'],
    fetcher: (params, signal) =>
      engagementApi.pageCommunicationThreads(params, signal),
    filterKeys: THREAD_FILTER_KEYS,
    defaultSortBy: 'updated_at',
  });

  const createMutation = useMutation({
    mutationFn: () => engagementApi.createCommunicationThread({ subject }),
    onSuccess: () => {
      toast.success('Communication thread created');
      setSubject('');
      setCreateOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'communications', 'threads'],
      });
    },
  });

  return (
    <div>
      <PageHeader
        title="Communications"
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New thread
          </Button>
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search threads…"
        filters={tableFilters(state.filters, [
          { key: 'state', label: 'State', options: THREAD_STATE_OPTIONS },
        ])}
        emptyMessage="No communication threads yet"
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent size="sm">
          <DialogHeader>
            <DialogTitle>New thread</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="thread-subject">Subject</Label>
            <Input
              id="thread-subject"
              value={subject}
              onChange={(event) => setSubject(event.target.value)}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => createMutation.mutate()}
              disabled={createMutation.isPending}
            >
              Create thread
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
