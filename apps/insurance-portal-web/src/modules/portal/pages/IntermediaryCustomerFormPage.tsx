import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ErrorState } from '@/components/shared/ContentStates';
import { PageHeader } from '@/components/shared/PageHeader';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CustomerForm } from '@/modules/tenant/customers/components/CustomerForm';
import { buildCustomerPayload } from '@/modules/tenant/customers/schemas';
import type { CustomerFormValues } from '@/modules/tenant/customers/types';
import { getApiErrorMessage } from '@/lib/api-error';

import { portalApi } from '../api';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function IntermediaryCustomerFormPage() {
  const { id } = useParams<{ id?: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [archiveOpen, setArchiveOpen] = useState(false);

  const customerQuery = useQuery({
    queryKey: ['portal', 'intermediary', 'customers', id],
    enabled: isEdit,
    queryFn: () => portalApi.getIntermediaryCustomer(id!),
  });
  usePageTitle(
    isEdit &&
      customerQuery.data?.customer_no &&
      `Edit Customer ${customerQuery.data.customer_no}`,
  );

  const backPath = '/apps/intermediary/customers';

  const saveMutation = useMutation({
    mutationFn: (values: CustomerFormValues) => {
      const payload = buildCustomerPayload(values);

      return isEdit
        ? portalApi.updateIntermediaryCustomer(id!, payload)
        : portalApi.createIntermediaryCustomer(payload);
    },
    onSuccess: async (customer) => {
      toast.success(isEdit ? 'Customer updated' : 'Customer created');
      await queryClient.invalidateQueries({
        queryKey: ['portal', 'intermediary', 'customers'],
      });
      navigate(`/apps/intermediary/customers/${customer.id}`);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const archiveMutation = useMutation({
    mutationFn: () => portalApi.deleteIntermediaryCustomer(id!),
    onSuccess: async () => {
      toast.success('Customer archived');
      await queryClient.invalidateQueries({
        queryKey: ['portal', 'intermediary', 'customers'],
      });
      navigate(backPath);
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });

  const title = isEdit ? 'Edit customer' : 'New customer';

  if (isEdit && customerQuery.isError) {
    return (
      <div className="space-y-5">
        <PageHeader title={title} />
        <ErrorState
          title="Unable to load customer"
          description="This customer could not be loaded for editing."
          onRetry={() => {
            void customerQuery.refetch();
          }}
        />
      </div>
    );
  }

  if (isEdit && customerQuery.isLoading) {
    return (
      <div className="space-y-5">
        <PageHeader title={title} />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ConfirmDialog
        open={archiveOpen}
        onOpenChange={setArchiveOpen}
        title="Archive customer?"
        description="This removes the customer from active intermediary portfolio views. It will fail if the customer still has active insured assets."
        confirmLabel="Archive"
        loading={archiveMutation.isPending}
        onConfirm={() => archiveMutation.mutate()}
      />

      <PageHeader
        title={title}
        meta={isEdit ? customerQuery.data?.customer_no : undefined}
        action={
          isEdit ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => setArchiveOpen(true)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Archive
            </Button>
          ) : null
        }
      />

      <CustomerForm
        customer={customerQuery.data ?? null}
        isPending={saveMutation.isPending}
        submitLabel={isEdit ? 'Update customer' : 'Create customer'}
        onSubmit={(values) => saveMutation.mutate(values)}
      />
    </div>
  );
}
