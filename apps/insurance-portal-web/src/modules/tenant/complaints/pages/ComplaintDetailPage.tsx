import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { CheckCircle2, MessageSquarePlus, UserPlus } from 'lucide-react';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { Card } from '@/components/ui/card';
import { ErrorState } from '@/components/shared/ContentStates';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { complaintsApi } from '../api';
import { complaintTone, formatComplaintDate } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

const DECISIONS = [
  'resolve',
  'escalate',
  'close',
  'reopen',
  'cancel',
  'appeal',
] as const;

const show = (value?: string | null) => (value ? humanizeStatus(value) : '—');

export function ComplaintDetailPage() {
  const { id } = useParams();
  const queryClient = useQueryClient();
  const [assignee, setAssignee] = useState('');
  const [note, setNote] = useState('');

  const complaintQuery = useQuery({
    queryKey: ['complaints', id],
    queryFn: () => complaintsApi.get(id!),
    enabled: Boolean(id),
  });
  usePageTitle(
    complaintQuery.data?.complaint_no &&
      `Complaint ${complaintQuery.data.complaint_no}`,
  );
  const commentsQuery = useQuery({
    queryKey: ['complaints', id, 'comments'],
    queryFn: () => complaintsApi.comments(id!),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['complaints'] });
  };

  const acknowledgeMutation = useMutation({
    mutationFn: () => complaintsApi.acknowledge(id!),
    onSuccess: invalidate,
  });
  const assignMutation = useMutation({
    mutationFn: () => complaintsApi.assign(id!, assignee),
    onSuccess: invalidate,
  });
  const commentMutation = useMutation({
    mutationFn: () => complaintsApi.addComment(id!, note, true),
    onSuccess: () => {
      setNote('');
      invalidate();
    },
  });
  const decisionMutation = useMutation({
    mutationFn: (
      action: 'resolve' | 'escalate' | 'close' | 'reopen' | 'cancel' | 'appeal',
    ) => complaintsApi.decide(id!, action, note || `Complaint ${action}`),
    onSuccess: invalidate,
  });

  const complaint = complaintQuery.data;
  if (complaintQuery.isError) {
    return (
      <Card>
        <ErrorState
          title="Unable to load complaint"
          onRetry={() => complaintQuery.refetch()}
        />
      </Card>
    );
  }
  if (complaintQuery.isLoading || !complaint) {
    return <Skeleton className="h-[640px] w-full" />;
  }

  const comments = commentsQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={complaint.complaint_no}
        status={
          <StatusBadge
            status={complaint.status}
            tone={complaintTone(complaint.status)}
          />
        }
        meta={complaint.subject}
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="space-y-5">
          <SectionCard title="Details">
            <KeyValueGrid
              items={[
                { label: 'Category', value: complaint.category || '—' },
                { label: 'Priority', value: show(complaint.priority) },
                { label: 'Channel', value: show(complaint.reported_channel) },
                {
                  label: 'Acknowledgement due',
                  value: formatComplaintDate(complaint.acknowledgement_due_at),
                },
                {
                  label: 'Resolution due',
                  value: formatComplaintDate(complaint.resolution_due_at),
                },
                {
                  label: 'Customer acceptance',
                  value: show(complaint.customer_acceptance_status),
                },
              ]}
            />
          </SectionCard>

          <SectionCard title="Resolution">
            <div className="space-y-4">
              {complaint.description ? (
                <p className="text-sm text-slate-700">
                  {complaint.description}
                </p>
              ) : null}
              <KeyValueGrid
                columns={2}
                items={[
                  { label: 'Resolution', value: complaint.resolution || '—' },
                  { label: 'Root cause', value: complaint.root_cause || '—' },
                  {
                    label: 'Corrective action',
                    value: complaint.corrective_action || '—',
                  },
                  {
                    label: 'Preventive action',
                    value: complaint.preventive_action || '—',
                  },
                ]}
              />
            </div>
          </SectionCard>

          <SectionCard title="Comments">
            {comments.length ? (
              <ul className="divide-y divide-slate-100">
                {comments.map((comment) => (
                  <li key={comment.id} className="py-3 first:pt-0 last:pb-0">
                    <p className="text-sm text-slate-700">{comment.body}</p>
                    <p className="mt-1 text-xs text-slate-500">
                      {formatComplaintDate(comment.created_at)} ·{' '}
                      {comment.is_customer_visible
                        ? 'Customer visible'
                        : 'Internal'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No comments yet.</p>
            )}
          </SectionCard>
        </div>

        <SectionCard title="Actions" className="self-start">
          <div className="space-y-3">
            <Button
              className="w-full justify-start"
              variant="outline"
              onClick={() => acknowledgeMutation.mutate()}
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              Acknowledge
            </Button>
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <Input
                aria-label="Assigned user ID"
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
                placeholder="Assigned user ID"
              />
              <Button
                className="w-full justify-start"
                variant="outline"
                disabled={!assignee}
                onClick={() => assignMutation.mutate()}
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                Assign
              </Button>
            </div>
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <Textarea
                aria-label="Comment or decision reason"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Comment or decision reason"
              />
              <Button
                className="w-full justify-start"
                variant="outline"
                disabled={!note}
                onClick={() => commentMutation.mutate()}
              >
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
                Add customer-visible comment
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3">
              {DECISIONS.map((action) => (
                <Button
                  key={action}
                  variant="outline"
                  size="sm"
                  onClick={() => decisionMutation.mutate(action)}
                >
                  {humanizeStatus(action)}
                </Button>
              ))}
            </div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
