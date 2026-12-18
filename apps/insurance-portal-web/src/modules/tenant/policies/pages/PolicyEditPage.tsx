import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  usePolicyCategories,
  usePolicyCustomers,
  usePolicyDetail,
  usePolicyProducts,
  useUpdatePolicy,
} from '../hooks';
import { PolicyForm } from '../components/PolicyForm';
import { policyRecordToFormValues } from '../schemas';
import { sharedUnderwritePaths } from '@/modules/tenant/underwrite/paths';

export function PolicyEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: customerOptions = [] } = usePolicyCustomers();
  const { data: categoryOptions = [] } = usePolicyCategories();
  const { data: productOptions = [] } = usePolicyProducts();
  const { data: policy, isLoading } = usePolicyDetail(id);
  const updateMutation = useUpdatePolicy(id);

  if (isLoading) {
    return <Skeleton className="h-[700px] w-full" />;
  }

  if (!policy) {
    return (
      <div className="text-center py-24 text-slate-500">
        <p className="font-medium">Policy not found</p>
        <Button
          variant="link"
          onClick={() => navigate(sharedUnderwritePaths.policies)}
        >
          Back to Policies
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={sharedUnderwritePaths.policyDetail(policy.id)}
        title="Edit Policy"
        meta={policy.policy_no}
      />

      <PolicyForm
        customerOptions={customerOptions}
        categoryOptions={categoryOptions}
        productOptions={productOptions}
        subClassOptions={[]}
        isPending={updateMutation.isPending}
        submitLabel="Save Changes"
        defaultValues={policyRecordToFormValues(policy)}
        onSubmit={(values) =>
          updateMutation.mutate(values, {
            onSuccess: () =>
              navigate(sharedUnderwritePaths.policyDetail(policy.id)),
          })
        }
      />
    </div>
  );
}
