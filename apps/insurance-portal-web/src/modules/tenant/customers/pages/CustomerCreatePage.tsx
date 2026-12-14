import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import { sharedUnderwritePaths } from '@/modules/tenant/underwrite/paths';
import { CustomerForm } from '../components/CustomerForm';
import { useCreateCustomer } from '../hooks';

export function CustomerCreatePage() {
  const navigate = useNavigate();
  const createMutation = useCreateCustomer();

  return (
    <div className="max-w-4xl">
      <PageHeader title="New customer" />

      <CustomerForm
        isPending={createMutation.isPending}
        submitLabel="Create customer"
        onSubmit={(values) =>
          createMutation.mutate(values, {
            onSuccess: () => navigate(sharedUnderwritePaths.customers),
          })
        }
      />
    </div>
  );
}
