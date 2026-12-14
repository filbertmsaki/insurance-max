import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Star, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FormField } from '@/components/ui/form-field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { ActionMenu } from '@/components/shared/ActionMenu';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from '@/components/shared/ContentStates';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Checkbox } from '@/components/ui/checkbox';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { branchesApi } from '@/modules/tenant/branches/api/branches';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { salePointsApi, type SalePointRecord } from '../api/sale-points';

type ApiError = { response?: { data?: { message?: string } } };

export function SalePointsPage() {
  const client = useQueryClient();
  const canCreate = useAuthStore((state) =>
    state.hasPermission('sale-points:create'),
  );
  const canUpdate = useAuthStore((state) =>
    state.hasPermission('sale-points:update'),
  );
  const canDelete = useAuthStore((state) =>
    state.hasPermission('sale-points:delete'),
  );
  const canManage = canCreate || canUpdate || canDelete;
  const [branchId, setBranchId] = useState('');
  const [editing, setEditing] = useState<SalePointRecord | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [deleting, setDeleting] = useState<SalePointRecord | null>(null);

  const branches = useQuery({
    queryKey: ['branches', 'sale-point-selector'],
    queryFn: branchesApi.getAllBranches,
  });
  const activeBranches = useMemo(
    () => (branches.data ?? []).filter((branch) => branch.status === 'active'),
    [branches.data],
  );
  const points = useQuery({
    queryKey: ['sale-points', branchId || 'all'],
    queryFn: () => salePointsApi.getAll(branchId || undefined),
  });

  const invalidate = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['sale-points'] }),
      client.invalidateQueries({ queryKey: ['branch-sale-points'] }),
      client.invalidateQueries({ queryKey: ['organization-context'] }),
    ]);
  };
  const save = useMutation({
    mutationFn: () => {
      if (!branchId) throw new Error('Select a branch first.');
      return editing
        ? salePointsApi.update(branchId, editing.id, {
            sale_point_code: code.trim(),
            sale_point_name: name.trim(),
            is_default: isDefault,
          })
        : salePointsApi.create(branchId, {
            sale_point_code: code.trim(),
            sale_point_name: name.trim(),
            is_default: isDefault,
          });
    },
    onSuccess: async () => {
      await invalidate();
      setDialogOpen(false);
      toast.success(editing ? 'Sales point updated' : 'Sales point created');
    },
    onError: (error: ApiError) =>
      toast.error(
        error.response?.data?.message ?? 'Unable to save sales point',
      ),
  });

  const runAction = async (
    point: SalePointRecord,
    action: (branchId: string, pointId: string) => Promise<unknown>,
    success: string,
  ) => {
    try {
      await action(point.branchId, point.id);
      await invalidate();
      toast.success(success);
    } catch (error) {
      toast.error(
        (error as ApiError).response?.data?.message ?? 'Operation failed',
      );
    }
  };
  const openForm = (point?: SalePointRecord) => {
    setEditing(point ?? null);
    setBranchId(point?.branchId ?? branchId);
    setCode(point?.salePointCode ?? '');
    setName(point?.salePointName ?? '');
    setIsDefault(point?.isDefault ?? false);
    setDialogOpen(true);
  };

  const rows = points.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Sales points"
        description="TIRA sales-point codes assigned to your active branches."
        action={
          canCreate ? (
            <Button
              onClick={() => openForm()}
              disabled={!activeBranches.length}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add sales point
            </Button>
          ) : null
        }
      />
      <Card className="overflow-hidden">
        <div className="border-b border-slate-200 p-3 sm:px-4">
          <NativeSelect
            aria-label="Filter by branch"
            containerClassName="max-w-sm"
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
          >
            <option value="">All active branches</option>
            {activeBranches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name} ({branch.code})
              </option>
            ))}
          </NativeSelect>
        </div>
        {branches.isLoading || points.isLoading ? (
          <TableSkeleton bare rows={4} columns={4} />
        ) : branches.isError || points.isError ? (
          <ErrorState
            title="Could not load branches or sales points"
            description="Check your organization access."
            onRetry={() => {
              void branches.refetch();
              void points.refetch();
            }}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No sales points found"
            description="Choose another branch or add a sales point."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Sales point</TableHead>
                <TableHead>Code</TableHead>
                <TableHead>Branch</TableHead>
                <TableHead>Status</TableHead>
                {canManage ? (
                  <TableHead className="w-12">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((point) => (
                <TableRow key={point.id}>
                  <TableCell className="font-medium text-slate-900">
                    {point.salePointName || point.salePointCode}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {point.salePointCode}
                  </TableCell>
                  <TableCell>
                    {point.branchName} ({point.branchCode})
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      <StatusBadge
                        status={point.isActive ? 'active' : 'inactive'}
                      />
                      {point.isDefault ? (
                        <Badge variant="outline">
                          <Star aria-hidden="true" /> Default
                        </Badge>
                      ) : null}
                    </div>
                  </TableCell>
                  {canManage ? (
                    <TableCell className="text-right">
                      <ActionMenu
                        ariaLabel={`Actions for ${point.salePointCode}`}
                        items={[
                          ...(canUpdate
                            ? [
                                {
                                  label: 'Edit',
                                  icon: <Pencil className="h-4 w-4" />,
                                  onClick: () => openForm(point),
                                },
                              ]
                            : []),
                          ...(canUpdate && !point.isDefault && point.isActive
                            ? [
                                {
                                  label: 'Set default',
                                  onClick: () =>
                                    void runAction(
                                      point,
                                      salePointsApi.setDefault,
                                      'Default sales point updated',
                                    ),
                                },
                              ]
                            : []),
                          ...(canUpdate
                            ? [
                                {
                                  label: point.isActive
                                    ? 'Deactivate'
                                    : 'Activate',
                                  onClick: () =>
                                    void runAction(
                                      point,
                                      (branch, id) =>
                                        salePointsApi.setStatus(
                                          branch,
                                          id,
                                          !point.isActive,
                                        ),
                                      point.isActive
                                        ? 'Sales point deactivated'
                                        : 'Sales point activated',
                                    ),
                                },
                              ]
                            : []),
                          ...(canDelete && !point.isDefault
                            ? [
                                {
                                  label: 'Delete',
                                  icon: <Trash2 className="h-4 w-4" />,
                                  destructive: true,
                                  separatorBefore: true,
                                  onClick: () => setDeleting(point),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent side="right" size="md">
          <DialogHeader>
            <DialogTitle>
              {editing ? 'Edit sales point' : 'Add sales point'}
            </DialogTitle>
          </DialogHeader>
          <div className="grid gap-4">
            <FormField id="sale-point-branch" label="Branch" required>
              <NativeSelect
                value={branchId}
                disabled={!!editing}
                onChange={(event) => setBranchId(event.target.value)}
              >
                <option value="">Select branch</option>
                {activeBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.code})
                  </option>
                ))}
              </NativeSelect>
            </FormField>
            <FormField id="sale-point-code" label="Sales point code" required>
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            </FormField>
            <FormField id="sale-point-name" label="Sales point name" required>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <Checkbox
                checked={isDefault}
                onCheckedChange={(checked) => setIsDefault(checked === true)}
              />
              Make this the branch default
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            {(editing ? canUpdate : canCreate) ? (
              <Button
                onClick={() => save.mutate()}
                disabled={
                  save.isPending || !branchId || !code.trim() || !name.trim()
                }
              >
                {save.isPending ? 'Saving…' : 'Save sales point'}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title="Delete sales point?"
        description={`${deleting?.salePointCode ?? 'This sales point'} will be removed from its branch.`}
        confirmLabel="Delete"
        onConfirm={() => {
          if (deleting) {
            void runAction(deleting, salePointsApi.remove, 'Sales point deleted');
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}
