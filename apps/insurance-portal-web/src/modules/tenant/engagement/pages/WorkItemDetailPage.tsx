import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';

import { PageHeader } from '@/components/shared/PageHeader';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

import { engagementApi } from '../api';
import { engagementTone, formatDateTime } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function WorkItemDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [comment, setComment] = useState('');

  const itemQuery = useQuery({
    queryKey: ['engagement', 'work-item', id],
    queryFn: () => engagementApi.getWorkItem(id),
    enabled: Boolean(id),
  });
  usePageTitle(
    itemQuery.data?.work_item_no && `Work Item ${itemQuery.data.work_item_no}`,
  );

  const timelineQuery = useQuery({
    queryKey: ['engagement', 'work-item', id, 'timeline'],
    queryFn: () => engagementApi.getWorkItemTimeline(id),
    enabled: Boolean(id),
  });

  const commentMutation = useMutation({
    mutationFn: () => engagementApi.commentOnWorkItem(id, comment),
    onSuccess: () => {
      setComment('');
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'work-item', id, 'timeline'],
      });
    },
  });

  const executeMutation = useMutation({
    mutationFn: () => engagementApi.executeWorkItem(id),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'work-item', id],
      });
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'work-item', id, 'timeline'],
      });
    },
  });

  const item = itemQuery.data;

  const timeline = timelineQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={item?.work_item_no ?? 'Work item'}
        status={
          item ? (
            <StatusBadge status={item.status} tone={engagementTone(item.status)} />
          ) : undefined
        }
        meta={item?.title}
        action={
          <Button
            onClick={() => executeMutation.mutate()}
            disabled={executeMutation.isPending}
          >
            Execute
          </Button>
        }
      />

      {item ? (
        <>
          <SectionCard title="Details">
            <div className="space-y-4">
              <KeyValueGrid
                columns={4}
                items={[
                  {
                    label: 'Priority',
                    value: (
                      <StatusBadge
                        status={item.priority}
                        tone={engagementTone(item.priority)}
                      />
                    ),
                  },
                  {
                    label: 'Status',
                    value: (
                      <StatusBadge
                        status={item.status}
                        tone={engagementTone(item.status)}
                      />
                    ),
                  },
                  { label: 'Queue', value: item.queue_code ?? 'general' },
                  { label: 'Due', value: formatDateTime(item.due_at) },
                  {
                    label: 'Source module',
                    value: item.source_module ?? item.resource_type ?? '—',
                  },
                  {
                    label: 'Source record',
                    value: item.source_record_id ?? item.resource_id ?? '—',
                  },
                ]}
              />
              <p className="border-t border-slate-100 pt-4 text-sm text-slate-700">
                {item.description ?? 'No description provided.'}
              </p>
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard title="Add comment" className="self-start">
              <div className="space-y-3">
                <Textarea
                  aria-label="Comment"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                />
                <div className="flex justify-end">
                  <Button
                    onClick={() => commentMutation.mutate()}
                    disabled={commentMutation.isPending}
                  >
                    Save comment
                  </Button>
                </div>
              </div>
            </SectionCard>

            <SectionCard title="Timeline" flush>
              {timeline.length ? (
                <ul className="divide-y divide-slate-100">
                  {timeline.map((event) => (
                    <li key={event.id} className="px-5 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-sm font-medium text-slate-900">
                          {humanizeStatus(event.event_type)}
                        </span>
                        <span className="text-xs text-slate-500">
                          {formatDateTime(event.created_at)}
                        </span>
                      </div>
                      {event.comment ? (
                        <p className="mt-1 text-sm text-slate-700">
                          {event.comment}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 py-6 text-sm text-slate-500">
                  No activity yet.
                </p>
              )}
            </SectionCard>
          </div>
        </>
      ) : null}
    </div>
  );
}
