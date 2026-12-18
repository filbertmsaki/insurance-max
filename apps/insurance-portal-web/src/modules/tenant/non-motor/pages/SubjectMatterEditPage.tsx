import { useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  useNonMotorCustomers,
  useSubjectMatter,
  useUpdateSubjectMatter,
} from '../hooks';
import { SubjectMatterForm } from '../components/SubjectMatterForm';
import { subjectMatterRecordToFormValues } from '../schemas';
import { usePageTitle } from '@/modules/shared/meta/page-title';

export function SubjectMatterEditPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { data: customerOptions = [] } = useNonMotorCustomers();
  const { data: subjectMatter, isLoading } = useSubjectMatter(id);
  usePageTitle(
    subjectMatter &&
      `Edit Subject Matter ${subjectMatter.subject_code ?? subjectMatter.id}`,
  );
  const updateMutation = useUpdateSubjectMatter(id);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-[700px] w-full" />
      </div>
    );
  }

  if (!subjectMatter) {
    return (
      <div className="text-center py-24 text-slate-500">
        <p className="font-medium">Subject matter not found</p>
        <Button
          variant="link"
          onClick={() => navigate('/apps/underwrite/non-motor/risks')}
        >
          Back to Subject Matters
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        back={`/apps/underwrite/non-motor/risks/${subjectMatter.id}`}
        title="Edit Subject Matter"
        meta={subjectMatter.subject_code ?? subjectMatter.id}
      />

      <SubjectMatterForm
        customers={customerOptions}
        isPending={updateMutation.isPending}
        submitLabel="Save Changes"
        defaultValues={subjectMatterRecordToFormValues(subjectMatter)}
        onSubmit={(values) =>
          updateMutation.mutate(values, {
            onSuccess: () =>
              navigate(`/apps/underwrite/non-motor/risks/${subjectMatter.id}`),
          })
        }
      />
    </div>
  );
}
