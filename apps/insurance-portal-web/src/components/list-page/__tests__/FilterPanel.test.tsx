import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { QuotationRegister } from '@/modules/tenant/quotations/components/QuotationRegister';
import type { QuotationListItem } from '@/modules/tenant/quotations/types';

vi.mock('@/modules/tenant/underwrite/api', () => ({
  underwriteApi: { retryQuotationTira: vi.fn() },
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ROW = {
  id: 'q-1',
  quotation_no: 'AICL261109011',
  quotation_flow: 'MOTOR_SINGLE',
  quotation_status: 'COMPLETED',
  payment_status: 'PAID',
  tira_status: 'SUCCESS',
  display_status: 'COMPLETED',
  display_label: 'Completed',
  currency_code: 'TZS',
  customer_name: 'Amani Juma Mashauri',
  cover_note_start_date: '2026-11-09T00:00:00',
  cover_note_end_date: '2026-12-08T23:59:59',
  total_premium_including_tax: 23600,
  created_at: '2026-11-09T14:32:00',
} as unknown as QuotationListItem;

type Fetcher = Parameters<typeof QuotationRegister>[0]['fetcher'];

function page(total: number) {
  return {
    data: [ROW],
    pagination: {
      page: 1,
      limit: 20,
      total,
      totalPages: Math.max(1, Math.ceil(total / 20)),
      hasNextPage: total > 20,
      hasPreviousPage: false,
    },
    summary: { all: total, active: 4, expiring: 0, tira_failed: 5, drafts: 4 },
  };
}

function Search() {
  return <output data-testid="search">{useLocation().search}</output>;
}

function renderRegister(fetcher: Fetcher, entry = '/quotations') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/quotations"
            element={
              <>
                <QuotationRegister
                  title="Quotations"
                  description="Single Motor and Fleet quotations in one register."
                  breadcrumb={[{ label: 'Quotations' }]}
                  queryKey={['panel-quotations']}
                  stateKey="panel-quotations"
                  fetcher={fetcher}
                  typeChips={[
                    { id: 'all', label: 'All' },
                    { id: 'single', label: 'Single' },
                    { id: 'fleet', label: 'Fleet' },
                  ]}
                  detailHref={(id) => `/quotations/${id}`}
                  editHref={(id) => `/quotations/${id}/edit`}
                />
                <Search />
              </>
            }
          />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const lastQuery = (fetcher: ReturnType<typeof vi.fn>) =>
  fetcher.mock.calls[fetcher.mock.calls.length - 1][0];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 10, 18, 10, 0));
  window.history.replaceState(null, '');
  useAuthStore.setState({
    user: {
      id: 'user-1',
      companyId: 'company-1',
      roles: ['UNDERWRITER'],
      permissions: [],
      scope: 'company',
    },
  } as never);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('List page filter panel', () => {
  it('keeps only search and the Filter button above the list', async () => {
    renderRegister(vi.fn().mockResolvedValue(page(33)) as Fetcher);
    expect(await screen.findAllByText('33 quotations')).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.queryByRole('button', { name: /TIRA failed/ })).toBeNull();
    expect(screen.queryByRole('radiogroup')).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Status' })).toBeNull();
    expect(screen.queryByLabelText(/Date issued from/)).toBeNull();
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();
  });

  it('applies the draft only on Apply, then shows chips and keeps it in the URL', async () => {
    const fetcher = vi.fn().mockResolvedValue(page(33));
    renderRegister(fetcher as Fetcher);
    await screen.findAllByText('33 quotations');

    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    expect(
      await within(dialog).findByRole('button', { name: /TIRA failed\s*5/ }),
    ).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /^Active/ }));
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Fleet' }));
    fireEvent.change(within(dialog).getByLabelText('TIRA status'), {
      target: { value: 'failed' },
    });
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Last 7 days' }),
    );

    // Still a draft: the list itself has not changed.
    expect(screen.getByTestId('search')).toHaveTextContent('');
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();

    fireEvent.click(
      await within(dialog).findByRole('button', { name: 'Show 33 results' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    await waitFor(() =>
      expect(lastQuery(fetcher)).toMatchObject({
        page: 1,
        view: 'active',
        type: 'fleet',
        tira_state: 'failed',
        date_from: '2026-11-12',
        date_to: '2026-11-18',
      }),
    );
    expect(screen.getByTestId('search')).toHaveTextContent(
      '?view=active&type=fleet&tira=failed&from=2026-11-12&to=2026-11-18',
    );

    const filter = screen.getByRole('button', { name: 'Filter, 4 active' });
    expect(filter).toHaveTextContent('Filter · 4');
    const chips = screen.getByRole('group', { name: 'Active filters' });
    expect(chips).toHaveTextContent('Active');
    expect(chips).toHaveTextContent('Fleet');
    expect(chips).toHaveTextContent('TIRA: Failed');
    expect(chips).toHaveTextContent('12/11/26–18/11/26');

    fireEvent.click(
      within(chips).getByRole('button', { name: 'Remove filter: Fleet' }),
    );
    await waitFor(() => expect(lastQuery(fetcher).type).toBeUndefined());
    expect(screen.getByTestId('search')).not.toHaveTextContent('type=');

    fireEvent.click(within(chips).getByRole('button', { name: 'Clear all' }));
    await waitFor(() =>
      expect(
        screen.queryByRole('group', { name: 'Active filters' }),
      ).toBeNull(),
    );
    expect(lastQuery(fetcher)).toMatchObject({ view: undefined });
    expect(lastQuery(fetcher).tira_state).toBeUndefined();
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });

  it('drops the draft when closed without applying', async () => {
    const fetcher = vi.fn().mockResolvedValue(page(33));
    renderRegister(fetcher as Fetcher);
    await screen.findAllByText('33 quotations');
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    fireEvent.click(within(dialog).getByRole('radio', { name: 'Fleet' }));
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Close filters' }),
    );
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    );
    expect(screen.getByRole('button', { name: 'Filter' })).toHaveFocus();
    expect(screen.queryByRole('group', { name: 'Active filters' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    const reopened = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(reopened).getByRole('radio', { name: 'All' })).toBeChecked();
  });

  it('reads filters from a link, including the older tira_status name', async () => {
    const fetcher = vi.fn().mockResolvedValue(page(5));
    renderRegister(
      fetcher as Fetcher,
      '/quotations?tira_status=FAILED&from=2026-11-01&status=nonsense',
    );
    await screen.findAllByText('5 quotations');
    expect(fetcher).toHaveBeenCalledWith(
      expect.objectContaining({
        tira_state: 'failed',
        date_from: '2026-11-01',
      }),
      expect.anything(),
    );
    expect(lastQuery(fetcher).status).toBeUndefined();
    await waitFor(() =>
      expect(screen.getByTestId('search')).toHaveTextContent(
        '?tira=failed&from=2026-11-01',
      ),
    );
    const chips = screen.getByRole('group', { name: 'Active filters' });
    expect(chips).toHaveTextContent('TIRA: Failed');
    expect(chips).toHaveTextContent('From 01/11/26');
  });

  it('resets the draft to the defaults', async () => {
    renderRegister(
      vi.fn().mockResolvedValue(page(5)) as Fetcher,
      '/quotations?type=fleet&status=completed',
    );
    await screen.findAllByText('5 quotations');
    fireEvent.click(screen.getByRole('button', { name: 'Filter, 2 active' }));
    const dialog = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(dialog).getByLabelText('Status')).toHaveValue('COMPLETED');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reset' }));
    expect(within(dialog).getByLabelText('Status')).toHaveValue('');
    expect(within(dialog).getByRole('radio', { name: 'All' })).toBeChecked();
  });
});
