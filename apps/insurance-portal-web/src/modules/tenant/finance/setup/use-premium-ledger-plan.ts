import { useQuery } from '@tanstack/react-query';
import type { FoundationScope } from '../foundation/api';
import { setupApi, type SetupOverview } from './api';

export function usePremiumLedgerPlan(
  scope: FoundationScope,
  identity: string[],
  overview: SetupOverview,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'premium-ledger-plan',
    ],
    enabled:
      enabled &&
      overview.steps.some((step) => step.id === 'G04-07' && step.complete),
    queryFn: ({ signal }) => setupApi.premiumLedgerPlan(scope, signal),
    retry: false,
  });
}
