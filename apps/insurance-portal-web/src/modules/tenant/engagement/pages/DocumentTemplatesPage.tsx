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

import { engagementApi, type DocumentTemplateRecord } from '../api';
import { engagementTone, formatDateTime } from '../utils';
import {
  StatusBadge,
  humanizeStatus,
} from '@/components/shared/StatusBadge';

const TEMPLATE_FILTER_KEYS = ['status'] as const;
type TemplateFilterKey = (typeof TEMPLATE_FILTER_KEYS)[number];

const TEMPLATE_STATUS_OPTIONS = ['DRAFT', 'ACTIVE', 'RETIRED'].map((value) => ({
  label: humanizeStatus(value),
  value,
}));

const columns: Column<DocumentTemplateRecord>[] = [
  {
    key: 'template_code',
    header: 'Template',
    sortable: true,
    cell: (template) => (
      <>
        <Link
          to={`/apps/document-templates/${template.id}`}
          className="font-medium text-slate-900 hover:text-blue-700"
        >
          {template.template_code}
        </Link>
        <div className="text-sm text-slate-500">{template.template_name}</div>
      </>
    ),
  },
  {
    key: 'document_type',
    header: 'Document type',
    sortable: true,
    cell: (template) => template.document_type,
  },
  {
    key: 'status',
    header: 'Status',
    sortable: true,
    cell: (template) => (
      <StatusBadge
        status={template.status}
        tone={engagementTone(template.status)}
      />
    ),
  },
  {
    key: 'created_at',
    header: 'Created',
    sortable: true,
    cell: (template) => formatDateTime(template.created_at),
  },
];

export function DocumentTemplatesPage() {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [documentType, setDocumentType] = useState('POLICY_DOCUMENT');
  const [createOpen, setCreateOpen] = useState(false);

  const { tableProps, state } = useServerTable<
    DocumentTemplateRecord,
    TemplateFilterKey
  >({
    queryKey: ['engagement', 'document-templates'],
    fetcher: (params, signal) =>
      engagementApi.pageDocumentTemplates(params, signal),
    filterKeys: TEMPLATE_FILTER_KEYS,
    defaultSortBy: 'template_name',
    defaultSortOrder: 'ASC',
  });

  const createMutation = useMutation({
    mutationFn: () =>
      engagementApi.createDocumentTemplate({
        template_code: code,
        template_name: name,
        document_type: documentType,
      }),
    onSuccess: () => {
      toast.success('Template created');
      setCode('');
      setName('');
      setCreateOpen(false);
      queryClient.invalidateQueries({
        queryKey: ['engagement', 'document-templates'],
      });
    },
  });

  return (
    <div>
      <PageHeader
        title="Document templates"
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            New template
          </Button>
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search templates…"
        filters={tableFilters(state.filters, [
          {
            key: 'status',
            label: 'Status',
            options: TEMPLATE_STATUS_OPTIONS,
          },
        ])}
        emptyMessage="No templates yet"
      />

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>New template</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="template-code">Code</Label>
              <Input
                id="template-code"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="template-name">Name</Label>
              <Input
                id="template-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="template-document-type">Document type</Label>
              <Input
                id="template-document-type"
                value={documentType}
                onChange={(e) => setDocumentType(e.target.value)}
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
              Create template
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
