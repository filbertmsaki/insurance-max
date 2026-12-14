import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';

import { PageHeader } from '@/components/shared/PageHeader';
import { ErrorState } from '@/components/shared/ContentStates';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

import {
  DataTable,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { engagementApi, type DocumentAccessEventRecord } from '../api';
import { engagementTone, formatDate, formatDateTime } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function DocumentDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();

  const documentQuery = useQuery({
    queryKey: ['engagement', 'documents', id],
    queryFn: () => engagementApi.getDocument(id),
    enabled: Boolean(id),
  });
  usePageTitle(
    documentQuery.data?.document_no &&
      `Document ${documentQuery.data.document_no}`,
  );

  const versionsQuery = useQuery({
    queryKey: ['engagement', 'documents', id, 'versions'],
    queryFn: () => engagementApi.getDocumentVersions(id),
    enabled: Boolean(id),
  });

  const linksQuery = useQuery({
    queryKey: ['engagement', 'documents', id, 'links'],
    queryFn: () => engagementApi.getDocumentLinks(id),
    enabled: Boolean(id),
  });

  const accessHistoryTable = useServerTable<DocumentAccessEventRecord>({
    queryKey: ['engagement', 'documents', id, 'access-history'],
    fetcher: (params, signal) =>
      engagementApi.pageDocumentAccessHistory(id, params, signal),
    enabled: Boolean(id),
    defaultSortBy: 'occurred_at',
    defaultLimit: 10,
  });

  const rescanMutation = useMutation({
    mutationFn: () => engagementApi.rescanDocument(id),
    onSuccess: () => {
      toast.success('Document rescanned');
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'documents', id],
      });
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'documents', id, 'versions'],
      });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: () => {
      const document = documentQuery.data;
      if (document?.status === 'ARCHIVED') {
        return engagementApi.restoreDocument(id);
      }
      return engagementApi.archiveDocument(id);
    },
    onSuccess: () => {
      toast.success('Document updated');
      queryClient.invalidateQueries({ queryKey: ['engagement', 'documents'] });
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'documents', id],
      });
    },
  });

  const document = documentQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader
        title={document?.title ?? 'Document'}
        status={
          document ? (
            <StatusBadge
              status={document.status}
              tone={engagementTone(document.status)}
            />
          ) : undefined
        }
        meta={document?.document_no}
        action={
          document ? (
            <>
              <Button
                variant="outline"
                onClick={() => rescanMutation.mutate()}
                disabled={rescanMutation.isPending}
              >
                Rescan
              </Button>
              <Button
                variant="outline"
                onClick={() => archiveMutation.mutate()}
                disabled={archiveMutation.isPending}
              >
                {document.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
              </Button>
              <Button
                onClick={() =>
                  engagementApi.downloadDocument(
                    document.id,
                    document.current_version?.original_file_name ??
                      document.file_name ??
                      'document',
                  )
                }
              >
                Download
              </Button>
            </>
          ) : null
        }
      />

      {documentQuery.isLoading ? <Skeleton className="h-64 w-full" /> : null}
      {documentQuery.isError && (
        <ErrorState
          title="Unable to load document"
          onRetry={() => void documentQuery.refetch()}
        />
      )}

      {document ? (
        <>
          <SectionCard title="Details">
            <KeyValueGrid
              columns={4}
              items={[
                { label: 'Type', value: document.document_type ?? 'GENERAL' },
                { label: 'Classification', value: document.classification },
                {
                  label: 'Visibility',
                  value: visibilityLabel(
                    document.customer_visible,
                    document.intermediary_visible,
                  ),
                },
                {
                  label: 'Owner',
                  value: `${document.owner_type ?? '—'}${document.owner_id ? ` (${document.owner_id})` : ''}`,
                },
                {
                  label: 'Current version',
                  value: document.current_version?.version_number ?? 'None',
                },
                {
                  label: 'Created',
                  value: formatDateTime(document.created_at),
                },
                {
                  label: 'Retention',
                  value: formatDate(document.retention_until),
                },
              ]}
            />
          </SectionCard>

          <Tabs defaultValue="versions" className="space-y-4">
            <TabsList>
              <TabsTrigger value="versions">Versions</TabsTrigger>
              <TabsTrigger value="links">Linked records</TabsTrigger>
              <TabsTrigger value="access">Access history</TabsTrigger>
            </TabsList>

            <TabsContent value="versions">
              <Card className="overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Version</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Scan</TableHead>
                      <TableHead>File</TableHead>
                      <TableHead>Uploaded</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(versionsQuery.data ?? []).map((version) => (
                      <TableRow key={version.id}>
                        <TableCell>{version.version_number}</TableCell>
                        <TableCell>
                          <StatusBadge
                            status={version.status}
                            tone={engagementTone(version.status)}
                          />
                        </TableCell>
                        <TableCell>{version.scan_status}</TableCell>
                        <TableCell>
                          {version.original_file_name ?? '—'}
                        </TableCell>
                        <TableCell>
                          {formatDateTime(version.uploaded_at)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </TabsContent>

            <TabsContent value="links">
              <Card className="overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Type</TableHead>
                      <TableHead>Record</TableHead>
                      <TableHead>Visibility</TableHead>
                      <TableHead>Created</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(linksQuery.data ?? []).map((link) => (
                      <TableRow key={link.id}>
                        <TableCell>{link.link_type}</TableCell>
                        <TableCell>
                          {link.linked_record_type}
                          <div className="text-xs text-slate-500">
                            {link.linked_record_id}
                          </div>
                        </TableCell>
                        <TableCell className="text-slate-600">
                          {visibilityLabel(
                            link.customer_visible,
                            link.intermediary_visible,
                          )}
                        </TableCell>
                        <TableCell>{formatDateTime(link.created_at)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </Card>
            </TabsContent>

            <TabsContent value="access">
              <DataTable
                {...accessHistoryTable.tableProps}
                onSearchChange={undefined}
                columns={ACCESS_HISTORY_COLUMNS}
                rowKey={(event) => event.id}
                showColumnVisibility={false}
                emptyMessage="No access recorded yet"
              />
            </TabsContent>
          </Tabs>
        </>
      ) : null}
    </div>
  );
}

function visibilityLabel(
  customerVisible: boolean | null | undefined,
  intermediaryVisible: boolean | null | undefined,
) {
  const parts = [
    customerVisible ? 'Customer' : null,
    intermediaryVisible ? 'Intermediary' : null,
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Internal only';
}

const ACCESS_HISTORY_COLUMNS: Column<DocumentAccessEventRecord>[] = [
  {
    key: 'occurred_at',
    header: 'When',
    sortable: true,
    cell: (event) => formatDateTime(event.occurred_at),
  },
  { key: 'actor', header: 'Actor', cell: (event) => event.actor_type },
  { key: 'channel', header: 'Channel', cell: (event) => event.access_channel },
  {
    key: 'result',
    header: 'Result',
    cell: (event) => (
      <StatusBadge status={event.result} tone={engagementTone(event.result)} />
    ),
  },
];
