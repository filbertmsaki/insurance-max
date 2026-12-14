/*
 * Temporary visual-check harness: the real App with a mocked signed-in
 * session and a stubbed API (empty lists), so pages can be screenshotted
 * without a backend. Not part of the application build.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'sonner';
import '@/index.css';
import App from '@/App';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { apiClient } from '@/modules/shared/api/client';

const PERMISSIONS = ["analytics:metrics:read", "analytics:read", "audit:read", "audit:verify-chain", "branches:manage-access", "branches:read", "cancellations:approve", "cancellations:cancel", "cancellations:claims-review", "cancellations:complete", "cancellations:create", "cancellations:read", "cancellations:request-payment", "cancellations:submit-tiramis", "category-access:manage", "category-access:read", "claims.fx.approve", "claims.fx.create", "claims.fx.history", "claims.fx.submit", "claims.fx.view", "claims:approve", "claims:configuration-manage", "claims:create", "claims:dashboard", "claims:document-verify", "claims:read", "claims:report-read", "commissions:pay", "commissions:read", "communications:read", "company-configs:read", "company-configs:update", "cover-notes:issue", "cover-notes:read", "customers:audit-history:read", "customers:create", "customers:delete", "customers:read", "customers:update", "dashboard:overview", "dashboard:sales", "dashboard:tiramis", "dashboards:executive:read", "departments:create", "departments:delete", "departments:manage-users", "departments:read", "departments:update", "document-templates:read", "documents:read", "documents:register", "documents:upload", "endorsements:approve", "endorsements:cancel", "endorsements:complete", "endorsements:create", "endorsements:reconcile", "endorsements:request-payment", "endorsements:retry-tiramis", "endorsements:submit-approval", "endorsements:submit-tiramis", "finance-config:prepare", "finance-config:review", "finance-events:read", "finance-events:replay-approve", "finance-events:replay-request", "finance-foundation:accept-journal", "finance-foundation:prepare", "finance-foundation:read", "finance-foundation:release", "finance-foundation:review", "finance-journals:read", "finance-policy:decide", "finance-policy:prepare", "finance-setup:prepare", "finance-setup:review", "finance:dashboard", "fleet.header.cover", "insurance-categories:create", "insurance-categories:delete", "insurance-categories:read", "insurance-categories:update", "insurance-partners:read", "insurance-portal:quotation-wizard:draft", "insurance-products:create", "insurance-products:delete", "insurance-products:read", "insurance-products:update", "insurance-risks:create", "insurance-risks:delete", "insurance-risks:read", "insurance-risks:update", "insurance-sub-classes:create", "insurance-sub-classes:delete", "insurance-sub-classes:read", "insurance-sub-classes:update", "invoices:create-manual", "invoices:issue", "invoices:read", "invoices:void", "invoices:write-off", "motor:create", "motor:read", "motor:update", "non-motor:create", "non-motor:read", "non-motor:update", "notifications:read", "og:description", "og:title", "og:type", "og:url", "payments:read", "payments:record-manual", "permissions:read", "platform:tiramis-integration:company-access", "platform:tiramis-integration:manage", "platform:tiramis-integration:read", "policies:read", "policy-transactions:read", "portal:account-invite", "portal:account-read", "portal:intermediary-access", "portal:request-complete", "portal:request-read", "portal:request-review", "pricing.approve_override", "pricing.calculate", "pricing.manage_rate_books", "pricing.manage_rules", "pricing.publish_rate_books", "pricing.request_override", "product-access:manage", "product-access:read", "product-definitions:create-version", "product-definitions:publish", "product-definitions:retire", "product-definitions:review", "product-definitions:submit-review", "product-definitions:update", "product-distribution:create", "product-distribution:delete", "product-distribution:read", "product-distribution:update", "quotation.tiramis.updated", "quotations:approval-policy:manage", "quotations:approve", "quotations:create", "quotations:delete-draft", "quotations:read", "quotations:request-payment", "quotations:retry-tiramis", "quotations:select-insurance-channel", "quotations:submit-approval", "quotations:submit-tiramis", "quotations:update", "rating-factors:create", "rating-factors:delete", "rating-factors:read", "rating-factors:update", "receipts:allocate", "receipts:post", "receipts:read", "receipts:reverse", "reconciliation:create", "reconciliation:match", "reconciliation:read", "reference-data:create", "reference-data:delete", "reference-data:update", "refunds:pay", "refunds:read", "refunds:request", "regulatory-authorities:read", "regulatory-levies:read", "regulatory-obligations:read", "regulatory-returns:read", "regulatory:calendar-read", "regulatory:levy-read", "regulatory:return-read", "reinsurance:read", "reinsurance:recovery-approve", "reinsurance:recovery-create", "reinsurance:settlement-approve", "reinsurance:settlement-create", "reinsurance:settlement-pay", "renewals:create", "renewals:read", "reports:definition-read", "reports:definitions:read", "reports:job-read", "reports:read", "reports:run", "reports:schedule-read", "roles:read", "sale-points:create", "sale-points:delete", "sale-points:read", "sale-points:update", "security-policies:activate", "security-policies:read", "security-policies:update", "signatures:read", "tiramis-submissions:read", "tiramis.monitoring.view", "tiramis.sync", "tiramis.tracking.view", "underwrite.dashboard.view", "underwrite.fleet.create", "underwrite.fleet.view", "underwrite.motor.create", "underwrite.motor.view", "users:assign-role", "users:create", "users:delete", "users:manage-data-scope", "users:read", "users:revoke-role", "users:update", "verifications:cover-note:submit", "verifications:motor:submit", "work-items:read"];
const params = new URLSearchParams(location.search);
const scope = (params.get('scope') ?? 'company') as 'company' | 'platform';
const roles = ['OWNER', 'SUPER_ADMIN', 'ADMINISTRATOR'];
const user = {
  id: 'u1',
  email: 'admin@example.com',
  scope,
  userType: scope === 'platform' ? 'PLATFORM_ADMIN' : 'COMPANY_ADMIN',
  roles,
  permissions: PERMISSIONS,
  companyId: 'c1',
  companyName: 'Example Insurance',
};
const profile = {
  id: 'u1',
  email: 'admin@example.com',
  first_name: 'Asha',
  last_name: 'Mwita',
};
const context = {
  scope,
  roles,
  permissions: PERMISSIONS,
  companyId: 'c1',
  companyName: 'Example Insurance',
};
const emptyPage = {
  data: [],
  meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
};

apiClient.defaults.adapter = async (config) => {
  const url = config.url ?? '';
  let data: unknown = emptyPage;
  if (url.includes('/auth/authorization-context')) data = context;
  else if (url.includes('/users/me')) data = profile;
  else if (config.method && config.method !== 'get') data = {};
  await new Promise((resolve) => setTimeout(resolve, 30));
  return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} };
};

useAuthStore.setState({
  accessToken: 'harness',
  refreshToken: 'harness',
  user: user as never,
  profile: profile as never,
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: Infinity } },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MemoryRouter initialEntries={[params.get('path') ?? '/apps/dashboard']}>
      <QueryClientProvider client={queryClient}>
        <App />
        <Toaster position="top-right" richColors />
      </QueryClientProvider>
    </MemoryRouter>
  </StrictMode>,
);

// Report page-level horizontal overflow for automated checks.
setTimeout(() => {
  const main = document.querySelector('main');
  const overflow =
    document.documentElement.scrollWidth > window.innerWidth + 1 ||
    (main ? main.scrollWidth > main.clientWidth + 1 : false);
  document.title = `harness overflow=${overflow}`;
  document.body.dataset.overflow = String(overflow);
}, 4000);
