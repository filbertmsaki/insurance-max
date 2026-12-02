import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { foundationReadApi } from '../foundation/api';
import { context, scope, user, uuid } from '../foundation/__tests__/fixtures';
import { PlanningPage } from './PlanningPage';
import { financeDestinations, financeHref } from '../finance-navigation';
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAuthStore.setState({ user: null, authorizationContext: null });
});
const plan = {
  id: uuid(81),
  kind: 'BUDGET',
  title: 'IT department',
  day: '2026-01-01',
  currency: 'TZS',
  amount: '169000000',
  maker: uuid(12),
  body: { lines: [] },
  digest: 'checked-version',
  state: 'PENDING',
};
function mount(
  view: string,
  assurance = false,
  permissions = ['read', 'prepare', 'review'],
  overrides: Record<string, unknown> = {},
) {
  useAuthStore.setState({
    user,
    authorizationContext: {
      ...context,
      permissions: permissions.map((p) => 'finance-foundation:' + p),
    },
  });
  vi.spyOn(foundationReadApi, 'scopes').mockResolvedValue([scope]);
  const budget = {
    id: uuid(82),
    label: 'IT assets',
    category: 'CAPITAL',
    cycle: uuid(83),
    account: '121002',
    allocated: '169000000',
    actual: '126000000',
    available: '43000000',
    committed: '0',
    original: ['169000000'],
    utilization: '74.56',
    warning: 'NORMAL',
    dimensions: {},
  };
  vi.spyOn(apiClient, 'get').mockImplementation(async (path, config) => ({
    data: path.endsWith('/preview')
      ? {
          available: '5000000',
          balanceAfter: '-1000000',
          shortfall: '1000000',
          decision: config?.params?.branch
            ? 'ALLOCATION_REQUIRED'
            : 'OVERRIDE_REQUIRED',
          uncoveredYear: config?.params?.branch ? '2027-01-01' : null,
          period: '2026-11',
        }
      : path.includes('/lines/')
        ? { months: [], journals: [{ journal: 'Verified posted journal' }] }
        : {
            currency: 'TZS',
            currencies: ['TZS'],
            actor: uuid(13),
            userId: user.id,
            documents: [plan],
            accounts: [],
            dimensions: [],
            cycles: [
              { id: uuid(83), starts: '2026-01-01', ends: '2026-12-31' },
            ],
            budgets: [budget],
            cases: [],
            events: [],
            members: [],
            access: [],
            ...overrides,
          },
  }));
  const send = vi
    .spyOn(apiClient, 'post')
    .mockResolvedValue({ data: { state: 'APPROVED' } });
  render(
    <MemoryRouter
      initialEntries={[
        '/apps/finance/' +
          (assurance ? 'assurance' : 'budgeting') +
          '?view=' +
          view,
      ]}
    >
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <PlanningPage assurance={assurance} />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return send;
}
it('shows available funds and drills into the posted ledger', async () => {
  mount('actuals');
  expect(await screen.findByText('74.56%')).toBeVisible();
  expect(screen.getAllByRole('cell', { name: '43,000,000' })).toHaveLength(2);
  expect(
    screen.getByRole('columnheader', { name: 'Budget less actual' }),
  ).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'IT assets' }));
  expect(await screen.findByText('Verified posted journal')).toBeVisible();
});
it.each(['actuals', 'consolidation'])(
  'includes unbudgeted ledger expenses in %s',
  async (view) => {
    mount(view, false, ['read'], {
      unbudgetedActuals: [
        {
          id: 'unbudgeted/expense',
          cycle: uuid(83),
          account: '510002',
          label: 'Reinsurance expense',
          category: 'OPERATING',
          dimensions: {},
          allocated: '0',
          actual: '1000000',
          committed: '0',
          variance: '-1000000',
          available: '-1000000',
          original: [],
          warning: 'OVER',
          utilization: null,
          unbudgeted: true,
        },
      ],
    });
    expect(
      await screen.findByText('510002 Reinsurance expense (Unbudgeted)'),
    ).toBeVisible();
    expect(screen.getByText(/Actual 127,000,000/)).toBeVisible();
    if (view === 'consolidation')
      expect(screen.getByRole('cell', { name: '127,000,000' })).toBeVisible();
  },
);
it('withholds an incomplete scenario total and names the branch awaiting approval', async () => {
  const otherId = uuid(90);
  mount('scenarios', false, ['read'], {
    documents: [
      { ...plan, id: plan.id, kind: 'FORECAST', state: 'APPROVED' },
      { ...plan, id: otherId, kind: 'SCENARIO', state: 'APPROVED' },
    ],
    dimensions: [
      {
        code: 'BRANCH',
        label: 'Branch',
        options: [{ value: 'A', label: 'Arusha' }],
      },
    ],
  });
  const baseline = await screen.findByLabelText('Baseline');
  const approved = {
    month: '2027-01-01',
    account: '510002',
    line: 'Expenses',
    basis: 'FORECAST',
    amount: '3000000',
  };
  const gap = {
    ...approved,
    basis: 'AWAITING_PLAN',
    amount: null,
    priorAllocation: '10000000',
    missingScopes: [{ BRANCH: ['A'] }],
  };
  const get = vi.mocked(apiClient.get);
  const previous = get.getMockImplementation()!;
  get.mockImplementation((path, config) =>
    path.includes('/forecasts/')
      ? Promise.resolve({
          data: {
            rolling: path.endsWith(plan.id) ? [approved, gap] : [approved],
          },
        })
      : previous(path, config),
  );
  fireEvent.change(baseline, { target: { value: plan.id } });
  fireEvent.change(screen.getByLabelText('Comparison'), {
    target: { value: otherId },
  });
  expect(await screen.findByRole('cell', { name: 'Incomplete' })).toBeVisible();
  expect(screen.getByText('Branch Arusha')).toBeVisible();
  expect(screen.getByRole('cell', { name: 'Awaiting plan' })).toBeVisible();
  expect(screen.getByRole('cell', { name: '3,000,000' })).toBeVisible();
});
it('checks a proposed purchase against the selected line and accounting date', async () => {
  mount('control', false, ['read'], {
    dimensions: [
      {
        code: 'BRANCH',
        label: 'Branch',
        options: [{ value: uuid(70), label: 'Head Office' }],
      },
    ],
  });
  fireEvent.change(await screen.findByLabelText('Spending allocation'), {
    target: { value: uuid(82) },
  });
  fireEvent.change(screen.getByLabelText('Purchase request date'), {
    target: { value: '2026-11-27' },
  });
  fireEvent.change(screen.getByLabelText('New purchase request in TZS'), {
    target: { value: '6000000' },
  });
  expect(
    await screen.findByText(/Balance after request TZS -1,000,000/),
  ).toBeVisible();
  expect(screen.getByText(/Approval requires an override/)).toBeVisible();
  expect(apiClient.get).toHaveBeenCalledWith(
    '/tenant/finance/planning/lines/' + uuid(82) + '/preview',
    expect.objectContaining({
      params: expect.objectContaining({
        date: '2026-11-27',
        amount: '6000000',
        bookId: scope.bookId,
      }),
    }),
  );
  fireEvent.change(screen.getByLabelText('Purchase branch'), {
    target: { value: uuid(70) },
  });
  expect(
    await screen.findByText(
      /Approve a matching allocation for the budget year starting 2027-01-01/,
    ),
  ).toBeVisible();
});
it('finds transaction events by voucher reference and staff name', async () => {
  mount('transactions', true, ['read'], {
    events: [
      {
        event_id: 'AUD-000018',
        source: uuid(40),
        kind: 'AP_BILL',
        reference: 'INV-IT-2026',
        action: 'APPROVED',
        actor: uuid(41),
        actor_name: 'Asha Kweka',
        role_code: 'REVIEWER',
        created_at: '2026-11-27T12:00:00Z',
      },
    ],
  });
  const search = await screen.findByLabelText(
    'Search by reference, staff member, ID, action or reason',
  );
  for (const text of ['inv-it-2026', 'kweka']) {
    fireEvent.change(search, { target: { value: text } });
    expect(screen.getByRole('cell', { name: 'AUD-000018' })).toBeVisible();
  }
  fireEvent.change(search, { target: { value: 'unrelated' } });
  expect(screen.getByText('No matching events.')).toBeVisible();
});
it('reviews the selected immutable version with a reason', async () => {
  const send = mount('approvals');
  fireEvent.change(await screen.findByLabelText('Document'), {
    target: { value: plan.id },
  });
  expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Decision reason'), {
    target: { value: 'Checked IT allocation' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/tenant/finance/planning/documents/' + plan.id + '/review',
      {
        scope: { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
        input: {
          hash: plan.digest,
          decision: 'APPROVED',
          reason: 'Checked IT allocation',
        },
      },
    ),
  );
});
it('keeps read-only auditor views free of write actions', async () => {
  mount('external', true, ['read']);
  expect(await screen.findByText('No cases in this register.')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'Open case' })).toBeNull();
});
it('assigns an existing company-wide exception to an approved branch', async () => {
  const id = uuid(86),
    branch = uuid(87);
  const send = mount('exceptions', true, ['read', 'review'], {
    cases: [
      {
        id,
        kind: 'EXCEPTION',
        reference: 'EX-14',
        title: 'Open cash exception',
        state: 'OPEN',
      },
    ],
    dimensions: [
      {
        code: 'BRANCH',
        label: 'Branch',
        options: [{ value: branch, label: 'Coast' }],
      },
    ],
  });
  fireEvent.click(await screen.findByRole('button', { name: 'EX-14' }));
  fireEvent.click(
    screen.getByText('Assign this case to a branch or department'),
  );
  const assign = screen.getByRole('button', { name: 'Assign case scope' });
  expect(assign).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Assigned branch'), {
    target: { value: branch },
  });
  fireEvent.change(screen.getByLabelText('Scope assignment reason'), {
    target: { value: 'Coast owns the cash office' },
  });
  fireEvent.click(assign);
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/tenant/finance/planning/cases/' + id + '/assign-scope',
      expect.objectContaining({
        input: expect.objectContaining({
          branch,
          reason: 'Coast owns the cash office',
        }),
      }),
    ),
  );
});
it('exposes all 39 modules from the directory and keeps the active accounting book', () => {
  for (const [module, total] of [
    ['08', 20],
    ['09', 19],
  ] as const)
    for (let i = 1; i <= total; i++)
      expect(
        financeDestinations.some((d) =>
          d.keywords?.includes(
            'FIN-' + module + '.' + String(i).padStart(2, '0'),
          ),
        ),
      ).toBe(true);
  expect(
    financeHref(
      '/apps/finance/assurance?view=external',
      '/apps/finance/budgeting',
      '?book=primary',
    ),
  ).toContain('book=primary');
});

it('saves a budget type through the planning form', async () => {
  const send = mount('types');
  fireEvent.change(await screen.findByLabelText('Title'), {
    target: { value: 'IT operating budget' },
  });
  fireEvent.change(screen.getByLabelText('Type code'), {
    target: { value: 'IT_OP' },
  });
  fireEvent.change(screen.getByLabelText('Description'), {
    target: { value: 'Department operating costs' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
  await waitFor(() =>
    expect(send).toHaveBeenCalledWith(
      '/tenant/finance/planning/documents',
      expect.objectContaining({
        input: expect.objectContaining({
          kind: 'TYPE',
          title: 'IT operating budget',
          body: expect.objectContaining({
            code: 'IT_OP',
            category: 'OPERATING',
          }),
        }),
      }),
    ),
  );
});
