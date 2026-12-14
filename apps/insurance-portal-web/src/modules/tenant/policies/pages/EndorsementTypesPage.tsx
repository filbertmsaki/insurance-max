import { useState } from 'react';
import { Pencil, Plus } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  type Column,
  type DataTableRowAction,
} from '@/components/data-table';
import { PageHeader } from '@/components/shared/PageHeader';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  useCreateEndorsementType,
  useEndorsementTypes,
  useUpdateEndorsementType,
} from '../hooks';
import type { EndorsementTypeRecord } from '../types';

const endorsementTypeSchema = z.object({
  code: z
    .string()
    .min(1, 'Code is required')
    .max(50)
    .regex(/^[A-Z0-9_]+$/, 'Uppercase letters, numbers, and underscores only'),
  name: z.string().min(1, 'Name is required').max(150),
  tira_endorsement_type: z
    .string()
    .optional()
    .or(z.literal(''))
    .refine(
      (value) => !value || /^\d+$/.test(value),
      'TIRA endorsement type must be a whole number',
    ),
  requires_new_cover_note: z.boolean(),
  is_active: z.boolean(),
});

type EndorsementTypeFormValues = z.infer<typeof endorsementTypeSchema>;

function EndorsementTypeStatusBadge({ active }: { active: boolean }) {
  return active ? (
    <Badge variant="success">Active</Badge>
  ) : (
    <Badge variant="muted">Inactive</Badge>
  );
}

interface UpsertEndorsementTypeDialogProps {
  open: boolean;
  editing: EndorsementTypeRecord | null;
  onClose: () => void;
  onSubmit: (values: EndorsementTypeFormValues) => void;
  isPending: boolean;
}

