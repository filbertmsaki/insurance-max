import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { sharedUnderwritePaths } from '@/modules/tenant/underwrite/paths';
import { customersKeys, useDeleteCustomer, useRestoreCustomer } from '../hooks';
import { customersApi } from '../api';
import { CustomersTable } from '../components/CustomersTable';
import type { CustomerRecord } from '../types';

export function CustomersPage() {
  const navigate = useNavigate();
  const { hasPermission } = useAuthStore();
  const canCreate = hasPermission('customers:create');
  const canUpdate = hasPermission('customers:update');
  const canDelete = hasPermission('customers:delete');

  const deleteMutation = useDeleteCustomer();
  const restoreMutation = useRestoreCustomer();

  const [deleteItem, setDeleteItem] = useState<CustomerRecord | null>(null);
  const [restoreItem, setRestoreItem] = useState<CustomerRecord | null>(null);

  return (
    <>
      <CustomersTable
        title="Customers"
        breadcrumb={[
          { label: 'Motor Insurance', href: '/apps/motor' },
          { label: 'Customers' },
        ]}
        stateKey="customers"
        primaryAction={
          canCreate
            ? {
                label: 'New customer',
                onClick: () => navigate(sharedUnderwritePaths.customerCreate),
              }
            : undefined
        }
        queryKey={customersKeys.lists()}
        fetcher={customersApi.getCustomers}
        canEdit={canUpdate}
        canDelete={canDelete}
        canRestore={canUpdate}
        onEdit={(customer) =>
          navigate(sharedUnderwritePaths.customerEdit(customer.id))
        }
        onDelete={(customer) => setDeleteItem(customer)}
        onRestore={(customer) => setRestoreItem(customer)}
      />

      <ConfirmDialog
        open={!!deleteItem}
        onOpenChange={(open) => !open && setDeleteItem(null)}
        title="Delete customer?"
        description="The customer record will be removed from the active list. It can be restored later."
        confirmLabel="Delete customer"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteItem) {
            deleteMutation.mutate(deleteItem.id, {
              onSuccess: () => setDeleteItem(null),
            });
          }
        }}
      />

      <ConfirmDialog
        open={!!restoreItem}
        onOpenChange={(open) => !open && setRestoreItem(null)}
        variant="default"
        title="Restore customer?"
        description="The customer will become active again."
        confirmLabel="Restore customer"
        loading={restoreMutation.isPending}
        onConfirm={() => {
          if (restoreItem) {
            restoreMutation.mutate(restoreItem.id, {
              onSuccess: () => setRestoreItem(null),
            });
          }
        }}
      />
    </>
  );
}
