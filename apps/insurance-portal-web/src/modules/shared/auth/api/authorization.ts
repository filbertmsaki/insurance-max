import type { AuthorizationContext } from '@insurance-max/contracts';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';

let inFlight:
  | { token: string | null; request: Promise<AuthorizationContext> }
  | undefined;

export const authorizationApi = {
  getContext(): Promise<AuthorizationContext> {
    const token = useAuthStore.getState().accessToken;
    if (inFlight?.token === token) return inFlight.request;

    const request = apiClient
      .get<AuthorizationContext>('/auth/authorization-context')
      .then((response) => response.data)
      .finally(() => {
        if (inFlight?.request === request) inFlight = undefined;
      });
    inFlight = { token, request };
    return request;
  },
};
