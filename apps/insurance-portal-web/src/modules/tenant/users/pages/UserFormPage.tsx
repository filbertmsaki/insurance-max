import { useParams } from 'react-router-dom';
import { ErrorState } from '@/components/shared/ContentStates';
import { PageHeader } from '@/components/shared/PageHeader';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useUser,
  useUserAccess,
  useUserAccessOptions,
} from '@/modules/tenant/users/hooks';
import { usePageTitle } from '@/modules/shared/meta/page-title';
import { UserCreateWizard } from './UserCreateWizard';
import { UserEditTabs } from './UserEditTabs';

/** /apps/users/new opens the create wizard; /apps/users/:id/edit the edit tabs. */
export function UserFormPage() {
  const { id } = useParams<{ id?: string }>();
  const isEdit = Boolean(id);

  const optionsQuery = useUserAccessOptions();
  const userQuery = useUser(id);
  const accessQuery = useUserAccess(id);
  const user = userQuery.data;

  const title = isEdit
    ? user
      ? `Edit ${user.first_name} ${user.last_name}`
      : 'Edit user'
    : 'New user';
  usePageTitle(title);

  const queries = isEdit
    ? [optionsQuery, userQuery, accessQuery]
    : [optionsQuery];
  const failed = queries.find((query) => query.isError);

  return (
    <div className="space-y-5">
      <PageHeader title={title} />
      {failed ? (
        <ErrorState
          title={isEdit ? 'Unable to load user' : 'Unable to load user form'}
          onRetry={() => void failed.refetch()}
        />
      ) : queries.some((query) => !query.data) ? (
        <Skeleton
          className="h-64 w-full"
          role="status"
          aria-label="Loading user form"
        />
      ) : isEdit ? (
        <UserEditTabs
          user={user!}
          access={accessQuery.data!}
          options={optionsQuery.data!}
        />
      ) : (
        <UserCreateWizard options={optionsQuery.data!} />
      )}
    </div>
  );
}
