import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { foundationReadApi } from '../foundation/api';
import { context, scope, user, uuid } from '../foundation/__tests__/fixtures';
import { FinancialReportingPage } from './FinancialReportingPage';
import { periodEnding } from './report-model';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, authorizationContext: null });
});
const version = {
  id: uuid(44),
  kind: 'PACK',
  name: 'November statements',
  state: 'APPROVED',
  version: 1,
  starts: '2026-11-01',
  ends: '2026-11-30',
  subject_hash: 'hash',
};
const workspace = {
  active: true,
  documents: [version],
  currency: 'TZS',
  presentationCurrencies: ['TZS', 'USD'],
  visibility: null,
  available: [],
  accounts: [],
  dimensions: [],
  schedules: [],
  deliveries: [],
  recipients: [],
};
function mount(view: string, changes: Record<string, unknown> = {}) {
  useAuthStore.setState({
    user,
    authorizationContext: {
      ...context,
      permissions: [
        'finance-foundation:read',
        'finance-foundation:prepare',
        'finance-foundation:review',
      ],
    },
  });
  vi.spyOn(foundationReadApi, 'scopes').mockResolvedValue([scope]);
  const read = vi
    .spyOn(apiClient, 'get')
    .mockImplementation(async (path, config) => {
      if (path.endsWith('/report')) {
        const section = config!.params.section as string;
        const rows =
          section === 'ledger'
            ? [
                {
                  key: 'j',
                  label: 'Authorized journal',
                  amount: '301000000',
                  accounts: ['4000'],
                  reference: 'j',
                },
              ]
            : [
                {
                  key: 'PROFIT',
                  label: 'Profit after tax',
                  amount: '301000000',
                  accounts: ['4000'],
                },
              ];
        return {
          data: {
            ...version,
            status: 'APPROVED',
            from: version.starts,
            to: version.ends,
            currency: 'TZS',
            basis: 'IFRS',
            identity: {
              legalName: 'Kijani Insurance Ltd',
              bookCode: 'PRIMARY',
            },
            issues: [],
            tables: { [section]: rows },
          },
        };
      }
      if (path.includes('/versions/'))
        return {
          data: { ...version, state: 'PENDING', payload: { issues: [] } },
        };
      return { data: { ...workspace, ...changes } };
    });
  const send = vi
    .spyOn(apiClient, 'post')
    .mockResolvedValue({ data: { id: version.id, state: 'APPROVED' } });
  render(
    <MemoryRouter
      initialEntries={['/apps/finance/financial-reporting?view=' + view]}
    >
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <FinancialReportingPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return { read, send };
}
it('navigates from an approved statement amount to its source journal and offers three downloads', async () => {
  mount('profit');
  expect(
    await screen.findByText(/Kijani Insurance Ltd · PRIMARY/),
  ).toBeVisible();
  fireEvent.click(
    await screen.findByRole('button', { name: 'Profit after tax' }),
  );
  expect(await screen.findByText('Authorized journal')).toBeInTheDocument();
  for (const f of ['PDF', 'XLSX', 'CSV'])
    expect(screen.getByRole('button', { name: 'Download ' + f })).toBeEnabled();
});
it('keeps multiple group disclosures editable and offers automatic preparation for foreign-currency groups', async () => {
  mount('group');
  const add = await screen.findByRole('button', { name: 'Add statement note' });
  fireEvent.click(add);
  fireEvent.click(add);
  const titles = screen.getAllByLabelText('Note title');
  fireEvent.change(titles[0], { target: { value: 'Group perimeter' } });
  fireEvent.change(titles[1], {
    target: { value: 'Insurance service result' },
  });
  fireEvent.change(screen.getAllByLabelText('Note measurement')[1], {
    target: { value: 'MOVEMENT' },
  });
  expect(titles[0]).toHaveValue('Group perimeter');
  expect(titles[1]).toHaveValue('Insurance service result');
  fireEvent.click(screen.getByRole('button', { name: 'Distribution' }));
  fireEvent.change(await screen.findByLabelText('Statement source'), {
    target: { value: 'GROUP' },
  });
  fireEvent.change(screen.getByLabelText('Distribution currency'), {
    target: { value: 'USD' },
  });
  const automatic = screen.getByRole('checkbox', {
    name: /Automatically prepare/,
  });
  expect(automatic).toBeEnabled();
  expect(automatic).toBeChecked();
  fireEvent.click(automatic);
  expect(automatic).not.toBeChecked();
});
it('submits a quarter ending on the inclusive calendar date in the chosen book', async () => {
  const { send } = mount('prepare');
  fireEvent.change(await screen.findByLabelText('Reporting period'), {
    target: { value: '3' },
  });
  fireEvent.change(screen.getByLabelText('Period starts'), {
    target: { value: '2026-07-01' },
  });
  expect(screen.getByLabelText('Period ends (inclusive)')).toHaveValue(
    '2026-09-30',
  );
  fireEvent.change(screen.getByLabelText('Reason comparative is unavailable'), {
    target: { value: 'First statements' },
  });
  fireEvent.click(
    screen.getByRole('button', { name: 'Generate statement pack' }),
  );
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/tenant/finance/financial-reporting/statements',
      expect.objectContaining({
        scope: { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
        input: expect.objectContaining({
          from: '2026-07-01',
          to: '2026-09-30',
        }),
      }),
    ),
  );
  expect(periodEnding('2024-02-01', 1)).toBe('2024-02-29');
  expect(periodEnding('2025-07-01', 12)).toBe('2026-06-30');
});
it('opens an authorized view directly for a branch reader following a whole-company link', async () => {
  const { read } = mount('all', {
    visibility: { dimension: 'BRANCH', values: ['North'] },
  });
  expect(
    await screen.findByRole('button', { name: 'Profit after tax' }),
  ).toBeInTheDocument();
  const nav = screen.getByRole('navigation', {
    name: 'Financial reporting tasks',
  });
  expect(within(nav).queryByText('Prepare statements')).toBeNull();
  expect(
    read.mock.calls
      .filter(([p]) => p.endsWith('/report'))
      .map(([, v]) => v?.params.section),
  ).toEqual(['profit']);
});
it('reviews the exact immutable version with a recorded decision reason', async () => {
  const { send } = mount('review', {
    documents: [{ ...version, state: 'PENDING' }],
  });
  fireEvent.change(await screen.findByLabelText('Reporting version'), {
    target: { value: version.id },
  });
  expect(
    await screen.findByRole('button', { name: 'Approve version' }),
  ).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Review reason'), {
    target: { value: 'Checked against the ledger' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Approve version' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      expect.stringContaining(version.id + '/review'),
      expect.objectContaining({
        input: {
          hash: 'hash',
          decision: 'APPROVED',
          reason: 'Checked against the ledger',
        },
      }),
    ),
  );
});
