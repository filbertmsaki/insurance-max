import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';

import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { ActionMenu } from '@/components/shared/ActionMenu';
import { SectionCard } from '@/components/shared/DetailSections';
import { EmptyState } from '@/components/shared/ContentStates';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';

import { engagementApi } from '../api';
import { engagementTone, formatDateTime } from '../utils';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function DocumentTemplateDetailPage() {
  const { id = '' } = useParams();
  const queryClient = useQueryClient();
  const [content, setContent] = useState(
    'Policy Number: {{policy.number}}\nCustomer: {{customer.name}}',
  );
  const [schema, setSchema] = useState(
    '{\n  "required": ["policy", "customer"],\n  "properties": {\n    "policy": { "required": ["number"] },\n    "customer": { "required": ["name"] }\n  }\n}',
  );
  const [sampleData, setSampleData] = useState(
    '{\n  "policy": { "number": "POL-2026-0001" },\n  "customer": { "name": "Amina Juma" }\n}',
  );
  const [previewVersionId, setPreviewVersionId] = useState<string | null>(null);
  const [tab, setTab] = useState('versions');

  const templateQuery = useQuery({
    queryKey: ['engagement', 'document-template', id],
    queryFn: () => engagementApi.getDocumentTemplate(id),
    enabled: Boolean(id),
  });
  usePageTitle(
    templateQuery.data?.template_code &&
      `Document Template ${templateQuery.data.template_code}`,
  );

  const previewQuery = useQuery({
    queryKey: ['engagement', 'document-template-preview', previewVersionId],
    queryFn: () =>
      engagementApi.previewDocumentTemplateVersion(previewVersionId!),
    enabled: Boolean(previewVersionId),
  });

  const createVersionMutation = useMutation({
    mutationFn: () =>
      engagementApi.createDocumentTemplateVersion(id, {
        template_content: content,
        variable_schema: JSON.parse(schema),
        sample_data: JSON.parse(sampleData),
      }),
    onSuccess: () => {
      toast.success('Template version created');
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'document-template', id],
      });
    },
  });

  const versionActionMutation = useMutation({
    mutationFn: async (params: { action: string; versionId: string }) => {
      if (params.action === 'submit') {
        return engagementApi.submitDocumentTemplateVersion(params.versionId);
      }
      if (params.action === 'approve') {
        return engagementApi.approveDocumentTemplateVersion(params.versionId);
      }
      if (params.action === 'publish') {
        return engagementApi.publishDocumentTemplateVersion(params.versionId);
      }
      return engagementApi.retireDocumentTemplateVersion(params.versionId);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'document-template', id],
      });
    },
  });

  const template = templateQuery.data;
  const versions = template?.versions ?? [];
  const runAction = (action: string, versionId: string) =>
    versionActionMutation.mutate({ action, versionId });

  return (
    <div className="space-y-5">
      <PageHeader
        title={template?.template_code ?? 'Template'}
        meta={template?.template_name}
      />

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList>
          <TabsTrigger value="versions">Versions</TabsTrigger>
          <TabsTrigger value="new">New version</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
        </TabsList>

        <TabsContent value="versions">
          <Card className="overflow-hidden">
            {versions.length ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Version</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="w-px text-right">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {versions.map((version) => (
                    <TableRow key={version.id}>
                      <TableCell className="font-medium text-slate-900">
                        Version {version.version_number}
                      </TableCell>
                      <TableCell>{formatDateTime(version.created_at)}</TableCell>
                      <TableCell>
                        <StatusBadge
                          status={version.status}
                          tone={engagementTone(version.status)}
                        />
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPreviewVersionId(version.id);
                              setTab('preview');
                            }}
                          >
                            Preview
                          </Button>
                          <ActionMenu
                            ariaLabel={`Actions for version ${version.version_number}`}
                            items={[
                              {
                                label: 'Submit',
                                onClick: () => runAction('submit', version.id),
                              },
                              {
                                label: 'Approve',
                                onClick: () =>
                                  runAction('approve', version.id),
                              },
                              {
                                label: 'Publish',
                                onClick: () =>
                                  runAction('publish', version.id),
                              },
                              {
                                label: 'Retire',
                                destructive: true,
                                separatorBefore: true,
                                onClick: () => runAction('retire', version.id),
                              },
                            ]}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <EmptyState title="No versions yet" />
            )}
          </Card>
        </TabsContent>

        <TabsContent value="new">
          <SectionCard title="New version" className="max-w-4xl">
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="template-content">Template content</Label>
                <Textarea
                  id="template-content"
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="template-schema">Variable schema (JSON)</Label>
                <Textarea
                  id="template-schema"
                  value={schema}
                  onChange={(e) => setSchema(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="template-sample">Sample data (JSON)</Label>
                <Textarea
                  id="template-sample"
                  value={sampleData}
                  onChange={(e) => setSampleData(e.target.value)}
                />
              </div>
              <div className="flex justify-end">
                <Button
                  onClick={() => createVersionMutation.mutate()}
                  disabled={createVersionMutation.isPending}
                >
                  Save version
                </Button>
              </div>
            </div>
          </SectionCard>
        </TabsContent>

        <TabsContent value="preview">
          <SectionCard title="Preview">
            {previewQuery.data ? (
              <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-4 text-sm text-slate-800">
                {previewQuery.data.rendered}
              </pre>
            ) : (
              <p className="text-sm text-slate-500">
                Choose Preview on a version to see it here.
              </p>
            )}
          </SectionCard>
        </TabsContent>
      </Tabs>
    </div>
  );
}
