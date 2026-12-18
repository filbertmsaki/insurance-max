import { useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import { useCreateSubjectMatter, useNonMotorCustomers } from '../hooks';
import { SubjectMatterForm } from '../components/SubjectMatterForm';

export function SubjectMatterCreatePage() {
  const navigate = useNavigate();
  const { data: customerOptions = [] } = useNonMotorCustomers();
  const createMutation = useCreateSubjectMatter();

  return (
    <div className="space-y-6">
      <PageHeader
        back={'/apps/underwrite/non-motor/risks'}
        title="Create Subject Matter"
        description="Register a non-motor risk's subject matter"
      />

      <SubjectMatterForm
        customers={customerOptions}
        isPending={createMutation.isPending}
        submitLabel="Create Subject Matter"
        onSubmit={(values) =>
          createMutation.mutate(values, {
            onSuccess: () => navigate('/apps/underwrite/non-motor/risks'),
          })
        }
      />
    </div>
  );
}
