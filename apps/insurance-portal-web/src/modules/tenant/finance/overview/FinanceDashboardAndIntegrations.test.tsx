import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { context, scope, user, uuid } from '../foundation/__tests__/fixtures';
import { foundationReadApi } from '../foundation/api';
import { FinanceOverviewPage } from './FinanceOverviewPage';
import { FinancialIntegrationPage } from '../integrations/FinancialIntegrationPage';
const permissions = [
  'finance-foundation:read',
  'finance-foundation:prepare',
  'finance-foundation:review',
];
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, authorizationContext: null });
});
function mount(
  page: 'dashboard' | 'integrations',
  view: string,
  data: unknown,
  rights = permissions,
) {
  useAuthStore.setState({
    user,
    authorizationContext: { ...context, permissions: rights },
  });
  vi.spyOn(foundationReadApi, 'scopes').mockResolvedValue([scope]);
  const get = vi.spyOn(apiClient, 'get').mockImplementation(
    async (url) =>
      ({
        data: typeof data === 'function' ? data(url) : data,
      }) as Awaited<ReturnType<typeof apiClient.get>>,
  );
  const post = vi
    .spyOn(apiClient, 'post')
    .mockResolvedValue({ data: { state: 'PENDING' } });
  render(
    <MemoryRouter
      initialEntries={[
        '/apps/finance/' +
          page +
          '?from=2026-11-01&to=2026-11-30&book=' +
          scope.bookId +
          '&view=' +
          view,
      ]}
    >
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        {page === 'dashboard' ? (
          <FinanceOverviewPage />
        ) : (
          <FinancialIntegrationPage />
        )}
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { get, post };
}
const overview = {
  branch: null,
  branches: [{ value: 'coast', label: 'Coast branch' }],
  currencies: ['TZS', 'USD'],
  functionalCurrency: 'TZS',
  scope: 'COMPANY',
  bookRole: 'PRIMARY',
  generatedAt: '2026-12-01T08:00:00Z',
  profit: [
    {
      key: 'PROFIT',
      label: 'Profit after tax',
      amount: '301000000',
      accounts: ['4000'],
    },
  ],
  lines: [
    {
      journal: 'j',
      reference: 'JV-0042',
      day: '2026-11-02',
      account: '4000',
      debit: '0',
      credit: '301000000',
    },
  ],
  ar: [],
  ap: [],
  assets: [],
  cash: [],
  budget: [],
  arTotals: [],
  apTotals: [],
  assetTotals: [],
  attention: {
    approvals: [
      {
        id: uuid(81),
        reference: 'AP-124',
        kind: 'BILL',
        route: 'payables?view=register',
      },
    ],
    alerts: [],
    companyQueuesAvailable: true,
  },
};
const workspace = {
  sources: [],
  rules: [],
  channels: [],
  roles: [],
  batches: [],
  history: [],
  events: [],
  crns: [],
  collections: [],
  claims: [],
  dimensions: [],
  evidence: [],
  currency: 'TZS',
  measurement: false,
};

it('preserves the cutoff and book while selecting a branch, drilling into profit and opening a pending voucher', async () => {
  const { get } = mount('dashboard', 'executive', overview);
  expect(await screen.findByText('TZS 301,000,000')).toBeVisible();
  fireEvent.click(screen.getByText(/Journal lines for/));
  expect(screen.getByText('JV-0042')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Branch'), {
    target: { value: 'coast' },
  });
  await waitFor(() =>
    expect(get).toHaveBeenCalledWith(
      expect.stringContaining('dashboard'),
      expect.objectContaining({
        params: expect.objectContaining({
          from: '2026-11-01',
          to: '2026-11-30',
          branch: 'coast',
          bookId: scope.bookId,
        }),
      }),
    ),
  );
  fireEvent.change(screen.getByLabelText('Dashboard'), {
    target: { value: 'manager' },
  });
  fireEvent.change(await screen.findByLabelText('Transaction currency'), {
    target: { value: 'USD' },
  });
  for (const name of [
    'Open customer aging',
    'Open supplier payment schedule',
    'Open asset register',
    'Cash flow forecasts',
    'Budget versus actual',
  ]) {
    const destination = new URL(
      (await screen.findByRole('link', { name })).getAttribute('href')!,
      'https://portal.test',
    );
    expect(Object.fromEntries(destination.searchParams)).toMatchObject({
      book: scope.bookId,
      from: '2026-11-01',
      to: '2026-11-30',
      branch: 'coast',
      currency: 'USD',
    });
  }
  fireEvent.change(screen.getByLabelText('Dashboard'), {
    target: { value: 'approvals' },
  });
  expect(await screen.findByRole('link', { name: 'AP-124' })).toHaveAttribute(
    'href',
    expect.stringContaining('voucher=' + uuid(81)),
  );
});

