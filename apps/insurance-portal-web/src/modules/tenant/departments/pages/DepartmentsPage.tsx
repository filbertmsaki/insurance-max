import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Plus, Pencil, Power, PowerOff, Trash2, Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { PageHeader } from '@/components/shared/PageHeader';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { branchesApi } from '@/modules/tenant/branches/api/branches';
import {
  DepartmentForm,
  type DepartmentFormValues,
} from '@/modules/tenant/departments/components/DepartmentForm';
import {
  departmentsKeys,
  useCreateDepartment,
  useUpdateDepartment,
  useUpdateDepartmentStatus,
  useDeleteDepartment,
} from '@/modules/tenant/departments/hooks';
import {
  departmentsApi,
  type DepartmentRecord,
} from '@/modules/tenant/departments/api/departments';

const DEPARTMENT_FILTER_KEYS = ['status', 'branch_id'] as const;
type DepartmentFilterKey = (typeof DEPARTMENT_FILTER_KEYS)[number];
const DEPARTMENT_STATUS_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'inactive', label: 'Inactive' },
];

export function DepartmentsPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canCreate = hasPermission('departments:create');
  const canUpdate = hasPermission('departments:update');
  const canDelete = hasPermission('departments:delete');

  const { data: branchOptions = [] } = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: branchesApi.getAllBranches,
    staleTime: 60_000,
  });

  const { tableProps, state } = useServerTable<
    DepartmentRecord,
    DepartmentFilterKey
  >({
    queryKey: departmentsKeys.lists(),
    fetcher: (params, signal) => departmentsApi.listDepartments(params, signal),
    filterKeys: DEPARTMENT_FILTER_KEYS,
    defaultSortBy: 'created_at',
    defaultLimit: 10,
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DepartmentRecord | null>(null);
  const [deleteItem, setDeleteItem] = useState<DepartmentRecord | null>(null);

  const createMutation = useCreateDepartment();
  const updateMutation = useUpdateDepartment(editing?.id ?? undefined);
  const statusMutation = useUpdateDepartmentStatus();
  const deleteMutation = useDeleteDepartment();

  const columns: Column<DepartmentRecord>[] = [
    {
      key: 'name',
      header: 'Department',
      sortable: true,
      cell: (row) => (
        <div>
          <p className="font-medium text-slate-900">{row.name}</p>
          <p className="text-xs text-slate-500">{row.code}</p>
        </div>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'branch',
      header: 'Branches',
      cell: (row) =>
        row.branches?.length ? (
          <span className="line-clamp-1 text-sm text-slate-600">
            {row.branches.map((branch) => branch.name).join(', ')}
          </span>
        ) : (
          <span className="text-sm text-slate-500">Company-wide</span>
        ),
    },
    {
      key: 'description',
      header: 'Description',
      cell: (row) => (
        <span className="line-clamp-1 text-sm text-slate-500">
          {row.description || '—'}
        </span>
      ),
    },
    {
      key: 'created_at',
      header: 'Created',
      sortable: true,
      cell: (row) => (
        <span className="text-sm text-slate-500">
          {new Date(row.created_at).toLocaleDateString()}
        </span>
      ),
    },
  ];

  const rowActions = [
    {
      label: 'View details',
      icon: Eye,
      onClick: (row: DepartmentRecord) =>
        navigate(`/apps/departments/${row.id}`),
    },
    {
      label: 'Edit',
      icon: Pencil,
      hidden: !canUpdate,
      onClick: (row: DepartmentRecord) => {
        setEditing(row);
        setDialogOpen(true);
      },
    },
    {
      label: 'Deactivate',
      icon: PowerOff,
      separator: true,
      hidden: (row: DepartmentRecord) => !canUpdate || row.status !== 'active',
      onClick: (row: DepartmentRecord) =>
        statusMutation.mutate({ departmentId: row.id, status: 'inactive' }),
    },
    {
      label: 'Activate',
      icon: Power,
      separator: true,
      hidden: (row: DepartmentRecord) => !canUpdate || row.status === 'active',
      onClick: (row: DepartmentRecord) =>
        statusMutation.mutate({ departmentId: row.id, status: 'active' }),
    },
    {
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      separator: true,
      hidden: !canDelete,
      onClick: (row: DepartmentRecord) => setDeleteItem(row),
    },
  ];

  function handleSubmit(values: DepartmentFormValues) {
    const dto = {
      name: values.name,
      description: values.description || undefined,
      branch_ids: values.branch_ids,
    };

    if (editing) {
      updateMutation.mutate(dto, {
        onSuccess: () => {
          setDialogOpen(false);
          setEditing(null);
        },
      });
      return;
    }

    createMutation.mutate(dto, {
      onSuccess: () => {
        setDialogOpen(false);
        setEditing(null);
      },
    });
  }

  return (
    <div>
      <PageHeader
        title="Departments"
        action={
          canCreate ? (
            <Button
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              New department
            </Button>
          ) : undefined
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search departments…"
        filters={tableFilters(state.filters, [
          {
            key: 'status',
            label: 'Status',
            options: DEPARTMENT_STATUS_OPTIONS,
          },
          {
            key: 'branch_id',
            label: 'Branch',
            options: branchOptions.map((branch) => ({
              value: branch.id,
              label: branch.name,
            })),
          },
        ])}
        rowActions={rowActions}
        emptyMessage="No departments yet"
      />

      <DepartmentForm
        open={dialogOpen}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        editing={editing}
        branchOptions={branchOptions}
        isPending={createMutation.isPending}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={!!deleteItem}
        onOpenChange={(o) => !o && setDeleteItem(null)}
        title="Delete department?"
        description="This permanently deletes the department and cannot be undone."
        confirmLabel="Delete department"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteItem) {
            deleteMutation.mutate(deleteItem.id, {
              onSuccess: () => setDeleteItem(null),
            });
          }
        }}
      />
    </div>
  );
}
