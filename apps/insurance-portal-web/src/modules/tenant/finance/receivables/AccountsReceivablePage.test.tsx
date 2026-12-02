import { afterEach, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { apiClient } from '@/modules/shared/api/client';
import { foundationReadApi } from '../foundation/api';
import { context, scope, user, uuid } from '../foundation/__tests__/fixtures';
import { AccountsReceivablePage } from './AccountsReceivablePage';

afterEach(() => {
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, authorizationContext: null });
});
const invoice = {
  id: uuid(81),
  label: 'INV-FLEET',
  customer_id: uuid(80),
  currency: 'TZS',
  invoice_type: 'PREMIUM',
  status: 'PARTIALLY_PAID',
  total_amount: '15000000',
  paid_amount: '10000000',
  balance_amount: '5000000',
};
function mount(permissions: string[], search = '') {
  useAuthStore.setState({
    user,
    authorizationContext: { ...context, permissions },
  });
  vi.spyOn(foundationReadApi, 'scopes').mockResolvedValue([scope]);
  vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: {
      customers: [{ id: uuid(80), label: 'ABC Transport' }],
      invoices: [invoice],
      currencies: ['TZS', 'USD'],
      documents: [],
      evidence: [],
      cases: [],
      receipts: [],
      terms: [],
      staff: [],
      refunds: [],
      reminders: [],
      roles: [],
      dimensions: [
        {
          code: 'BRANCH',
          label: 'Branch',
          options: [{ value: 'coast', label: 'Coast' }],
        },
      ],
      today: '2026-11-26',
    },
  });
  render(
    <MemoryRouter initialEntries={['/apps/finance/receivables' + search]}>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <AccountsReceivablePage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
}
it('uses the dashboard cutoff, branch and currency for aging and keeps separate results for all currencies', async () => {
  mount(
    ['finance-foundation:read'],
    '?from=2026-10-01&to=2026-10-31&branch=coast&currency=USD',
  );
  const tab = await screen.findByRole('button', {
    name: 'Statements and aging',
  });
  vi.mocked(apiClient.get).mockResolvedValue({
    data: {
      aging: [],
      totals: [],
      lines: [],
      control: { status: 'Scoped' },
      balanceExceptions: [],
    },
  });
  fireEvent.click(tab);
  expect(await screen.findByText('Receivable aging · USD')).toBeVisible();
  const expected = { from: '2026-10-01', to: '2026-10-31', branch: 'coast' };
  const read = (currency: string) =>
    expect(apiClient.get).toHaveBeenCalledWith(
      '/tenant/finance/customer-accounts/reports',
      expect.objectContaining({
        params: expect.objectContaining({ ...expected, currency }),
      }),
    );
  read('USD');
  expect(screen.getByLabelText('As of')).toHaveValue(expected.to);
  expect(screen.getByLabelText('Branch')).toHaveValue('coast');
  fireEvent.change(screen.getByLabelText('Currency'), {
    target: { value: '' },
  });
  expect(await screen.findByText('Receivable aging · TZS')).toBeVisible();
  expect(screen.getByText('Receivable aging · USD')).toBeVisible();
  read('TZS');
});
it('shows paid and outstanding amounts to a reader and opens the originating invoice', async () => {
  mount(['finance-foundation:read', 'invoices:read']);
  expect((await screen.findByText('INV-FLEET')).getAttribute('href')).toBe(
    '/apps/finance/invoices/' + invoice.id,
  );
  expect(screen.getByText('5,000,000')).toBeTruthy();
  expect(screen.getByText('10,000,000')).toBeTruthy();
  expect(screen.getByText('66.67%')).toBeTruthy();
  expect(screen.getByText('33.33%')).toBeTruthy();
  expect(screen.queryByText('New document')).toBeNull();
});
it('keeps balances visible without offering invoice or receipt links a reader cannot open', async () => {
  mount(['finance-foundation:read']);
  expect((await screen.findByText('INV-FLEET')).closest('a')).toBeNull();
  expect(screen.queryByRole('link', { name: 'Receipt vouchers' })).toBeNull();
  expect(
    screen.queryByRole('link', {
      name: 'Customer invoices and premium billing',
    }),
  ).toBeNull();
});
it('shows the five aging buckets for the selected currency and reporting date', async () => {
  mount(['finance-foundation:read']);
  const reports = await screen.findByRole('button', {
    name: 'Statements and aging',
  });
  vi.mocked(apiClient.get).mockResolvedValue({
    data: {
      aging: [],
      agingTotals: {
        current: '40000000',
        days_1_30: '15000000',
        days_31_60: '8000000',
        days_61_90: '2000000',
        over_90: '1000000',
        undated: '0',
        outstanding: '66000000',
      },
      totals: [],
      lines: [],
      control: {
        status: 'MATCHED',
        account: '113001',
        ledger: '0',
        fx_revaluation: '1000.0000',
        customer_net: '0',
        premium_memorandum: '0',
        advance_liability: '0',
        difference: '0',
      },
      to: '2026-11-26',
      balanceExceptions: [
        { invoice_no: 'INV-012', native: '29', reconstructed: '30' },
      ],
    },
  });
  fireEvent.click(reports);
  const chart = within(
    await screen.findByRole('figure', { name: 'Receivable aging chart' }),
  );
  expect(chart.getByText('Outstanding by age · TZS · 2026-11-26')).toBeTruthy();
  expect(chart.getAllByRole('listitem')).toHaveLength(5);
  expect(chart.getByText('40,000,000')).toBeTruthy();
  expect(chart.getByText('Over 90 days')).toBeTruthy();
  expect(
    screen.getByRole('columnheader', { name: 'FX revaluation excluded' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('row', { name: '113001 0 1,000 0 0 0 0' }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole('heading', {
      name: 'Balance exceptions as of 2026-11-26',
    }),
  ).toBeInTheDocument();
  expect(screen.getByText('INV-012')).toBeInTheDocument();
});
it('imports the external reference, dates and exact decimal amount from CSV for review', async () => {
  mount(['finance-foundation:read', 'finance-foundation:prepare']);
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  fireEvent.click(await screen.findByRole('button', { name: 'New document' }));
  fireEvent.change(screen.getByLabelText('Document type'), {
    target: { value: 'OPENING_IMPORT' },
  });
  const file = new File([], 'opening.csv', { type: 'text/csv' });
  Object.defineProperty(file, 'text', {
    value: async () =>
      'customerCode,reference,invoiceDate,dueDate,amount\nC01,"OLD,01",2026-01-01,2026-02-01,70.25',
  });
  fireEvent.change(screen.getByLabelText('Opening invoice CSV'), {
    target: { files: [file] },
  });
  await screen.findByText('1 invoice ready for review');
  fireEvent.click(
    screen.getByRole('button', { name: 'Submit for independent review' }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      '/tenant/finance/customer-accounts/opening-imports',
      expect.objectContaining({
        input: expect.objectContaining({
          openingItems: [
            {
              customerCode: 'C01',
              reference: 'OLD,01',
              invoiceDate: '2026-01-01',
              dueDate: '2026-02-01',
              amount: '70.25',
            },
          ],
        }),
      }),
    ),
  );
});
it('submits a category to independent review in the selected book', async () => {
  mount(['finance-foundation:read', 'finance-foundation:prepare']);
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  fireEvent.click(await screen.findByRole('button', { name: 'New document' }));
  fireEvent.change(screen.getByLabelText('Source reference or category name'), {
    target: { value: 'Bancassurance' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Submit for independent review' }),
  );
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith('/tenant/finance/customer-accounts', {
      scope: { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
      input: expect.objectContaining({
        kind: 'CATEGORY',
        reference: 'Bancassurance',
        currency: 'TZS',
      }),
    }),
  );
});
