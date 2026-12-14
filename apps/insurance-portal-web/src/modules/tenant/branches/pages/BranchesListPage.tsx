import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Eye, Power, PowerOff, Trash2 } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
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
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  branchesKeys,
  useCreateBranch,
  useUpdateBranchStatus,
  useDeleteBranch,
} from '@/modules/tenant/branches/hooks';
import type { Branch } from '@/types';
import {
  branchesApi,
  type CreateBranchDto,
} from '@/modules/tenant/branches/api/branches';

const BRANCH_FILTER_KEYS = ['status'] as const;
type BranchFilterKey = (typeof BRANCH_FILTER_KEYS)[number];
const BRANCH_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

// ─── Schema ──────────────────────────────────────────────────────────────────

const createSchema = z.object({
  name: z.string().min(2, 'Branch name must be at least 2 characters').max(120),
  code: z
    .string()
    .min(1, 'Branch code is required')
    .max(50)
    .regex(
      /^[A-Za-z0-9_-]+$/,
      'Letters, numbers, hyphens and underscores only',
    ),
  phone: z
    .string()
    .regex(/^\+?[\d\s\-().]{7,30}$/, 'Invalid phone number')
    .optional()
    .or(z.literal('')),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
  // Address
  address_street: z.string().max(200).optional(),
  address_city: z.string().max(100).optional(),
  address_region: z.string().max(100).optional(),
  address_country: z.string().max(100).optional(),
  address_postal_code: z.string().max(20).optional(),
  is_head_office: z.boolean().optional(),
});

type CreateFormValues = z.infer<typeof createSchema>;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: string }) {
  return (
    <h3 className="mb-3 text-sm font-semibold text-slate-900">{children}</h3>
  );
}

// ─── Create Dialog ────────────────────────────────────────────────────────────

interface CreateBranchDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (values: CreateFormValues) => void;
  isPending: boolean;
}

