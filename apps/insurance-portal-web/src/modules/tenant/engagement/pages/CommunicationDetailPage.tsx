import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';

import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { SectionCard } from '@/components/shared/DetailSections';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { Textarea } from '@/components/ui/textarea';

import { engagementApi } from '../api';
import { formatDateTime } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function CommunicationDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');

  const threadQuery = useQuery({
    queryKey: ['engagement', 'communications', 'thread', id],
    queryFn: () => engagementApi.getCommunicationThread(id),
    enabled: Boolean(id),
  });
  usePageTitle(
    threadQuery.data?.thread_no &&
      `Communication ${threadQuery.data.thread_no}`,
  );

  const messagesQuery = useQuery({
    queryKey: ['engagement', 'communications', 'messages', id],
    queryFn: () => engagementApi.listCommunicationMessages(id),
    enabled: Boolean(id),
  });

  const postMutation = useMutation({
    mutationFn: () =>
      engagementApi.postCommunicationMessage(id, { body_text: message }),
    onSuccess: () => {
      toast.success('Message sent');
      setMessage('');
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'communications', 'messages', id],
      });
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'communications', 'threads'],
      });
    },
  });

  const closeMutation = useMutation({
    mutationFn: () => {
      const thread = threadQuery.data;
      if (thread?.closed_at) {
        return engagementApi.reopenCommunicationThread(id);
      }
      return engagementApi.closeCommunicationThread(id);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'communications', 'thread', id],
      });
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'communications', 'threads'],
      });
    },
  });

  const thread = threadQuery.data;
  const messages = messagesQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={thread?.thread_no ?? 'Communication thread'}
        status={
          thread ? (
            <StatusBadge status={thread.closed_at ? 'closed' : 'open'} />
          ) : undefined
        }
        meta={thread?.subject}
        action={
          <Button variant="outline" onClick={() => closeMutation.mutate()}>
            {thread?.closed_at ? 'Reopen thread' : 'Close thread'}
          </Button>
        }
      />

      <SectionCard title="Messages" flush>
        {messages.length ? (
          <ul className="divide-y divide-slate-100">
            {messages.map((item) => (
              <li key={item.id} className="px-5 py-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-900">
                    {humanizeStatus(item.direction)}
                  </span>
                  <span className="text-xs text-slate-500">
                    {formatDateTime(item.created_at)}
                  </span>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap text-sm text-slate-700">
                  {item.body_text}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-5 py-6 text-sm text-slate-500">No messages yet.</p>
        )}
      </SectionCard>

      <SectionCard title="Reply">
        <div className="space-y-3">
          <Textarea
            aria-label="Reply message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className="flex justify-end">
            <Button
              onClick={() => postMutation.mutate()}
              disabled={postMutation.isPending}
            >
              Send message
            </Button>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}
