import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { engagementApi } from './api';

export function useNotificationSummary() {
  const canRead = useAuthStore(
    (state) =>
      state.user?.scope === 'company' &&
      state.hasPermission('notifications:read'),
  );
  const userId = useAuthStore((state) => state.user?.id);
  const companyId = useAuthStore((state) => state.user?.companyId);
  const membershipId = useAuthStore((state) => state.user?.companyMembershipId);
  const sessionId = useAuthStore(
    (state) => state.authorizationContext?.sessionId,
  );
  const authorizationVersion = useAuthStore(
    (state) => state.authorizationContext?.authorizationVersion,
  );
  const query = useQuery({
    queryKey: [
      'engagement',
      'notifications',
      'summary',
      userId,
      companyId,
      membershipId,
      sessionId,
      authorizationVersion,
    ],
    queryFn: engagementApi.getNotificationUnreadSummary,
    staleTime: 30_000,
    enabled: canRead,
  });
  return { query, canRead };
}