function CreateBranchDialog({
  open,
  onClose,
  onSubmit,
  isPending,
}: CreateBranchDialogProps) {
  const form = useForm<CreateFormValues>({
    resolver: zodResolver(createSchema),
    defaultValues: {
      name: '',
      code: '',
      phone: '',
      email: '',
      address_street: '',
      address_city: '',
      address_region: '',
      address_country: '',
      address_postal_code: '',
      is_head_office: false,
    },
  });

  const handleClose = () => {
    form.reset();
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && handleClose()}>
      <DialogContent side="right" size="lg">
        <DialogHeader>
          <DialogTitle>Create branch</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
            <div>
              <SectionLabel>Branch identity</SectionLabel>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem className="sm:col-span-2">
                      <FormLabel>
                        Branch name <span className="text-red-600">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Dar es Salaam Main Branch"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="code"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>
                        Branch code <span className="text-red-600">*</span>
                      </FormLabel>
                      <FormControl>
                        <Input placeholder="DAR-MAIN" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-5">
              <SectionLabel>Branch role</SectionLabel>
              <FormField
                control={form.control}
                name="is_head_office"
                render={({ field }) => (
                  <FormItem>
                    <label className="flex items-start gap-3 rounded-md border border-slate-200 p-3">
                      <FormControl>
                        <Checkbox
                          checked={field.value ?? false}
                          onCheckedChange={(checked) => field.onChange(checked === true)}
                          onBlur={field.onBlur}
                          ref={field.ref}
                        />
                      </FormControl>
                      <span>
                        <span className="block text-sm font-medium text-slate-900">
                          Set as head office
                        </span>
                        <span className="mt-0.5 block text-xs text-slate-500">
                          Customer portal quotations use the active HQ branch
                          default sales point.
                        </span>
                      </span>
                    </label>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <div className="border-t border-slate-200 pt-5">
              <SectionLabel>Contact</SectionLabel>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="email"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Email</FormLabel>
                      <FormControl>
                        <Input
                          type="email"
                          placeholder="branch@company.com"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Phone</FormLabel>
                      <FormControl>
                        <Input placeholder="+255 712 345 678" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>

            <div className="border-t border-slate-200 pt-5">
              <SectionLabel>Address</SectionLabel>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="address_street"
                  render={({ field }) => (
                    <FormItem className="sm:col-span-2">
                      <FormLabel>Street</FormLabel>
                      <FormControl>
                        <Input placeholder="123 Uhuru Street" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="address_city"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>City</FormLabel>
                      <FormControl>
                        <Input placeholder="Dar es Salaam" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="address_region"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Region</FormLabel>
                      <FormControl>
                        <Input placeholder="Dar es Salaam Region" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="address_country"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Country</FormLabel>
                      <FormControl>
                        <Input placeholder="Tanzania" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="address_postal_code"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Postal code</FormLabel>
                      <FormControl>
                        <Input placeholder="11101" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
            </div>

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
                {isPending ? 'Creating…' : 'Create branch'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function BranchesListPage() {
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  const { tableProps, state } = useServerTable<Branch, BranchFilterKey>({
    queryKey: branchesKeys.lists(),
    fetcher: (params, signal) => branchesApi.listBranches(params, signal),
    filterKeys: BRANCH_FILTER_KEYS,
    defaultSortBy: 'created_at',
    defaultLimit: 10,
  });

  const createMutation = useCreateBranch();
  const statusMutation = useUpdateBranchStatus();
  const deleteMutation = useDeleteBranch();

  const columns: Column<Branch>[] = [
    {
      key: 'policy_numbering_code',
      header: 'Policy numbering code',
      cell: (row) => row.policy_numbering_code ?? 'Assigned automatically',
      defaultVisible: false,
    },
    {
      key: 'name',
      header: 'Branch',
      sortable: true,
      cell: (r) => (
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-slate-900">{r.name}</p>
            {r.is_head_office && <Badge variant="outline">HQ</Badge>}
          </div>
          <code className="text-xs text-slate-500">{r.code}</code>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (r) => <StatusBadge status={r.status} />,
    },
    {
      key: 'email',
      header: 'Email',
      sortable: true,
      cell: (r) =>
        r.email ? (
          <a
            href={`mailto:${r.email}`}
            className="text-sm text-blue-600 hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {r.email}
          </a>
        ) : (
          '—'
        ),
    },
    {
      key: 'phone',
      header: 'Phone',
      sortable: true,
      cell: (r) => (
        <span className="text-sm text-slate-600">{r.phone ?? '—'}</span>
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
      label: 'View details',
      icon: Eye,
      onClick: (r: Branch) => navigate(`/apps/branches/${r.id}`),
    },
    {
      label: 'Deactivate',
      icon: PowerOff,
      separator: true,
      hidden: (r: Branch) => r.status !== 'active',
      disabled: statusMutation.isPending,
      onClick: (r: Branch) =>
        statusMutation.mutate({ id: r.id, status: 'inactive' }),
    },
    {
      label: 'Activate',
      icon: Power,
      separator: true,
      hidden: (r: Branch) => r.status === 'active',
      disabled: statusMutation.isPending,
      onClick: (r: Branch) =>
        statusMutation.mutate({ id: r.id, status: 'active' }),
    },
    {
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      separator: true,
      onClick: (r: Branch) => setDeleteId(r.id),
    },
  ];

  function handleCreate(v: CreateFormValues) {
    const dto: CreateBranchDto = {
      name: v.name,
      code: v.code,
      phone: v.phone || undefined,
      email: v.email || undefined,
      address: {
        street: v.address_street || undefined,
        city: v.address_city || undefined,
        region: v.address_region || undefined,
        country: v.address_country || undefined,
        postal_code: v.address_postal_code || undefined,
      },
      is_head_office: v.is_head_office ?? false,
    };
    createMutation.mutate(dto, { onSuccess: () => setCreateOpen(false) });
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Branches"
        action={
          <Button onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create branch
          </Button>
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search branches…"
        filters={tableFilters(state.filters, [
          { key: 'status', label: 'Status', options: BRANCH_STATUS_OPTIONS },
        ])}
        rowActions={rowActions}
        emptyMessage="No branches yet"
      />

      <CreateBranchDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onSubmit={handleCreate}
        isPending={createMutation.isPending}
      />

      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => !o && setDeleteId(null)}
        title="Delete branch?"
        description="This will permanently delete the branch and all its user assignments. This action cannot be undone."
        confirmLabel="Delete branch"
        onConfirm={() =>
          deleteMutation.mutate(deleteId!, {
            onSuccess: () => setDeleteId(null),
          })
        }
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
