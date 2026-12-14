import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Pencil,
  Trash2,
  Power,
  PowerOff,
  RotateCcw,
  Plus,
  Star,
  GitBranch,
  Users,
  Tag,
  MapPin,
  Zap,
  Mail,
  Phone,
} from 'lucide-react';
import { toast } from 'sonner';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { NativeSelect } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/shared/ContentStates';
import { SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  useBranch,
  useUpdateBranch,
  useUpdateBranchStatus,
  useDeleteBranch,
  useBranchFeatures,
  useSetBranchFeature,
  useRemoveBranchFeatureOverride,
} from '@/modules/tenant/branches/hooks';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import type { Branch, EffectiveBranchFeature } from '@/types';
import { salePointsApi } from '@/modules/tenant/sale-points/api/sale-points';
import type { SalePointRecord as TiramisSalePointRecord } from '@/modules/tenant/sale-points/api/sale-points';
import {
  branchesApi,
  type BranchUserAssignment,
  type UpdateBranchDto,
} from '@/modules/tenant/branches/api/branches';
import { usePageTitle } from '@/modules/shared/meta/page-title';

type ApiErrorLike = { response?: { data?: { message?: string } } };

// ─── Schema ──────────────────────────────────────────────────────────────────

const editSchema = z.object({
  name: z.string().min(2, 'Minimum 2 characters').max(120).optional(),
  code: z
    .string()
    .max(50)
    .regex(/^[A-Za-z0-9_-]+$/, 'Letters, numbers, hyphens and underscores only')
    .optional()
    .or(z.literal('')),
  phone: z
    .string()
    .regex(/^\+?[\d\s\-().]{7,30}$/, 'Invalid phone')
    .optional()
    .or(z.literal('')),
  email: z.string().email('Invalid email').optional().or(z.literal('')),
  address_street: z.string().max(200).optional(),
  address_city: z.string().max(100).optional(),
  address_region: z.string().max(100).optional(),
  address_country: z.string().max(100).optional(),
  address_postal_code: z.string().max(20).optional(),
  is_head_office: z.boolean().optional(),
});

type EditFormValues = z.infer<typeof editSchema>;

// ─── Helpers ─────────────────────────────────────────────────────────────────

function SectionLabel({ children }: { children: string }) {
  return (
    <h3 className="mb-3 text-sm font-semibold text-slate-900">{children}</h3>
  );
}

function DetailRow({
  label,
  value,
}: {
  label: React.ReactNode;
  value?: React.ReactNode;
}) {
  return (
    <div className="border-b border-slate-200 py-3 last:border-0">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 break-words text-sm text-slate-900">
        {value ?? '—'}
      </div>
    </div>
  );
}

// ─── Edit Dialog ──────────────────────────────────────────────────────────────

interface EditDialogProps {
  open: boolean;
  branch: Branch;
  onClose: () => void;
  onSubmit: (data: UpdateBranchDto) => void;
  isPending: boolean;
}