function UpsertEndorsementTypeDialog({
  open,
  editing,
  onClose,
  onSubmit,
  isPending,
}: UpsertEndorsementTypeDialogProps) {
  const form = useForm<EndorsementTypeFormValues>({
    resolver: zodResolver(endorsementTypeSchema),
    values: editing
      ? {
          code: editing.code,
          name: editing.name,
          tira_endorsement_type: editing.tira_endorsement_type
            ? String(editing.tira_endorsement_type)
            : '',
          requires_new_cover_note: editing.requires_new_cover_note,
          is_active: editing.is_active,
        }
      : undefined,
    defaultValues: {
      code: editing?.code ?? '',
      name: editing?.name ?? '',
      tira_endorsement_type: editing?.tira_endorsement_type
        ? String(editing.tira_endorsement_type)
        : '',
      requires_new_cover_note: editing?.requires_new_cover_note ?? true,
      is_active: editing?.is_active ?? true,
    },
  });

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
            {editing ? 'Edit endorsement type' : 'New endorsement type'}
          </DialogTitle>
          {editing ? null : (
            <DialogDescription>
              Map it to the TIRA endorsement-type code assigned by the
              regulator before using it in production.
            </DialogDescription>
          )}
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="code"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>Code</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="INCREASE_SUM_INSURED"
                        {...field}
                        disabled={!!editing}
                      />
                    </FormControl>
                    <FormDescription className="text-xs">
                      {editing
                        ? 'Cannot be changed after creation.'
                        : 'Unique per company. Uppercase letters, numbers and underscores only.'}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel required>Name</FormLabel>
                    <FormControl>
                      <Input placeholder="Increase Sum Insured" {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="tira_endorsement_type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>TIRA endorsement type code</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="e.g. 12"
                        inputMode="numeric"
                        {...field}
                      />
                    </FormControl>
                    <FormDescription className="text-xs">
                      Leave blank until confirmed. Endorsements can still be
                      created, but submission to TIRAMIS requires this code.
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

            <FormField
              control={form.control}
              name="requires_new_cover_note"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-4 py-3">
                  <div>
                    <FormLabel className="mb-0">
                      Requires replacement cover note
                    </FormLabel>
                    <FormDescription className="text-xs">
                      When enabled, issuing this endorsement replaces the
                      existing cover note reference.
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

            <FormField
              control={form.control}
              name="is_active"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between gap-2 rounded-md border border-slate-200 px-4 py-3">
                  <div>
                    <FormLabel className="mb-0">Active</FormLabel>
                    <FormDescription className="text-xs">
                      Inactive endorsement types can't be selected when starting
                      a new endorsement.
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
                    : 'Create endorsement type'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export function EndorsementTypesPage() {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('endorsements:create');

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<EndorsementTypeRecord | null>(null);

  const { data: endorsementTypes = [], isLoading } = useEndorsementTypes();
  const createMutation = useCreateEndorsementType();
  const updateMutation = useUpdateEndorsementType();

  function openCreate() {
    setEditing(null);
    setDialogOpen(true);
  }

  function openEdit(endorsementType: EndorsementTypeRecord) {
    setEditing(endorsementType);
    setDialogOpen(true);
  }

  function handleSubmit(values: EndorsementTypeFormValues) {
    const tiraCode = values.tira_endorsement_type
      ? Number(values.tira_endorsement_type)
      : undefined;

    if (editing) {
      updateMutation.mutate(
        {
          id: editing.id,
          payload: {
            name: values.name,
            tira_endorsement_type: tiraCode ?? null,
            requires_new_cover_note: values.requires_new_cover_note,
            is_active: values.is_active,
          },
        },
        {
          onSuccess: () => {
            setDialogOpen(false);
            setEditing(null);
          },
        },
      );
      return;
    }

    createMutation.mutate(
      {
        code: values.code,
        name: values.name,
        tira_endorsement_type: tiraCode,
        requires_new_cover_note: values.requires_new_cover_note,
        is_active: values.is_active,
      },
      {
        onSuccess: () => {
          setDialogOpen(false);
          setEditing(null);
        },
      },
    );
  }

  const columns: Column<EndorsementTypeRecord>[] = [
    {
      key: 'name',
      header: 'Endorsement type',
      cell: (r) => (
        <div className="min-w-0">
          <p className="font-medium text-slate-900">{r.name}</p>
          <p className="text-xs text-slate-500">{r.code}</p>
        </div>
      ),
    },
    {
      key: 'tira_endorsement_type',
      header: 'TIRA code',
      cell: (r) =>
        r.tira_endorsement_type ? (
          <span className="tabular-nums text-slate-900">
            {r.tira_endorsement_type}
          </span>
        ) : (
          <Badge variant="warning">Not configured</Badge>
        ),
    },
    {
      key: 'requires_new_cover_note',
      header: 'Replacement cover note',
      cell: (r) => (
        <span className="text-slate-600">
          {r.requires_new_cover_note ? 'Required' : 'Not required'}
        </span>
      ),
    },
    {
      key: 'is_active',
      header: 'Status',
      cell: (r) => <EndorsementTypeStatusBadge active={r.is_active} />,
    },
  ];

  const rowActions: DataTableRowAction<EndorsementTypeRecord>[] = canManage
    ? [{ label: 'Edit', icon: Pencil, onClick: openEdit }]
    : [];

  return (
    <>
      <PageHeader
        title="Endorsement types"
        description="Types underwriters can select when starting a policy endorsement."
        action={
          canManage ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              New endorsement type
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={endorsementTypes}
        loading={isLoading}
        page={1}
        limit={Math.max(endorsementTypes.length, 10)}
        total={endorsementTypes.length}
        totalPages={1}
        onPageChange={() => undefined}
        onLimitChange={() => undefined}
        showColumnVisibility={false}
        rowActions={rowActions}
        emptyMessage="No endorsement types configured yet"
      />

      <UpsertEndorsementTypeDialog
        open={dialogOpen}
        editing={editing}
        onClose={() => {
          setDialogOpen(false);
          setEditing(null);
        }}
        onSubmit={handleSubmit}
        isPending={createMutation.isPending || updateMutation.isPending}
      />
    </>
  );
}
