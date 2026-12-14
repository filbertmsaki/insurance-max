import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Pencil, Trash2, Power, PowerOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { EmptyState } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import {
  DepartmentForm,
  type DepartmentFormValues,
} from '@/modules/tenant/departments/components/DepartmentForm';
import {
  useDepartment,
  useUpdateDepartment,
  useUpdateDepartmentStatus,
  useDeleteDepartment,
} from '@/modules/tenant/departments/hooks';
import { useQuery } from '@tanstack/react-query';
import { branchesApi } from '@/modules/tenant/branches/api/branches';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function DepartmentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: department, isLoading } = useDepartment(id);
  usePageTitle(department?.name && `Department ${department.name}`);
  const { data: branchOptions = [] } = useQuery({
    queryKey: ['branches', 'all'],
    queryFn: branchesApi.getAllBranches,
    staleTime: 60_000,
  });

  const updateMutation = useUpdateDepartment(id);
  const statusMutation = useUpdateDepartmentStatus();
  const deleteMutation = useDeleteDepartment();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  if (isLoading) {
    return (
      <div className="space-y-5">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!department) {
    return (
      <Card>
        <EmptyState
          title="Department not found"
          action={
            <Button
              variant="outline"
              onClick={() => navigate('/apps/departments')}
            >
              Back to departments
            </Button>
          }
        />
      </Card>
    );
  }

  function handleSubmit(values: DepartmentFormValues) {
    updateMutation.mutate(
      {
        name: values.name,
        description: values.description || undefined,
        branch_ids: values.branch_ids,
      },
      { onSuccess: () => setEditOpen(false) },
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={department.name}
        status={<StatusBadge status={department.status} />}
        meta={department.code}
        action={
          <>
            <Button
              variant="outline"
              onClick={() =>
                statusMutation.mutate({
                  departmentId: department.id,
                  status:
                    department.status === 'active' ? 'inactive' : 'active',
                })
              }
              disabled={statusMutation.isPending}
            >
              {department.status === 'active' ? (
                <>
                  <PowerOff className="h-4 w-4" aria-hidden="true" />
                  Deactivate
                </>
              ) : (
                <>
                  <Power className="h-4 w-4" aria-hidden="true" />
                  Activate
                </>
              )}
            </Button>
            <Button variant="outline" onClick={() => setEditOpen(true)}>
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit
            </Button>
            <Button variant="danger-outline" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete
            </Button>
          </>
        }
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard title="Details">
          <KeyValueGrid
            columns={2}
            items={[
              { label: 'Name', value: department.name },
              { label: 'Code', value: department.code },
              {
                label: 'Status',
                value: <StatusBadge status={department.status} />,
              },
              {
                label: 'Created',
                value: new Date(department.created_at).toLocaleString(),
              },
              {
                label: 'Description',
                value: department.description || '—',
              },
            ]}
          />
        </SectionCard>

        <SectionCard title="Branches">
          {department.branches?.length ? (
            <ul className="divide-y divide-slate-100 text-sm text-slate-700">
              {department.branches.map((branch) => (
                <li key={branch.id} className="py-2 first:pt-0 last:pb-0">
                  {branch.name}{' '}
                  <span className="text-slate-500">({branch.code})</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-500">
              Company-wide (all branches)
            </p>
          )}
        </SectionCard>
      </div>

      <DepartmentForm
        open={editOpen}
        onClose={() => setEditOpen(false)}
        editing={department}
        branchOptions={branchOptions}
        isPending={updateMutation.isPending}
        onSubmit={handleSubmit}
      />

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete department?"
        description={`This permanently deletes "${department.name}" and cannot be undone.`}
        confirmLabel="Delete department"
        loading={deleteMutation.isPending}
        onConfirm={() =>
          deleteMutation.mutate(department.id, {
            onSuccess: () => navigate('/apps/departments'),
          })
        }
      />
    </div>
  );
}