function EditBranchDialog({
  open,
  branch,
  onClose,
  onSubmit,
  isPending,
}: EditDialogProps) {
  const form = useForm<EditFormValues>({
    resolver: zodResolver(editSchema),
    defaultValues: {
      name: branch.name,
      code: branch.code,
      phone: branch.phone ?? '',
      email: branch.email ?? '',
      address_street: branch.address?.street ?? '',
      address_city: branch.address?.city ?? '',
      address_region: branch.address?.region ?? '',
      address_country: branch.address?.country ?? '',
      address_postal_code: branch.address?.postal_code ?? '',
      is_head_office: branch.is_head_office,
    },
  });

  const handleSubmit = (values: EditFormValues) => {
    const payload: UpdateBranchDto = {};

    if (values.name) payload.name = values.name;
    if (values.code !== undefined) payload.code = values.code || undefined;
    if (values.phone !== undefined) payload.phone = values.phone || undefined;
    if (values.email !== undefined) payload.email = values.email || undefined;
    payload.is_head_office = values.is_head_office ?? false;

    const hasAddress =
      values.address_street ||
      values.address_city ||
      values.address_region ||
      values.address_country ||
      values.address_postal_code;
    if (hasAddress) {
      payload.address = {
        street: values.address_street || undefined,
        city: values.address_city || undefined,
        region: values.address_region || undefined,
        country: values.address_country || undefined,
        postal_code: values.address_postal_code || undefined,
      };
    }

    onSubmit(payload);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent side="right" size="lg">
        <DialogHeader>
          <DialogTitle>Edit branch</DialogTitle>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(handleSubmit)}
            className="space-y-5"
          >
            <div>
              <SectionLabel>Branch identity</SectionLabel>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem className="sm:col-span-2">
                      <FormLabel>Branch name</FormLabel>
                      <FormControl>
                        <Input {...field} />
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
                      <FormLabel>Branch code</FormLabel>
                      <FormControl>
                        <Input {...field} />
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
                          onCheckedChange={(checked) =>
                            field.onChange(checked === true)
                          }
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
                onClick={onClose}
                disabled={isPending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

// ─── Branch Features Tab ──────────────────────────────────────────────────────

function BranchFeaturesTab({ branchId }: { branchId: string }) {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('branches:manage-access');

  const { data: features = [], isLoading } = useBranchFeatures(branchId);
  const setFeature = useSetBranchFeature();
  const removeOverride = useRemoveBranchFeatureOverride();

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </div>
    );
  }

  return (
    <SectionCard
      title="Feature access"
      description="Company-disabled features cannot be overridden."
      flush
    >
      {features.length === 0 ? (
        <EmptyState
          title="No company features defined"
          description="Add features in Company features first, then they will appear here."
        />
      ) : (
        <ul className="divide-y divide-slate-200">
          {features.map((feat: EffectiveBranchFeature) => {
            const companyDisabled = !feat.company_enabled;
            const isPending =
              (setFeature.isPending &&
                setFeature.variables?.companyFeatureId ===
                  feat.company_feature_id) ||
              (removeOverride.isPending &&
                removeOverride.variables?.companyFeatureId ===
                  feat.company_feature_id);

            return (
              <li
                key={feat.company_feature_id}
                className="flex items-start gap-4 px-5 py-3"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">
                    {feat.display_name}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2">
                    <code className="text-xs text-slate-500">
                      {feat.feature_key}
                    </code>
                    {companyDisabled && (
                      <Badge variant="muted">Company disabled</Badge>
                    )}
                    {feat.has_branch_override && (
                      <Badge variant="primary">Branch override</Badge>
                    )}
                  </div>
                  {feat.description && (
                    <p className="mt-1 text-xs text-slate-500">
                      {feat.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {canManage && feat.has_branch_override && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title="Reset to company default"
                      aria-label={`Reset ${feat.display_name} to company default`}
                      disabled={isPending}
                      onClick={() =>
                        removeOverride.mutate({
                          branchId,
                          companyFeatureId: feat.company_feature_id,
                        })
                      }
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  )}
                  <Switch
                    aria-label={`${feat.display_name} enabled for this branch`}
                    checked={feat.branch_enabled}
                    disabled={companyDisabled || isPending || !canManage}
                    onCheckedChange={
                      canManage
                        ? (checked) =>
                            setFeature.mutate({
                              branchId,
                              companyFeatureId: feat.company_feature_id,
                              is_enabled: checked,
                            })
                        : undefined
                    }
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

function BranchUsersTab({ branchId }: { branchId: string }) {
  const queryClient = useQueryClient();
  const [selectedUsers, setSelectedUsers] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [removeTarget, setRemoveTarget] = useState<BranchUserAssignment | null>(
    null,
  );
  const [replacementBranchId, setReplacementBranchId] = useState('');
  const canManage = useAuthStore((state) =>
    state.hasPermission('branches:manage-access'),
  );

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['branch-users', branchId],
    queryFn: () => branchesApi.getBranchUsers(branchId),
  });
  const { data: eligibleUsers = [] } = useQuery({
    queryKey: ['eligible-branch-users', branchId, search],
    queryFn: () => branchesApi.getEligibleBranchUsers(branchId, search),
    enabled: canManage,
  });
  const { data: removalBranches = [] } = useQuery({
    queryKey: ['user-branches-for-removal', removeTarget?.company_user_id],
    queryFn: () => branchesApi.getUserBranches(removeTarget!.company_user_id),
    enabled: !!removeTarget?.is_active_branch,
  });

  const assignMutation = useMutation({
    mutationFn: () =>
      branchesApi.assignBranchUser(branchId, {
        company_user_id: selectedUsers[0] ?? '',
        company_user_ids: selectedUsers,
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['branch-users', branchId] });
      queryClient.invalidateQueries({
        queryKey: ['eligible-branch-users', branchId],
      });
      setSelectedUsers([]);
      toast.success('Users assigned to branch');
    },
    onError: (error: ApiErrorLike) =>
      toast.error(error?.response?.data?.message ?? 'Unable to assign users'),
  });

  const removeMutation = useMutation({
    mutationFn: () =>
      branchesApi.removeBranchUsers(
        branchId,
        [removeTarget?.company_user_id ?? ''],
        replacementBranchId || undefined,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['branch-users', branchId] });
      setRemoveTarget(null);
      setReplacementBranchId('');
      toast.success('User removed from branch');
    },
    onError: (error: ApiErrorLike) =>
      toast.error(error?.response?.data?.message ?? 'Unable to remove user'),
  });

  const activeMutation = useMutation({
    mutationFn: (companyUserId: string) =>
      branchesApi.setUserActiveBranch(companyUserId, branchId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['branch-users', branchId] });
      toast.success('Active branch updated');
    },
    onError: (error: ApiErrorLike) =>
      toast.error(
        error?.response?.data?.message ?? 'Unable to set active branch',
      ),
  });

  return (
    <>
      <SectionCard title="Branch users" flush>
        {isLoading ? (
          <div className="p-5">
            <Skeleton className="h-40 w-full" />
          </div>
        ) : users.length === 0 ? (
          <EmptyState title="No users assigned to this branch" />
        ) : (
          <ul className="divide-y divide-slate-200">
            {users.map((assignment: BranchUserAssignment) => (
              <li
                key={assignment.id}
                className="flex flex-col gap-3 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-slate-900">
                      {assignment.user.first_name} {assignment.user.last_name}
                    </p>
                    <StatusBadge status={assignment.user.status} />
                    {assignment.is_active_branch && (
                      <Badge variant="primary">Active branch</Badge>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {assignment.user.email} · {assignment.user.phone}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      !canManage ||
                      assignment.is_active_branch ||
                      activeMutation.isPending
                    }
                    onClick={() =>
                      activeMutation.mutate(assignment.company_user_id)
                    }
                  >
                    {assignment.is_active_branch ? 'Active' : 'Set active'}
                  </Button>
                  <Button
                    variant="danger-outline"
                    size="sm"
                    onClick={() => setRemoveTarget(assignment)}
                    disabled={removeMutation.isPending}
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-3 border-t border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-900">Assign users</h3>
          <Input
            aria-label="Search company users"
            placeholder="Search company users"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-slate-200 p-2">
            {eligibleUsers.map((item) => (
              <label
                key={item.company_user_id}
                className="flex items-center gap-2 rounded-md px-2 py-2 hover:bg-slate-50"
              >
                <Checkbox
                  checked={selectedUsers.includes(item.company_user_id)}
                  onCheckedChange={(checked) =>
                    setSelectedUsers((current) =>
                      checked === true
                        ? [...current, item.company_user_id]
                        : current.filter((id) => id !== item.company_user_id),
                    )
                  }
                />
                <span className="text-sm text-slate-900">
                  {item.user.first_name} {item.user.last_name}
                </span>
                <span className="text-xs text-slate-500">
                  {item.user.officer_title ?? item.user.email}
                </span>
              </label>
            ))}
            {!eligibleUsers.length && (
              <p className="p-3 text-center text-xs text-slate-500">
                No eligible users
              </p>
            )}
          </div>
          <div className="flex justify-end">
            <Button
              onClick={() => assignMutation.mutate()}
              disabled={
                !selectedUsers.length || assignMutation.isPending || !canManage
              }
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Assign selected
              users
            </Button>
          </div>
        </div>
      </SectionCard>
      <Dialog
        open={!!removeTarget}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove user from branch</DialogTitle>
            <DialogDescription>
              This removes only the branch assignment. The user account, company
              membership, roles, permissions, and other branch assignments
              remain unchanged.
            </DialogDescription>
          </DialogHeader>
          {removeTarget?.is_active_branch && (
            <div className="space-y-2">
              <label
                htmlFor="replacement-active-branch"
                className="text-sm font-medium text-slate-900"
              >
                Replacement active branch
              </label>
              <NativeSelect
                id="replacement-active-branch"
                value={replacementBranchId}
                onChange={(event) => setReplacementBranchId(event.target.value)}
              >
                <option value="">Select an assigned branch</option>
                {removalBranches
                  .filter((item) => item.branch.id !== branchId)
                  .map((item) => (
                    <option key={item.branch.id} value={item.branch.id}>
                      {item.branch.name} ({item.branch.code})
                    </option>
                  ))}
              </NativeSelect>
              <p className="text-xs text-slate-500">
                The active assignment cannot be removed without selecting its
                replacement.
              </p>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={
                removeMutation.isPending ||
                (removeTarget?.is_active_branch === true &&
                  !replacementBranchId)
              }
              onClick={() => removeMutation.mutate()}
            >
              {removeMutation.isPending ? 'Removing…' : 'Remove assignment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function BranchSalesPointsTab({ branchId }: { branchId: string }) {
  const queryClient = useQueryClient();
  const canManage = useAuthStore((state) =>
    state.hasPermission('branches:manage-access'),
  );
  const [editing, setEditing] = useState<TiramisSalePointRecord | null>(null);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const { data: points = [], isLoading } = useQuery({
    queryKey: ['branch-sale-points', branchId],
    queryFn: () => salePointsApi.getForBranch(branchId),
  });
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['branch-sale-points', branchId],
    });
  const saveMutation = useMutation({
    mutationFn: () =>
      editing
        ? salePointsApi.update(branchId, editing.id, {
            sale_point_code: code,
            sale_point_name: name,
            is_default: isDefault,
          })
        : salePointsApi.create(branchId, {
            sale_point_code: code,
            sale_point_name: name,
            is_default: isDefault,
          }),
    onSuccess: () => {
      refresh();
      setOpen(false);
      toast.success(editing ? 'Sales point updated' : 'Sales point created');
    },
    onError: (error: ApiErrorLike) =>
      toast.error(
        error?.response?.data?.message ?? 'Unable to save sales point',
      ),
  });
  const openForm = (point?: TiramisSalePointRecord) => {
    setEditing(point ?? null);
    setCode(point?.salePointCode ?? '');
    setName(point?.salePointName ?? '');
    setIsDefault(point?.isDefault ?? false);
    setOpen(true);
  };
  const action = (fn: () => Promise<unknown>, message: string) => {
    void fn()
      .then(() => {
        refresh();
        toast.success(message);
      })
      .catch((error: ApiErrorLike) =>
        toast.error(error?.response?.data?.message ?? 'Operation failed'),
      );
  };
  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <div>
          <CardTitle className="text-base">Sales Points</CardTitle>
          <CardDescription>
            Sales points configured for this branch.
          </CardDescription>
        </div>
        {canManage && (
          <Button size="sm" onClick={() => openForm()}>
            <Plus className="mr-1.5 h-3.5 w-3.5" /> Add sales point
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {isLoading ? (
          <Skeleton className="h-32 w-full" />
        ) : points.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">
            No sales points configured
          </p>
        ) : (
          points.map((point) => (
            <div
              key={point.id}
              className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <p className="font-medium">
                  {point.salePointName ?? point.salePointCode}
                </p>
                <p className="text-xs text-slate-500">{point.salePointCode}</p>
                <div className="mt-2 flex gap-2">
                  <StatusBadge
                    status={point.isActive ? 'active' : 'inactive'}
                  />
                  {point.isDefault && (
                    <Badge variant="outline">
                      <Star className="mr-1 h-3 w-3" /> Default
                    </Badge>
                  )}
                </div>
              </div>
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => openForm(point)}
                  >
                    Edit
                  </Button>
                  {!point.isDefault && point.isActive && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        action(
                          () => salePointsApi.setDefault(branchId, point.id),
                          'Default sales point updated',
                        )
                      }
                    >
                      Set default
                    </Button>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      action(
                        () =>
                          salePointsApi.setStatus(
                            branchId,
                            point.id,
                            !point.isActive,
                          ),
                        point.isActive
                          ? 'Sales point deactivated'
                          : 'Sales point activated',
                      )
                    }
                  >
                    {point.isActive ? 'Deactivate' : 'Activate'}
                  </Button>
                  {!point.isDefault && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        action(
                          () => salePointsApi.remove(branchId, point.id),
                          'Sales point deleted',
                        )
                      }
                    >
                      Delete
                    </Button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing ? 'Edit sales point' : 'Add sales point'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              placeholder="Sales point code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Input
              placeholder="Sales point name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <label className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={isDefault}
                onCheckedChange={(checked) => setIsDefault(checked === true)}
              />{' '}
              Set as default
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => saveMutation.mutate()}
              disabled={!code.trim() || !name.trim() || saveMutation.isPending}
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

export function BranchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  const { data: branch, isLoading, isError, refetch } = useBranch(id);
  usePageTitle(branch?.name && `Branch ${branch.name}`);
  const updateMutation = useUpdateBranch(id!);
  const statusMutation = useUpdateBranchStatus();
  const deleteMutation = useDeleteBranch();

  if (isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Branch" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!branch) {
    return (
      <div className="space-y-5">
        <PageHeader title="Branch" />
        {isError ? (
          <ErrorState
            title="Unable to load branch"
            onRetry={() => void refetch()}
          />
        ) : (
          <EmptyState title="Branch not found" />
        )}
      </div>
    );
  }

  const address = branch.address;
  const addressLine = [
    address?.street,
    address?.city,
    address?.region,
    address?.country,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <div className="space-y-5">
      <PageHeader
        title={branch.name}
        meta={branch.code}
        status={
          <>
            <StatusBadge status={branch.status} />
            {branch.is_head_office && (
              <Badge variant="muted">Head office</Badge>
            )}
          </>
        }
        action={
          <>
            {branch.status === 'active' ? (
              <Button
                variant="outline"
                size="sm"
                className="text-amber-600 border-amber-200 hover:bg-amber-50"
                onClick={() =>
                  statusMutation.mutate({ id: branch.id, status: 'inactive' })
                }
                disabled={statusMutation.isPending}
              >
                <PowerOff className="mr-1.5 h-3.5 w-3.5" />
                Deactivate
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                className="text-green-600 border-green-200 hover:bg-green-50"
                onClick={() =>
                  statusMutation.mutate({ id: branch.id, status: 'active' })
                }
                disabled={statusMutation.isPending}
              >
                <Power className="mr-1.5 h-3.5 w-3.5" />
                Activate
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditOpen(true)}
            >
              <Pencil className="mr-1.5 h-3.5 w-3.5" />
              Edit
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => setDeleteOpen(true)}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Delete
            </Button>
          </>
        }
      />

      {/* Tabs */}
      <Tabs defaultValue="profile">
        <TabsList>
          <TabsTrigger value="profile">
            <GitBranch className="mr-1.5 h-3.5 w-3.5" />
            Profile
          </TabsTrigger>
          <TabsTrigger value="users">
            <Users className="mr-1.5 h-3.5 w-3.5" />
            Users
          </TabsTrigger>
          <TabsTrigger value="sales-points">
            <Tag className="mr-1.5 h-3.5 w-3.5" />
            Sales Points
          </TabsTrigger>
          <TabsTrigger value="location">
            <MapPin className="mr-1.5 h-3.5 w-3.5" />
            Location
          </TabsTrigger>
          <TabsTrigger value="features">
            <Zap className="mr-1.5 h-3.5 w-3.5" />
            Features
          </TabsTrigger>
        </TabsList>

        <TabsContent value="profile" className="space-y-4 mt-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Branch Information</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <DetailRow label="Name" value={branch.name} />
                <DetailRow
                  label="Code"
                  value={
                    <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded">
                      {branch.code}
                    </code>
                  }
                />
                <DetailRow
                  label="Status"
                  value={<StatusBadge status={branch.status} />}
                />
                <DetailRow
                  label="Head office"
                  value={
                    branch.is_head_office ? (
                      <Badge variant="outline">Yes</Badge>
                    ) : (
                      'No'
                    )
                  }
                />
                <DetailRow
                  label="Created"
                  value={format(new Date(branch.created_at), 'MMM d, yyyy')}
                />
                {branch.updated_at && (
                  <DetailRow
                    label="Last updated"
                    value={format(
                      new Date(branch.updated_at),
                      'MMM d, yyyy HH:mm',
                    )}
                  />
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-base">Contact Information</CardTitle>
              </CardHeader>
              <CardContent className="pt-0">
                <DetailRow
                  label={
                    <span className="flex items-center gap-1">
                      <Mail className="h-3.5 w-3.5" /> Email
                    </span>
                  }
                  value={
                    branch.email ? (
                      <a
                        href={`mailto:${branch.email}`}
                        className="text-blue-600 hover:underline"
                      >
                        {branch.email}
                      </a>
                    ) : undefined
                  }
                />
                <DetailRow
                  label={
                    <span className="flex items-center gap-1">
                      <Phone className="h-3.5 w-3.5" /> Phone
                    </span>
                  }
                  value={branch.phone}
                />
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="location" className="mt-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base flex items-center gap-2">
                <MapPin className="h-4 w-4 text-slate-500" />
                Address
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {addressLine ? (
                <>
                  <DetailRow label="Street" value={address?.street} />
                  <DetailRow label="City" value={address?.city} />
                  <DetailRow label="Region" value={address?.region} />
                  <DetailRow label="Country" value={address?.country} />
                  <DetailRow label="Postal Code" value={address?.postal_code} />
                </>
              ) : (
                <p className="text-sm text-slate-400 py-4 text-center">
                  No address on file.{' '}
                  <button
                    onClick={() => setEditOpen(true)}
                    className="text-blue-600 hover:underline"
                  >
                    Add address
                  </button>
                </p>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="features">
          <BranchFeaturesTab branchId={branch.id} />
        </TabsContent>

        <TabsContent value="users">
          <BranchUsersTab branchId={branch.id} />
        </TabsContent>
        <TabsContent value="sales-points">
          <BranchSalesPointsTab branchId={branch.id} />
        </TabsContent>
      </Tabs>

      {editOpen && (
        <EditBranchDialog
          open={editOpen}
          branch={branch}
          onClose={() => setEditOpen(false)}
          onSubmit={(data) =>
            updateMutation.mutate(data, { onSuccess: () => setEditOpen(false) })
          }
          isPending={updateMutation.isPending}
        />
      )}

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete Branch"
        description={`This will permanently delete "${branch.name}" and all associated user assignments. This action cannot be undone.`}
        confirmLabel="Delete Branch"
        onConfirm={() =>
          deleteMutation.mutate(branch.id, {
            onSuccess: () => navigate('/apps/branches'),
          })
        }
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
