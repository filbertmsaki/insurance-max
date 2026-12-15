import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Plus, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { PageHeader } from '@/components/shared/PageHeader';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { productAccessApi } from '@/modules/tenant/product-engine/api/product-access';
import {
  useAllActiveCategories,
  useProductAccessByBranch,
  useProductAccessByDepartment,
  useProductAccessByUser,
  useGrantProductAccessBranch,
  useGrantProductAccessDepartment,
  useGrantProductAccessUser,
  useRevokeProductAccessBranch,
  useRevokeProductAccessDepartment,
  useRevokeProductAccessUser,
  useDepartments,
} from '@/modules/tenant/product-engine/hooks';
import { branchesApi } from '@/modules/tenant/branches/api/branches';
import { useQuery } from '@tanstack/react-query';
import { productsApi } from '@/modules/tenant/product-engine/api/products';
import { peKeys } from '@/modules/tenant/product-engine/hooks/query-keys';
import type { AccessRecord, AccessStatus } from '@/types/product-engine';

// ─── Schema ──────────────────────────────────────────────────────────────────

const grantSchema = z.object({
  product_id: z.string().min(1, 'Product is required'),
  can_view: z.boolean(),
  can_create_policy: z.boolean(),
  access_status: z.enum(['ALLOW', 'DENY']),
});
type GrantFormValues = z.infer<typeof grantSchema>;

function AccessStatusBadge({ status }: { status: AccessStatus }) {
  return status === 'ALLOW' ? (
    <StatusBadge status={status} tone="success" label="Allow" />
  ) : (
    <StatusBadge status={status} tone="danger" label="Deny" />
  );
}

