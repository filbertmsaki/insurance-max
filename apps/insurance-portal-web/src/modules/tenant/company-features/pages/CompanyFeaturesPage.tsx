import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Pencil, Trash2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { PageHeader } from '@/components/shared/PageHeader';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { SectionCard } from '@/components/shared/DetailSections';
import { EmptyState } from '@/components/shared/ContentStates';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  companyFeaturesKeys,
  useUpsertCompanyFeature,
  useDeleteCompanyFeature,
} from '@/modules/tenant/company-features/hooks';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import type { CompanyFeature } from '@/types';
import {
  companyFeaturesApi,
  type CompanyUserBranchAssignment,
  type UpsertCompanyFeatureDto,
} from '@/modules/tenant/company-features/api/company-features';

// ─── Schema ──────────────────────────────────────────────────────────────────

const featureSchema = z.object({
  feature_key: z
    .string()
    .min(1, 'Feature key is required')
    .max(100)
    .regex(
      /^[a-z0-9_:.-]+$/,
      'Lowercase letters, numbers, underscores, colons, dots, hyphens only',
    ),
  display_name: z.string().min(1, 'Display name is required').max(150),
  description: z.string().optional().or(z.literal('')),
  is_enabled: z.boolean(),
});

type FeatureFormValues = z.infer<typeof featureSchema>;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function UserBranchesPanel() {
  const [companyUserId, setCompanyUserId] = useState('');
  const [submittedId, setSubmittedId] = useState('');

  const { data: branches = [], isLoading } = useQuery({
    queryKey: ['company-features', 'user-branches', submittedId],
    queryFn: () => companyFeaturesApi.getUserBranches(submittedId),
    enabled: !!submittedId,
    staleTime: 30_000,
  });

  return (
    <SectionCard
      title="User branches"
      description="Look up the branches assigned to a company membership."
    >
      <div className="space-y-4">
        <form
          className="flex flex-col gap-3 sm:flex-row"
          onSubmit={(event) => {
            event.preventDefault();
            setSubmittedId(companyUserId.trim());
          }}
        >
          <Input
            className="sm:max-w-sm"
            aria-label="Company user ID"
            placeholder="Enter company user ID"
            value={companyUserId}
            onChange={(e) => setCompanyUserId(e.target.value)}
          />
          <Button type="submit" disabled={!companyUserId.trim()}>
            Load branches
          </Button>
        </form>

        {!submittedId ? null : isLoading ? (
          <div className="grid gap-4 md:grid-cols-2">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : branches.length === 0 ? (
          <EmptyState title="No branches found for this user" />
        ) : (
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {branches.map((assignment: CompanyUserBranchAssignment) => (
              <li
                key={assignment.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-900">
                    {assignment.branch.name}
                  </p>
                  <code className="text-xs text-slate-500">
                    {assignment.branch.code}
                  </code>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {assignment.is_primary && (
                    <Badge variant="primary">Primary</Badge>
                  )}
                  <StatusBadge status={assignment.branch.status} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

// ─── Upsert Dialog ────────────────────────────────────────────────────────────

interface UpsertFeatureDialogProps {
  open: boolean;
  editing: CompanyFeature | null;
  onClose: () => void;
  onSubmit: (values: FeatureFormValues) => void;
  isPending: boolean;
}

function UpsertFeatureDialog({
  open,
  editing,
  onClose,
  onSubmit,
  isPending,
}: UpsertFeatureDialogProps) {
  const form = useForm<FeatureFormValues>({
    resolver: zodResolver(featureSchema),
    values: editing
      ? {
          feature_key: editing.feature_key,
          display_name: editing.display_name,
          description: editing.description ?? '',
          is_enabled: editing.is_enabled,
        }
      : undefined,
    defaultValues: {
      feature_key: editing?.feature_key ?? '',
      display_name: editing?.display_name ?? '',
      description: editing?.description ?? '',
      is_enabled: editing?.is_enabled ?? true,
    },
  });

  // Reset form when the editing target changes
  const key = editing?.id ?? 'new';

  const handleClose = () => {
    form.reset();
    onClose();
  };

  return (
    <Dialog key={key} open={open} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent side="right" size="md">
        <DialogHeader>
          <DialogTitle>
            {editing ? 'Edit feature' : 'Create feature'}
          </DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div>
              <div className="space-y-4">
                <FormField
                  control={form.control}
                  name="feature_key"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Feature key <span className="text-red-600">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="claims:advanced_routing"
                          {...field}
                          disabled={!!editing}
                        />
                      </FormControl>
                      <FormDescription className="text-xs">
                        Lowercase; use colons as namespace separators.
                        {editing && ' Cannot be changed after creation.'}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="display_name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Display name <span className="text-red-600">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Advanced Claims Routing"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="description"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Description</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder="Briefly describe what this feature enables..."
                          rows={2}
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>

            <FormField
              control={form.control}
              name="is_enabled"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between gap-3 space-y-0 rounded-md border border-slate-200 px-4 py-3">
                  <div>
                    <FormLabel className="mb-0">Enabled company-wide</FormLabel>
                    <FormDescription className="text-xs">
                      When disabled, no branch can override this feature on.
                    </FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={handleClose}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending
                  ? 'Saving...'
                  : editing
                    ? 'Save changes'
                    : 'Create feature'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

const FEATURE_FILTER_KEYS = ['is_enabled'] as const;
type FeatureFilterKey = (typeof FEATURE_FILTER_KEYS)[number];
const FEATURE_STATUS_OPTIONS = [
  { value: 'true', label: 'Enabled' },
  { value: 'false', label: 'Disabled' },
];

// ─── Page ─────────────────────────────────────────────────────────────────────

export function CompanyFeaturesPage() {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('branches:manage-access');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CompanyFeature | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteName, setDeleteName] = useState('');

  const { tableProps, state } = useServerTable<
    CompanyFeature,
    FeatureFilterKey
  >({
    queryKey: companyFeaturesKeys.lists(),
    fetcher: (params, signal) =>
      companyFeaturesApi.listCompanyFeatures(params, signal),
    filterKeys: FEATURE_FILTER_KEYS,
    defaultSortBy: 'feature_key',
    defaultSortOrder: 'ASC',
    defaultLimit: 10,
  });

  const upsertMutation = useUpsertCompanyFeature();
  const deleteMutation = useDeleteCompanyFeature();

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(feature: CompanyFeature) {
    setEditing(feature);
    setDialogOpen(true);
  }

  function openDelete(feature: CompanyFeature) {
    setDeleteId(feature.id);
    setDeleteName(feature.display_name);
  }

  function handleSubmit(values: FeatureFormValues) {
    const dto: UpsertCompanyFeatureDto = {
      feature_key: values.feature_key,
      display_name: values.display_name,
      description: values.description || undefined,
      is_enabled: values.is_enabled,
    };
    upsertMutation.mutate(dto, {
      onSuccess: () => {
        setDialogOpen(false);
        setEditing(null);
      },
    });
  }

  const columns: Column<CompanyFeature>[] = [
    {
      key: 'feature_key',
      header: 'Feature',
      sortable: true,
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-slate-900">{r.display_name}</p>
          <code className="text-xs text-slate-500">{r.feature_key}</code>
        </div>
      ),
    },
    {
      key: 'is_enabled',
      header: 'Status',
      sortable: true,
      cell: (r) => (
        <StatusBadge status={r.is_enabled ? 'enabled' : 'disabled'} />
      ),
    },
    {
      key: 'description',
      header: 'Description',
      cell: (r) => (
        <span className="text-sm text-slate-500 line-clamp-1">
          {r.description || '—'}
        </span>
      ),
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      cell: (r) => (
        <span className="text-sm text-slate-500">
          {format(new Date(r.created_at), 'MMM d, yyyy')}
        </span>
      ),
    },
  ];

  const rowActions = [
    {
      label: 'Edit',
      icon: Pencil,
      hidden: !canManage,
      onClick: openEdit,
    },
    {
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      separator: true,
      hidden: !canManage,
      onClick: openDelete,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Company features"
        description="Feature flags that can be toggled per branch."
        action={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Create feature
            </Button>
          ) : undefined
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search features…"
        filters={tableFilters(state.filters, [
          {
            key: 'is_enabled',
            label: 'Status',
            options: FEATURE_STATUS_OPTIONS,
          },
        ])}
        rowActions={canManage ? rowActions : undefined}
        emptyMessage="No features yet"
      />

      <UpsertFeatureDialog
        open={dialogOpen}
        editing={editing}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
        isPending={upsertMutation.isPending}
      />

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Delete feature?"
        description={`This will permanently delete "${deleteName}" and remove all branch-level overrides for this feature. This action cannot be undone.`}
        confirmLabel="Delete feature"
        onConfirm={() =>
          deleteMutation.mutate(deleteId!, {
            onSuccess: () => setDeleteId(null),
          })
        }
        loading={deleteMutation.isPending}
      />

      <UserBranchesPanel />
    </div>
  );
}
