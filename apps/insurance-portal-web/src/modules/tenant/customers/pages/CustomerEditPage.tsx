import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import { EmptyState } from '@/components/shared/ContentStates';
import { sharedUnderwritePaths } from '@/modules/tenant/underwrite/paths';
import { CustomerForm } from '../components/CustomerForm';
import { useCustomer, useUpdateCustomer } from '../hooks';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function CustomerEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: customer, isLoading } = useCustomer(id);
  usePageTitle(
    customer?.customer_no && `Edit Customer ${customer.customer_no}`,
  );
  const updateMutation = useUpdateCustomer(id);

  if (isLoading) {
    return (
      <div className="max-w-4xl space-y-5">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[700px] w-full" />
      </div>
    );
  }

  if (!customer) {
    return (
      <>
        <PageHeader title="Edit customer" />
        <EmptyState
          title="Customer not found"
          action={
            <Button
              variant="outline"
              onClick={() => navigate(sharedUnderwritePaths.customers)}
            >
              Back to customers
            </Button>
          }
        />
      </>
    );
  }

  return (
    <div className="max-w-4xl">
      <PageHeader title="Edit customer" meta={customer.customer_no} />

      <CustomerForm
        customer={customer}
        isPending={updateMutation.isPending}
        submitLabel="Save changes"
        onSubmit={(values) =>
          updateMutation.mutate(values, {
            onSuccess: () =>
              navigate(sharedUnderwritePaths.customerDetail(customer.id)),
          })
        }
      />
    </div>
  );
}
