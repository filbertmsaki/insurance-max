import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { apiClient } from '@/modules/shared/api/client';
import { FinanceDirectoryPage } from '@/modules/tenant/finance/FinanceDirectoryPage';
import { FinanceDashboardPage } from '@/modules/tenant/finance/pages/FinanceDashboardPage';
import { FinancialIntegrationPage } from '@/modules/tenant/finance/integrations/FinancialIntegrationPage';
import { CashBankPage } from '@/modules/tenant/finance/cash-bank/CashBankPage';
import { AccountsReceivablePage } from '@/modules/tenant/finance/receivables/AccountsReceivablePage';
import { AccountsPayablePage } from '@/modules/tenant/finance/payables/AccountsPayablePage';
import { FixedAssetsPage } from '@/modules/tenant/finance/assets/FixedAssetsPage';
import {
  AssignedAuditsPage,
  PlanningPage,
} from '@/modules/tenant/finance/planning/PlanningPage';

const session = (
  window as unknown as {
    financeAcceptanceSession: Partial<ReturnType<typeof useAuthStore.getState>>;
  }
).financeAcceptanceSession;
useAuthStore.setState(session);
apiClient.defaults.baseURL = location.origin + '/backend';
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider
    client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
  >
    <BrowserRouter>
      <Routes>
        <Route path="/apps/finance" element={<FinanceDirectoryPage />} />
        <Route
          path="/apps/finance/dashboard"
          element={<FinanceDashboardPage />}
        />
        <Route
          path="/apps/finance/integrations"
          element={<FinancialIntegrationPage />}
        />
        <Route path="/apps/finance/cash-bank" element={<CashBankPage />} />
        <Route
          path="/apps/finance/receivables"
          element={<AccountsReceivablePage />}
        />
        <Route
          path="/apps/finance/payables"
          element={<AccountsPayablePage />}
        />
        <Route
          path="/apps/finance/fixed-assets"
          element={<FixedAssetsPage />}
        />
        <Route path="/apps/finance/budgeting" element={<PlanningPage />} />
        <Route
          path="/apps/finance/assurance"
          element={<PlanningPage assurance />}
        />
        <Route
          path="/apps/finance/audit-engagements"
          element={<AssignedAuditsPage />}
        />
      </Routes>
    </BrowserRouter>
  </QueryClientProvider>,
);