function AccessTable({
  records,
  isLoading,
  onRevoke,
  canManage,
  entityName,
}: {
  records: AccessRecord[];
  isLoading: boolean;
  onRevoke: (record: AccessRecord) => void;
  canManage: boolean;
  entityName: string;
}) {
  if (isLoading)
    return (
      <div className="space-y-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    );

  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Product</TableHead>
            <TableHead>Can view</TableHead>
            <TableHead>Can create policy</TableHead>
            <TableHead>Access</TableHead>
            {canManage && <TableHead className="w-12" />}
          </TableRow>
        </TableHeader>
        <TableBody>
          {records.length === 0 ? (
            <TableRow>
              <TableCell
                colSpan={canManage ? 5 : 4}
                className="py-8 text-center text-sm text-slate-500"
              >
                No access rules configured for this {entityName}.
              </TableCell>
            </TableRow>
          ) : (
            records.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="font-medium text-sm">
                  {r.product?.product_name ?? r.product_id}
                </TableCell>
                <TableCell>
                  {r.can_view ? (
                    <Badge variant="success">Yes</Badge>
                  ) : (
                    <span className="text-sm text-slate-500">No</span>
                  )}
                </TableCell>
                <TableCell>
                  {r.can_create_policy ? (
                    <Badge variant="success">Yes</Badge>
                  ) : (
                    <span className="text-sm text-slate-500">No</span>
                  )}
                </TableCell>
                <TableCell>
                  <AccessStatusBadge status={r.access_status} />
                </TableCell>
                {canManage && (
                  <TableCell>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                      onClick={() => onRevoke(r)}
                      aria-label="Revoke access"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </TableCell>
                )}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </Card>
  );
}

function useProductPicker(enabled: boolean) {
  const user = useAuthStore((state) => state.user);
  const version = useAuthStore(
    (state) => state.authorizationContext?.authorizationVersion,
  );
  return useQuery({
    queryKey: [
      ...peKeys.products.all(),
      'access-picker',
      user?.id,
      user?.companyId,
      user?.companyMembershipId,
      user?.activeBranchId,
      user?.activeDepartmentId,
      version,
    ],
    queryFn: productsApi.getPicker,
    staleTime: 60_000,
    enabled,
  });
}

function GrantDialog({
  open,
  onOpenChange,
  onGrant,
  loading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onGrant: (values: GrantFormValues) => void;
  loading: boolean;
}) {
  const { data: categories = [] } = useAllActiveCategories(undefined, open);
  const { data: products = [], isLoading: lookupLoading } =
    useProductPicker(open);
  const [catFilter, setCatFilter] = useState('');

  const form = useForm<GrantFormValues>({
    resolver: zodResolver(grantSchema),
    defaultValues: {
      product_id: '',
      can_view: true,
      can_create_policy: false,
      access_status: 'ALLOW',
    },
  });

  const filteredProducts = catFilter
    ? products.filter((p) => p.category_id === catFilter)
    : products;

  function onSubmit(values: GrantFormValues) {
    onGrant(values);
    form.reset();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent side="right" size="md">
        <DialogHeader>
          <DialogTitle>Grant product access</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="grant-category-filter">Filter by category</Label>
              <Select
                value={catFilter || 'all'}
                onValueChange={(v) => setCatFilter(v === 'all' ? '' : v)}
              >
                <SelectTrigger id="grant-category-filter">
                  <SelectValue placeholder="All categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All categories</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <FormField
              control={form.control}
              name="product_id"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    Product <span className="text-red-500">*</span>
                  </FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue
                          placeholder={
                            lookupLoading
                              ? 'Loading products…'
                              : 'Select product'
                          }
                        />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {filteredProducts.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.product_name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="access_status"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>Access</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="ALLOW">Allow</SelectItem>
                      <SelectItem value="DENY">Deny</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="can_view"
              render={({ field }) => (
                <FormItem className="flex items-center gap-3">
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormLabel className="!mt-0">Can view</FormLabel>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="can_create_policy"
              render={({ field }) => (
                <FormItem className="flex items-center gap-3">
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                  <FormLabel className="!mt-0">Can create policy</FormLabel>
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={loading}>
                Grant access
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function BranchTab({ canManage }: { canManage: boolean }) {
  const { data: branches = [] } = useQuery({
    queryKey: ['branches-list'],
    queryFn: branchesApi.getAllBranches,
    staleTime: 60_000,
  });
  const [selectedId, setSelectedId] = useState('');
  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeItem, setRevokeItem] = useState<AccessRecord | null>(null);
  const { data: records = [], isLoading } =
    useProductAccessByBranch(selectedId);
  const grantMutation = useGrantProductAccessBranch();
  const revokeMutation = useRevokeProductAccessBranch();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1.5 sm:w-72">
          <Label htmlFor="product-access-branch">Branch</Label>
          <Select
            value={selectedId || 'none'}
            onValueChange={(v) => setSelectedId(v === 'none' ? '' : v)}
          >
            <SelectTrigger id="product-access-branch">
              <SelectValue placeholder="Choose a branch…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— Choose branch —</SelectItem>
              {branches.map((b) => (
                <SelectItem key={b.id} value={b.id}>
                  {b.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {canManage && selectedId && (
          <Button onClick={() => setGrantOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Grant access
          </Button>
        )}
      </div>
      {selectedId && (
        <AccessTable
          records={records}
          isLoading={isLoading}
          onRevoke={setRevokeItem}
          canManage={canManage}
          entityName="branch"
        />
      )}
      <GrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        loading={grantMutation.isPending}
        onGrant={(v) =>
          grantMutation.mutate(
            { ...v, branch_id: selectedId },
            { onSuccess: () => setGrantOpen(false) },
          )
        }
      />
      <ConfirmDialog
        open={!!revokeItem}
        onOpenChange={(o) => {
          if (!o) setRevokeItem(null);
        }}
        title="Revoke access?"
        description="Revoke this product access for the branch?"
        confirmLabel="Revoke"
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeItem)
            revokeMutation.mutate(
              { id: revokeItem.id, branchId: selectedId },
              { onSuccess: () => setRevokeItem(null) },
            );
        }}
      />
    </div>
  );
}

function DepartmentTab({ canManage }: { canManage: boolean }) {
  const { data: departments = [] } = useDepartments();
  const [selectedId, setSelectedId] = useState('');
  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeItem, setRevokeItem] = useState<AccessRecord | null>(null);
  const { data: records = [], isLoading } =
    useProductAccessByDepartment(selectedId);
  const grantMutation = useGrantProductAccessDepartment();
  const revokeMutation = useRevokeProductAccessDepartment();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1.5 sm:w-72">
          <Label htmlFor="product-access-department">Department</Label>
          <Select
            value={selectedId || 'none'}
            onValueChange={(v) => setSelectedId(v === 'none' ? '' : v)}
          >
            <SelectTrigger id="product-access-department">
              <SelectValue placeholder="Choose a department…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— Choose department —</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {canManage && selectedId && (
          <Button onClick={() => setGrantOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Grant access
          </Button>
        )}
      </div>
      {selectedId && (
        <AccessTable
          records={records}
          isLoading={isLoading}
          onRevoke={setRevokeItem}
          canManage={canManage}
          entityName="department"
        />
      )}
      <GrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        loading={grantMutation.isPending}
        onGrant={(v) =>
          grantMutation.mutate(
            { ...v, department_id: selectedId },
            { onSuccess: () => setGrantOpen(false) },
          )
        }
      />
      <ConfirmDialog
        open={!!revokeItem}
        onOpenChange={(o) => {
          if (!o) setRevokeItem(null);
        }}
        title="Revoke access?"
        description="Revoke this product access for the department?"
        confirmLabel="Revoke"
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeItem)
            revokeMutation.mutate(
              { id: revokeItem.id, deptId: selectedId },
              { onSuccess: () => setRevokeItem(null) },
            );
        }}
      />
    </div>
  );
}

function UserTab({ canManage }: { canManage: boolean }) {
  const [companyUserId, setCompanyUserId] = useState('');
  const [inputValue, setInputValue] = useState('');
  const [grantOpen, setGrantOpen] = useState(false);
  const [revokeItem, setRevokeItem] = useState<AccessRecord | null>(null);
  const { data: records = [], isLoading } =
    useProductAccessByUser(companyUserId);
  const grantMutation = useGrantProductAccessUser();
  const revokeMutation = useRevokeProductAccessUser();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1.5 sm:w-auto">
          <Label htmlFor="product-lookup-user">Company user ID</Label>
          <div className="flex gap-2">
            <Input
              id="product-lookup-user"
              className="sm:w-72"
              placeholder="Enter company user ID…"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') setCompanyUserId(inputValue.trim());
              }}
            />
            <Button
              variant="outline"
              onClick={() => setCompanyUserId(inputValue.trim())}
            >
              Load
            </Button>
          </div>
        </div>
        {canManage && companyUserId && (
          <Button onClick={() => setGrantOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> Grant access
          </Button>
        )}
      </div>
      {companyUserId && (
        <AccessTable
          records={records}
          isLoading={isLoading}
          onRevoke={setRevokeItem}
          canManage={canManage}
          entityName="user"
        />
      )}
      <GrantDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        loading={grantMutation.isPending}
        onGrant={(v) =>
          grantMutation.mutate(
            { ...v, company_user_id: companyUserId },
            { onSuccess: () => setGrantOpen(false) },
          )
        }
      />
      <ConfirmDialog
        open={!!revokeItem}
        onOpenChange={(o) => {
          if (!o) setRevokeItem(null);
        }}
        title="Revoke access?"
        description="Revoke this product access for the user?"
        confirmLabel="Revoke"
        loading={revokeMutation.isPending}
        onConfirm={() => {
          if (revokeItem)
            revokeMutation.mutate(
              { id: revokeItem.id, userId: companyUserId },
              { onSuccess: () => setRevokeItem(null) },
            );
        }}
      />
    </div>
  );
}

function ResolvePanel() {
  const [open, setOpen] = useState(false);
  const { data: products = [] } = useProductPicker(open);
  const [result, setResult] = useState<unknown>(null);
  const [form, setForm] = useState({
    company_user_id: '',
    branch_id: '',
    department_id: '',
    product_id: '',
  });
  const [loading, setLoading] = useState(false);

  async function resolve() {
    setLoading(true);
    try {
      const res = await productAccessApi.resolve({
        company_user_id: form.company_user_id,
        branch_id: form.branch_id || undefined,
        department_id: form.department_id || undefined,
        product_id: form.product_id || undefined,
      });
      setResult(res);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card>
      <button
        type="button"
        className="flex w-full items-center justify-between rounded-lg px-5 py-3.5 text-left text-[15px] font-semibold text-slate-900 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        Resolve access
        {open ? (
          <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
        )}
      </button>
      {open && (
        <CardContent className="space-y-4 border-t border-slate-200 p-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="product-resolve-user" required>
                Company user ID
              </Label>
              <Input
                id="product-resolve-user"
                required
                value={form.company_user_id}
                onChange={(e) =>
                  setForm((f) => ({ ...f, company_user_id: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="product-resolve-product">Product</Label>
              <NativeSelect
                id="product-resolve-product"
                value={form.product_id}
                onChange={(e) =>
                  setForm((f) => ({ ...f, product_id: e.target.value }))
                }
              >
                <option value="">Any</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.product_name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="product-resolve-branch">
                Branch ID (optional)
              </Label>
              <Input
                id="product-resolve-branch"
                value={form.branch_id}
                onChange={(e) =>
                  setForm((f) => ({ ...f, branch_id: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="product-resolve-department">
                Department ID (optional)
              </Label>
              <Input
                id="product-resolve-department"
                value={form.department_id}
                onChange={(e) =>
                  setForm((f) => ({ ...f, department_id: e.target.value }))
                }
              />
            </div>
          </div>
          <Button onClick={resolve} disabled={loading || !form.company_user_id}>
            {loading ? 'Resolving…' : 'Resolve'}
          </Button>
          {result ? (
            <pre className="overflow-x-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-800">
              {JSON.stringify(result, null, 2)}
            </pre>
          ) : null}
        </CardContent>
      )}
    </Card>
  );
}

export function ProductAccessPage() {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('product-access:manage');

  return (
    <div className="space-y-5">
      <PageHeader title="Product access" />

      <Tabs defaultValue="branch">
        <TabsList>
          <TabsTrigger value="branch">Branches</TabsTrigger>
          <TabsTrigger value="department">Departments</TabsTrigger>
          <TabsTrigger value="user">Users</TabsTrigger>
        </TabsList>
        <TabsContent value="branch" className="mt-4">
          <BranchTab canManage={canManage} />
        </TabsContent>
        <TabsContent value="department" className="mt-4">
          <DepartmentTab canManage={canManage} />
        </TabsContent>
        <TabsContent value="user" className="mt-4">
          <UserTab canManage={canManage} />
        </TabsContent>
      </Tabs>

      <ResolvePanel />
    </div>
  );
}
