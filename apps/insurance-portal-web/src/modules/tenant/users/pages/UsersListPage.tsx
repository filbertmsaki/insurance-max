import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Plus,
  Eye,
  Pencil,
  Trash2,
  UserCheck,
  UserX,
  ShieldCheck,
} from 'lucide-react';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  DataTable,
  tableFilters,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { usersApi, type UserListRow } from '@/modules/tenant/users/api/users';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  usersKeys,
  useUpdateUser,
  useDeleteUser,
} from '@/modules/tenant/users/hooks';
import type { UserStatus, UserType } from '@/types';

// ─── Constants ────────────────────────────────────────────────────────────────

const USER_STATUSES: UserStatus[] = [
  'active',
  'inactive',
  'suspended',
  'locked',
];

const USER_FILTER_KEYS = ['status', 'user_type'] as const;
type UserFilterKey = (typeof USER_FILTER_KEYS)[number];

const STATUS_OPTIONS = USER_STATUSES.map((s) => ({
  value: s,
  label: s.charAt(0).toUpperCase() + s.slice(1),
}));

const STATUS_NEXT: Record<
  UserStatus,
  { label: string; next: UserStatus; icon: typeof UserCheck }
> = {
  active: { label: 'Deactivate', next: 'inactive', icon: UserX },
  inactive: { label: 'Activate', next: 'active', icon: UserCheck },
  suspended: { label: 'Activate', next: 'active', icon: UserCheck },
  locked: { label: 'Unlock', next: 'active', icon: UserCheck },
};

const ALL_USER_TYPES: { value: UserType; label: string }[] = [
  { value: 'SUPER_ADMIN', label: 'Super Admin' },
  { value: 'COMPANY_ADMIN', label: 'Company Admin' },
  { value: 'OWNER', label: 'Owner' },
  { value: 'AGENT', label: 'Agent' },
  { value: 'BROKER', label: 'Broker' },
  { value: 'CUSTOMER', label: 'Customer' },
  { value: 'COMPANY_USER', label: 'Company User' },
];

// ─── Component ───────────────────────────────────────────────────────────────

export function UsersListPage() {
  const navigate = useNavigate();
  // ── Permissions ───────────────────────────────────────────────────────────
  const canCreate = useAuthStore((state) =>
    state.hasPermission('users:create'),
  );
  const canUpdate = useAuthStore((state) =>
    state.hasPermission('users:update'),
  );
  const canDelete = useAuthStore((state) =>
    state.hasPermission('users:delete'),
  );
  const canAssignRole = useAuthStore((state) =>
    state.hasPermission('users:assign-role'),
  );

  // ── Server-side table (search / filters / sort / paging in the DB) ──────
  const { tableProps, state } = useServerTable<UserListRow, UserFilterKey>({
    queryKey: usersKeys.lists(),
    fetcher: (params, signal) => usersApi.listUserRows(params, signal),
    filterKeys: USER_FILTER_KEYS,
    defaultSortBy: 'created_at',
  });

  // ── Dialog state ─────────────────────────────────────────────────────────
  const [deleteId, setDeleteId] = useState<string | null>(null);

  // ── Mutations ────────────────────────────────────────────────────────────
  const updateMutation = useUpdateUser();
  const deleteMutation = useDeleteUser();

  const handleToggleStatus = (user: UserListRow) => {
    const next = STATUS_NEXT[user.status].next;
    updateMutation.mutate({ id: user.id, data: { status: next } });
  };

  // ── Columns ──────────────────────────────────────────────────────────────
  const columns: Column<UserListRow>[] = [
    {
      key: 'user_no',
      header: 'User No.',
      cell: (row) => (
        <code className="text-xs bg-slate-100 px-1.5 py-0.5 rounded font-mono">
          {row.user_no}
        </code>
      ),
    },
    {
      key: 'user',
      header: 'User',
      sortable: true,
      cell: (row) => (
        <div className="flex items-center gap-3 min-w-0">
          <Avatar className="h-8 w-8 shrink-0">
            <AvatarFallback className="text-xs bg-blue-100 text-blue-700 font-semibold">
              {row.first_name?.[0]}
              {row.last_name?.[0]}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">
              {row.first_name} {row.last_name}
            </p>
            <p className="text-xs text-slate-500 truncate">{row.email}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'phone',
      header: 'Phone',
      cell: (row) => (
        <span className="text-sm text-slate-600">{row.phone}</span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'created_at',
      header: 'Joined',
      sortable: true,
      cell: (row) => (
        <span className="text-sm text-slate-500">
          {format(new Date(row.created_at), 'MMM d, yyyy')}
        </span>
      ),
    },
  ];

  const rowActions = [
    {
      label: 'View profile',
      icon: Eye,
      onClick: (row: UserListRow) => navigate(`/apps/users/${row.id}`),
    },
    {
      label: 'Edit',
      icon: Pencil,
      hidden: !canUpdate,
      onClick: (row: UserListRow) => navigate(`/apps/users/${row.id}/edit`),
    },
    {
      label: 'Deactivate',
      icon: UserX,
      hidden: (row: UserListRow) => !canUpdate || row.status !== 'active',
      onClick: handleToggleStatus,
    },
    {
      label: 'Activate',
      icon: UserCheck,
      hidden: (row: UserListRow) =>
        !canUpdate || (row.status !== 'inactive' && row.status !== 'suspended'),
      onClick: handleToggleStatus,
    },
    {
      label: 'Unlock',
      icon: UserCheck,
      hidden: (row: UserListRow) => !canUpdate || row.status !== 'locked',
      onClick: handleToggleStatus,
    },
    {
      label: 'Roles & permissions',
      icon: ShieldCheck,
      hidden: !canAssignRole,
      onClick: (row: UserListRow) =>
        navigate(`/apps/users/${row.id}/edit?tab=roles`),
    },
    {
      label: 'Delete',
      icon: Trash2,
      destructive: true,
      separator: true,
      hidden: !canDelete,
      onClick: (row: UserListRow) => setDeleteId(row.id),
    },
  ];

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div>
      <PageHeader
        title="Users"
        action={
          canCreate ? (
            <Button onClick={() => navigate('/apps/users/new')}>
              <Plus className="mr-2 h-4 w-4" /> Add User
            </Button>
          ) : undefined
        }
      />

      <DataTable
        {...tableProps}
        columns={columns}
        searchPlaceholder="Search name, email, phone…"
        filters={tableFilters(state.filters, [
          { key: 'status', label: 'Status', options: STATUS_OPTIONS },
          {
            key: 'user_type',
            label: 'Type',
            options: ALL_USER_TYPES.map((t) => ({
              value: t.value,
              label: t.label,
            })),
          },
        ])}
        rowActions={rowActions}
        emptyMessage="No users yet"
      />

      {/* ── Delete Confirm ── */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(o) => {
          if (!o) setDeleteId(null);
        }}
        title="Remove User"
        description="This will remove the user from the active company. The action cannot be undone."
        confirmLabel="Remove user"
        onConfirm={() => {
          if (!deleteId) return;
          deleteMutation.mutate(deleteId, {
            onSuccess: () => setDeleteId(null),
          });
        }}
        loading={deleteMutation.isPending}
      />
    </div>
  );
}