it('keeps a branch reader in the permission-scoped report when opening customer aging', async () => {
  const { get } = mount('dashboard', 'receivables', {
    ...overview,
    scope: 'BRANCH',
    currencies: ['XTS'],
    ar: [
      {
        id: uuid(82),
        customer: 'Coast Traders',
        reference: 'INV-17',
        day: '2026-11-03',
        age: 27,
        currency: 'XTS',
        amount: '25000',
        overdue: true,
      },
      {
        id: uuid(83),
        customer: 'City Traders',
        reference: 'INV-18',
        day: '2026-11-04',
        age: 26,
        currency: 'XTS',
        amount: '1234567890123456.123456',
        overdue: true,
      },
    ],
  });
  fireEvent.click(
    await screen.findByRole('link', { name: 'Open customer aging' }),
  );
  expect(await screen.findByText('Coast Traders')).toBeVisible();
  expect(screen.getByText('27 days overdue')).toBeVisible();
  expect(screen.getByText('1,234,567,890,148,456.123456')).toBeVisible();
  expect(get).toHaveBeenCalledWith(
    expect.stringContaining('financial-reporting/dashboard'),
    expect.objectContaining({
      params: expect.objectContaining({
        detail: 'receivables',
        to: '2026-11-30',
      }),
    }),
  );
});

it('submits a source for independent approval and exposes the operator monitoring and connection views', async () => {
  const { post } = mount('integrations', 'sources', workspace);
  fireEvent.change(await screen.findByLabelText('Source code'), {
    target: { value: 'HRMS' },
  });
  fireEvent.change(screen.getByLabelText('Source name'), {
    target: { value: 'Human resources' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Submit source' }));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      expect.stringMatching(/integrations\/sources$/),
      expect.objectContaining({
        scope: expect.objectContaining({ bookId: scope.bookId }),
        input: expect.objectContaining({
          name: 'Human resources',
          code: 'HRMS',
          channel: 'IMPORT',
        }),
      }),
    ),
  );
  fireEvent.change(screen.getByLabelText('Integration workspace'), {
    target: { value: 'monitor' },
  });
  expect(await screen.findByText('Signed payment collections')).toBeVisible();
  fireEvent.change(screen.getByLabelText('Integration workspace'), {
    target: { value: 'channels' },
  });
  expect(await screen.findByLabelText('Connection purpose')).toBeVisible();
});

it('keeps collection setup read-only for a finance reader', async () => {
  mount('integrations', 'channels', workspace, ['finance-foundation:read']);
  expect(
    await screen.findByText(/Connection aliases refer/),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole('button', { name: 'Submit connection' }),
  ).not.toBeInTheDocument();
});

it('shows the amount, currency and effective date of each reconciliation entry', async () => {
  mount('integrations', 'reconciliation', (url: string) =>
    url.endsWith('/reconciliation')
      ? {
          expected: '250000',
          received: '0',
          posted: '0',
          expectedCount: 1,
          receivedCount: 0,
          postedCount: 0,
          exceptions: 1,
          rows: [
            {
              key: 'PAYROLL-41',
              code: 'PAYROLL_APPROVED',
              expected_on: '2026-11-30',
              expected_currency: 'TZS',
              expected_amount: '250000',
              received_on: '2026-12-01',
              received_currency: 'USD',
              received_amount: '100',
              posted_on: '2026-12-02',
              posted_currency: 'USD',
              journal_amount: '100',
              status: 'SOURCE_MISMATCH',
              reversed_on: null,
            },
          ],
        }
      : workspace,
  );
  const row = await screen.findByRole('row', { name: /PAYROLL-41/ });
  expect(within(row).getByText('TZS 250,000')).toBeVisible();
  expect(within(row).getAllByText('USD 100')).toHaveLength(2);
  for (const date of ['2026-11-30', '2026-12-01', '2026-12-02'])
    expect(within(row).getByText(date)).toBeVisible();
});

it('pages history per list and resets the page when filtering for an unresolved reference', async () => {
  const { get } = mount('integrations', 'monitor', {
    ...workspace,
    more: { batches: true },
  });
  const pages = await screen.findByRole('navigation', {
    name: 'batches history pages',
  });
  fireEvent.click(within(pages).getByRole('button', { name: 'Next' }));
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        params: expect.objectContaining({ batchesPage: '2', eventsPage: '1' }),
      }),
    ),
  );
  fireEvent.change(screen.getByLabelText('Search integration history'), {
    target: { value: 'RUN-009' },
  });
  fireEvent.click(screen.getByLabelText('Unresolved items only'));
  await waitFor(() =>
    expect(get).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.objectContaining({
        params: expect.objectContaining({
          batchesPage: '1',
          search: 'RUN-009',
          unresolved: 'true',
        }),
      }),
    ),
  );
});
