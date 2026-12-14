import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';

import { EmptyState, ErrorState } from '@/components/shared/ContentStates';
import { SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { formatDateTime } from '@/modules/tenant/engagement/utils';

import { portalApi, type PortalAudience } from '../api';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function PortalMessageDetailPage({
  audience,
}: {
  audience: PortalAudience;
}) {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const threadQuery = useQuery({
    queryKey: ['portal', audience, 'messages', 'thread', id],
    queryFn: () => portalApi.getMessageThread(audience, id),
    enabled: Boolean(id),
  });
  usePageTitle(
    threadQuery.data?.subject && `Conversation ${threadQuery.data.subject}`,
  );
  const messagesQuery = useQuery({
    queryKey: ['portal', audience, 'messages', 'entries', id],
    queryFn: () => portalApi.listMessageEntries(audience, id),
    enabled: Boolean(id),
  });

  const postMutation = useMutation({
    mutationFn: () =>
      portalApi.postMessage(audience, id, { body_text: message }),
    onSuccess: () => {
      setMessage('');
      queryClient.invalidateQueries({
        queryKey: ['portal', audience, 'messages', 'entries', id],
      });
      queryClient.invalidateQueries({
        queryKey: ['portal', audience, 'messages'],
      });
    },
  });

  const thread = threadQuery.data;
  const isClosed = Boolean(thread?.closed_at);
  const entries = messagesQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={thread?.subject ?? 'Conversation'}
        meta={thread?.thread_no}
        status={
          thread ? <StatusBadge status={isClosed ? 'CLOSED' : 'OPEN'} /> : null
        }
      />

      <SectionCard title="Messages" flush>
        {messagesQuery.isError ? (
          <ErrorState
            description="Thread messages could not be loaded."
            onRetry={() => messagesQuery.refetch()}
          />
        ) : messagesQuery.isLoading ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : entries.length === 0 ? (
          <EmptyState title="No messages yet" />
        ) : (
          <ul className="divide-y divide-slate-200">
            {entries.map((item) => (
              <li key={item.id} className="px-5 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-sm font-medium text-slate-900">
                    {item.direction}
                  </span>
                  <span className="text-xs text-slate-500">
                    {formatDateTime(item.created_at)}
                  </span>
                </div>
                <p className="mt-1 whitespace-pre-line text-sm text-slate-700">
                  {item.body_text}
                </p>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      <SectionCard title="Reply">
        {threadQuery.isError ? (
          <ErrorState
            description="Thread detail could not be loaded."
            onRetry={() => threadQuery.refetch()}
          />
        ) : (
          <div className="space-y-3">
            <Textarea
              aria-label="Reply"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              disabled={isClosed}
              placeholder={
                isClosed ? 'This thread is closed.' : 'Write your reply'
              }
            />
            <div className="flex justify-end">
              <Button
                onClick={() => postMutation.mutate()}
                disabled={postMutation.isPending || isClosed || !message.trim()}
              >
                Send reply
              </Button>
            </div>
          </div>
        )}
      </SectionCard>
    </div>
  );
}
