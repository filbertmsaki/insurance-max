import { MemoryRouter } from 'react-router-dom';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { INSURER_PREMIUM_POSTING_TEMPLATE } from '@insurance-max/contracts';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { foundationReadApi } from '../../foundation/api';
import { FinanceSetupPage } from '../FinanceSetupPage';
import { GuidedLedgerDraft } from '../GuidedLedgerDraft';
import { LedgerSetupDocuments } from '../LedgerSetupDocuments';
import { CONFIG_PREPARE, setupApi, SETUP_PREPARE, SETUP_REVIEW } from '../api';
import {
  makeOverview,
  scope,
  uuid,
  user,
  context,
  summary,
  detail,
} from './fixtures';
vi.mock('../../foundation/api', async (original) => ({
  ...(await original<typeof import('../../foundation/api')>()),
  foundationReadApi: { scopes: vi.fn(), documents: vi.fn(), document: vi.fn() },
}));
vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  setupApi: {
    overview: vi.fn(),
    standard: vi.fn(),
    checkStandard: vi.fn(),
    activateStandard: vi.fn(),
    detail: vi.fn(),
    create: vi.fn(),
    preview: vi.fn(),
    decide: vi.fn(),
    configuration: vi.fn(),
    createConfiguration: vi.fn(),
    prepareInsurerPremiumPosting: vi.fn(),
    prepareInsurerControls: vi.fn(),
    decideSetupControls: vi.fn(),
    premiumLedgerPlan: vi.fn(),
    decideConfiguration: vi.fn(),
    createSource: vi.fn(),
    sourceRead: vi.fn(),
    createPolicy: vi.fn(),
    policy: vi.fn(),
    decidePolicy: vi.fn(),
  },
}));
const api = vi.mocked(setupApi);
const stepButton = (index: number) => {
  const nav = screen.getByRole('navigation', { name: 'Setup progress' });
  let button = within(nav).queryByRole('button', {
    name: new RegExp('^' + index + '\\. Synthetic step ' + index),
  });
  if (!button) {
    const stage =
      index === 1
        ? 'Company'
        : index === 2
          ? 'People and approvals'
          : index <= 4
            ? 'Book'
            : index <= 8
              ? 'Accounts and policies'
              : index === 9
                ? 'Opening balances'
                : 'Review and activate';
    const stageButton = within(nav).getByRole('button', {
      name: new RegExp('^' + stage + ','),
    });
    fireEvent.click(stageButton);
    button =
      within(nav).queryByRole('button', {
        name: new RegExp('^' + index + '\\. Synthetic step ' + index),
      }) ?? stageButton;
  }
  return button;
};
let client: QueryClient;
const mount = (path = '/?view=steps') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}>
        <FinanceSetupPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
beforeEach(() => {
  vi.resetAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  useAuthStore.setState({
    user,
    authorizationContext: context,
    accessToken: 'SYNTHETIC-UI-FIXTURE',
  });
  vi.mocked(foundationReadApi.scopes).mockResolvedValue([scope]);
  api.overview.mockResolvedValue(makeOverview());
  api.standard.mockResolvedValue(undefined as never);
  vi.mocked(foundationReadApi.documents).mockResolvedValue([]);
  api.detail.mockResolvedValue(detail);
  api.create.mockResolvedValue({});
});
afterEach(() => {
  client.clear();
  localStorage.clear();
  useAuthStore.setState({
    user: null,
    authorizationContext: null,
    accessToken: null,
  });
});

it('copies reviewed balances into a live opening draft without supporting documents', async () => {
  const overview = makeOverview();
  const date = '2026-12-11';
  const hash = 'a'.repeat(64);
  overview.inventory.documents = [];
  const chart = {
    id: uuid(154),
    kind: 'ACCOUNT_ROLES',
    configuration_key: 'INSURER',
    version: 1,
    state: 'REVIEWED_INACTIVE',
    release_hash: hash,
    effective_from: date,
    effective_to: '2027-12-11',
  };
  overview.inventory.configurations.push(chart);
  const context = {
    id: uuid(155),
    kind: 'CURRENCY_CONTEXT' as const,
    mode: 'VALIDATION' as const,
    parent_id: null,
    document_key: 'TZS',
    subject_hash: hash,
    version: 1,
    state: 'REVIEWED' as const,
    created_at: date,
  };
  const rehearsal = {
    ...context,
    id: uuid(156),
    kind: 'OPENING' as const,
    parent_id: context.id,
    document_key: date,
  };
  const balances = [
    { accountCode: '111001', signedBalance: '100.00' },
    { accountCode: '311001', signedBalance: '-100.00' },
  ];
  vi.mocked(foundationReadApi.documents).mockImplementation(
    async (_scope, kind) =>
      kind === 'CURRENCY_CONTEXT' ? [context] : [rehearsal],
  );
  vi.mocked(foundationReadApi.document).mockImplementation(
    async (_scope, row) => ({
      ...row,
      parent_id: row.parent_id ?? null,
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      book_id: scope.bookId,
      maker_subject_id: uuid(157),
      maker_natural_person_id: uuid(158),
      payload:
        row.id === context.id
          ? {
              chartReleaseId: chart.id,
              chartReleaseHash: hash,
              functionalCurrency: 'TZS',
              currencyScales: { TZS: 2 },
            }
          : {
              contextHash: hash,
              mode: 'VALIDATION',
              date,
              balances,
              sourceReference: 'Signed trial balance for the cutover',
              sourceEvidenceHash: hash,
              explicitZeroReason: null,
            },
    }),
  );
  api.configuration.mockResolvedValue({
    id: chart.id,
    tenant_id: scope.tenantId,
    legal_entity_id: scope.legalEntityId,
    book_id: scope.bookId,
    release_hash: hash,
    events: [],
    payload: {
      proposal: {
        accounts: balances.map(({ accountCode }) => ({
          code: accountCode,
          name: accountCode === '111001' ? 'Bank' : 'Share capital',
          posting: true,
        })),
      },
    },
  });
  const submit = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <GuidedLedgerDraft
        kind="OPENING"
        scope={scope}
        overview={overview}
        ready
        suggestedStart={date}
        submit={submit}
      />
    </QueryClientProvider>,
  );
  await screen.findByRole('link', {
    name: 'Download a CSV with the posting accounts',
  });
  fireEvent.change(screen.getByLabelText('Balance purpose'), {
    target: { value: 'LIVE' },
  });
  const copy = await screen.findByRole('button', {
    name: 'Copy reviewed balances',
  });
  await waitFor(() => expect(copy).toBeEnabled());
  fireEvent.click(copy);
  expect(submit).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: 'Save opening balances for review' }),
  );
  expect(submit).toHaveBeenCalledWith({
    contextId: context.id,
    contextHash: hash,
    mode: 'LIVE',
    date,
    balances,
    sourceReference: 'Signed trial balance for the cutover',
    sourceEvidenceHash: hash,
    explicitZeroReason: null,
  });
});

it('shows book management under advanced settings for a company release officer', async () => {
  useAuthStore.setState({
    authorizationContext: {
      ...context,
      permissions: [...context.permissions, 'finance-foundation:release'],
    },
  });
  mount('/?view=steps');
  const bookSection = await screen.findByRole('region', {
    name: 'Accounting book management',
  });
  expect(within(bookSection).queryByLabelText('Accounting book')).toBeNull();
  fireEvent.click(within(bookSection).getByText('Manage books'));
  expect(
    within(bookSection).getByRole('button', { name: 'Create another book' }),
  ).toBeInTheDocument();
  expect(
    within(bookSection).getByRole('button', { name: 'Archive selected book' }),
  ).toBeInTheDocument();
  fireEvent.click(
    within(bookSection).getByRole('button', { name: 'Create another book' }),
  );
  expect(
    within(bookSection).getByLabelText('Code for the new book'),
  ).toHaveValue('');
  expect(
    within(bookSection).queryByLabelText('New code for the selected book'),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(bookSection).getByRole('button', { name: 'Rename selected book' }),
  );
  expect(
    within(bookSection).getByLabelText('New code for the selected book'),
  ).toHaveValue(scope.book_code);
  expect(
    within(bookSection).queryByLabelText('Code for the new book'),
  ).not.toBeInTheDocument();
});
describe('Scoped company setup workspace', () => {
  const setupCases = [
    {
      setup: 'with company defaults',
      defaultYearEndMonth: 6,
      extraBranch: false,
    },
    {
      setup: 'with company choices',
      defaultYearEndMonth: undefined,
      extraBranch: true,
    },
  ];
  it.each(setupCases)('reviews the standard book $setup', async (scenario) => {
    const { defaultYearEndMonth, extraBranch } = scenario;
    const overview = makeOverview();
    const insurerScope = { ...scope, business_profile: 'GENERAL_INSURER' };
    overview.inventory.book.business_profile = insurerScope.business_profile;
    overview.viewerIdentity.singleUserReview = true;
    overview.inventory.documents = [
      'Registration',
      'Approval',
      'Opening reconciliation',
    ].map((title, i) => ({
      id: uuid(130 + i),
      title,
      status: 'AVAILABLE',
      version_id: uuid(140 + i),
      version_number: 1,
      sha256_hash: 'a'.repeat(64),
      version_status: 'AVAILABLE',
    }));
    vi.mocked(foundationReadApi.scopes).mockResolvedValue([insurerScope]);
    api.overview.mockResolvedValue(overview);
    api.standard.mockResolvedValue({
      available: true,
      canPrepare: true,
      canReview: true,
      selfReview: true,
      today: '2026-12-04',
      defaultYearEndMonth,
      legalPurposes: ['REGISTRATION', 'TIN'],
      companyIssues: [],
      branches: [
        { id: uuid(150), code: 'HQ', name: 'Head office' },
        ...(extraBranch ? [{ id: uuid(151), code: 'AR', name: 'Arusha' }] : []),
      ],
      accounts: [{ code: '1100', name: 'Bank', type: 'ASSET', role: 'CASH' }],
      authorization: {
        reference: 'Board resolution 12',
        role: 'INSURANCE_ADMIN',
        maximum: '1000',
      },
    });
    const confirmHash = 'b'.repeat(64);
    api.checkStandard.mockResolvedValue({
      issues: [],
      confirmHash,
      from: '2026-12-04',
      to: '2027-01-01',
    });
    api.activateStandard.mockResolvedValue({
      id: uuid(152),
      startsOn: '2026-12-04',
      endsBefore: '2027-01-01',
      deployment: 'MANUAL',
    });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, 'finance-foundation:release'],
      },
    });
    mount('/?view=standard');
    expect(
      await screen.findByRole('list', { name: 'Accounting book setup steps' }),
    ).toBeInTheDocument();
    if (defaultYearEndMonth) {
      expect(screen.getByText('June')).toBeInTheDocument();
      expect(screen.getByText('Head office (HQ)')).toBeInTheDocument();
      expect(screen.queryByLabelText('Financial year ends in')).toBeNull();
      expect(screen.queryByLabelText('Branch')).toBeNull();
    }

    const fill = (name: string, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    const next = screen.getByRole('button', {
      name: 'Continue to opening balances',
    });
    if (!defaultYearEndMonth) {
      expect(screen.getByLabelText('Financial year ends in')).toHaveValue('');
      expect(next).toBeDisabled();
      fill('Financial year ends in', '6');
      expect(screen.getByLabelText('Branch')).toHaveValue('');
      expect(next).toBeDisabled();
      fill('Branch', uuid(150));
    }
    fireEvent.click(next);
    expect(screen.queryByText('Supporting evidence')).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('radio', { name: 'All balances are zero' }),
    );
    fill('Why are all opening balances zero?', 'New company operations');
    fireEvent.click(
      screen.getByRole('button', { name: 'Review setup package' }),
    );
    const activationName = 'Activate accounting book';
    expect(
      await screen.findByRole('button', { name: activationName }),
    ).toBeEnabled();
    expect(api.activateStandard).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fill(
      'Why are all opening balances zero?',
      'New book with reconciled zero balances',
    );
    expect(
      screen.queryByRole('button', { name: activationName }),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: 'Review setup package' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: activationName }),
    );
    expect(
      await screen.findByText(`${scope.book_code} is active`),
    ).toBeInTheDocument();
    expect(api.activateStandard).toHaveBeenCalledWith(
      insurerScope,
      {
        cutoverDate: '2026-12-04',
        yearEndMonth: 6,
        branchId: uuid(150),
        opening: {
          mode: 'ZERO',
          reason: 'New book with reconciled zero balances',
        },
      },
      confirmHash,
    );
  });
  it('shows a submitted standard book package in the wizard and lets the preparer update it', async () => {
    const overview = makeOverview();
    const insurerScope = { ...scope, business_profile: 'GENERAL_INSURER' };
    overview.inventory.book.business_profile = insurerScope.business_profile;
    vi.mocked(foundationReadApi.scopes).mockResolvedValue([insurerScope]);
    api.overview.mockResolvedValue(overview);
    api.standard.mockResolvedValue({
      available: true,
      canPrepare: true,
      canReview: false,
      selfReview: false,
      today: '2026-12-04',
      defaultYearEndMonth: 6,
      legalPurposes: ['REGISTRATION'],
      companyIssues: [],
      branches: [{ id: uuid(150), code: 'HQ', name: 'Head office' }],
      accounts: [{ code: '1100', name: 'Bank', type: 'ASSET', role: 'CASH' }],
      submitted: {
        id: uuid(153),
        confirmHash: 'c'.repeat(64),
        input: {
          cutoverDate: '2026-12-10',
          yearEndMonth: 6,
          branchId: uuid(150),
          legalDocuments: { REGISTRATION: uuid(140) },
          approvalDocument: uuid(141),
          openingDocument: uuid(142),
          opening: { mode: 'ZERO', reason: 'New company operations' },
        },
      },
    });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, 'finance-foundation:release'],
      },
    });
    mount('/');
    const steps = await screen.findByRole('list', {
      name: 'Accounting book setup steps',
    });
    expect(
      screen.getByRole('heading', {
        name: 'Review the submitted accounting book',
      }),
    ).toBeInTheDocument();
    expect(
      within(steps).getByRole('button', { name: /^Review and activate,/ }),
    ).toHaveAttribute('aria-current', 'step');
    expect(
      within(steps).getByRole('button', { name: /^Company and dates,/ }),
    ).toBeDisabled();
    expect(
      screen.getByText(
        'The appointed release officer has your package for review.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('list', { name: 'Company evidence' }),
    ).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Update submission' }));
    expect(
      screen.getByRole('heading', { name: 'Company and dates' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Cutover date')).toHaveValue('2026-12-10');
    expect(
      screen.getByRole('button', { name: 'Continue to opening balances' }),
    ).toBeEnabled();
  });
  it('offers three stages and checks the company draft before submitting it', async () => {
    const overview = makeOverview();
    overview.inventory.book.business_profile = 'GENERAL_INSURER';
    overview.suggestedSetupPeriod = {
      effectiveFrom: '2026-12-04',
      effectiveTo: '2027-06-01',
    };
    const product = overview.inventory.products[0];
    product.version_status = 'PUBLISHED';
    product.effective_to = '2027-03-01';
    api.overview.mockResolvedValue(overview);
    api.preview.mockResolvedValue(['Confirm the company registration status.']);
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount('/?view=guided');
    const nav = await screen.findByRole('navigation', {
      name: 'Guided setup progress',
    });
    expect(
      within(nav).getByRole('button', { name: /^Company and dates,/ }),
    ).toHaveAttribute('aria-current', 'step');
    expect(
      within(nav).getByRole('button', { name: /^Opening balances,/ }),
    ).toBeInTheDocument();
    expect(
      within(nav).getByRole('button', { name: /^Review and activate,/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Advanced settings' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Setup dates')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Effective from')).not.toBeInTheDocument();
    expect(
      screen.queryByLabelText('Company review ends before'),
    ).not.toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('checkbox', { name: /SYNTHETIC PRODUCT/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Check and submit/ }));
    fireEvent.click(
      screen.getByRole('button', { name: 'Check before submitting' }),
    );
    expect(
      await screen.findByText('Confirm the company registration status.'),
    ).toBeInTheDocument();
    expect(api.preview).toHaveBeenCalledWith(
      scope,
      expect.objectContaining({
        effectiveFrom: '2026-12-04',
        effectiveTo: '2027-03-01',
        answers: { productIds: [product.id] },
        evidence: [],
      }),
    );
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Details/ }));
    fireEvent.click(
      screen.getByRole('checkbox', { name: /SYNTHETIC PRODUCT/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Check and submit/ }));
    expect(
      screen.queryByText('Confirm the company registration status.'),
    ).not.toBeInTheDocument();
  });
  it.each(['quick setup', 'insurance posting'])(
    'offers %s from the setup choice for an eligible book',
    async (path) => {
      const overview = makeOverview();
      overview.inventory.book.business_profile = 'GENERAL_INSURER';
      api.overview.mockResolvedValue(overview);
      api.standard.mockResolvedValue({
        available: true,
        canPrepare: true,
        canReview: false,
        selfReview: false,
        today: '2026-12-04',
        companyIssues: [],
        legalPurposes: [],
        branches: [],
        accounts: [],
      });
      useAuthStore.setState({
        authorizationContext: {
          ...context,
          permissions: [...context.permissions, SETUP_PREPARE],
        },
      });
      mount('/');
      const choice = await screen.findByRole('region', {
        name: 'What will this book support?',
      });
      expect(within(choice).getByText('Manual journals')).toBeInTheDocument();
      expect(
        screen.queryByRole('navigation', { name: 'Guided setup progress' }),
      ).not.toBeInTheDocument();
      if (path === 'quick setup') {
        fireEvent.click(
          within(choice).getByRole('button', { name: 'Start quick setup' }),
        );
        expect(
          await screen.findByRole('list', {
            name: 'Accounting book setup steps',
          }),
        ).toBeInTheDocument();
        return;
      }
      fireEvent.click(
        within(choice).getByRole('button', {
          name: 'Set up insurance posting',
        }),
      );
      expect(
        await screen.findByRole('region', { name: 'Next action' }),
      ).toHaveTextContent('Synthetic step 1');
      expect(
        screen.getByRole('button', { name: /^Confirm the company and book,/ }),
      ).toHaveAttribute('aria-current', 'step');
      expect(
        screen.queryByRole('list', { name: 'Accounting book setup steps' }),
      ).not.toBeInTheDocument();
      fireEvent.click(
        await screen.findByRole('button', {
          name: 'Quick setup for manual journals',
        }),
      );
      expect(
        await screen.findByRole('list', {
          name: 'Accounting book setup steps',
        }),
      ).toBeInTheDocument();
    },
  );
  it('carries the company review period into subsequent guided drafts', async () => {
    const overview = makeOverview();
    overview.suggestedSetupPeriod = {
      effectiveFrom: '2026-12-10',
      effectiveTo: '2027-06-01',
    };
    const company = { ...summary, state: 'REVIEWED_INACTIVE' as const };
    overview.steps[0] = {
      ...overview.steps[0],
      complete: true,
      latest: company,
      issues: [],
    };
    api.overview.mockResolvedValue(overview);
    api.detail.mockResolvedValue({
      ...detail,
      state: 'REVIEWED_INACTIVE',
      subject: {
        ...detail.subject,
        input: {
          ...detail.subject.input,
          effectiveFrom: '2026-12-04',
          effectiveTo: '2027-03-01',
        },
      },
    });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount('/');
    fireEvent.click(
      await screen.findByRole('button', { name: /^Check and submit/ }),
    );
    expect(screen.queryByLabelText('Effective from')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        scope,
        expect.objectContaining({
          step: 'G04-02',
          effectiveFrom: '2026-12-04',
          effectiveTo: '2027-03-01',
          dependencies: [{ id: company.id, hash: company.subjectHash }],
        }),
        '',
      ),
    );
  });
  it('resumes the next incomplete server task and supports a business-named deep link', async () => {
    const overview = makeOverview();
    overview.steps[0].complete = true;
    overview.steps[1].latest = { ...summary, state: 'SUBMITTED' };
    overview.steps[1].issues = [];
    api.overview.mockResolvedValue(overview);
    const first = mount('/');
    const next = await screen.findByRole('region', { name: 'Next action' });
    expect(next).toHaveTextContent('Synthetic step 2');
    expect(next).toHaveTextContent('Waiting for Finance reviewer');
    first.unmount();
    mount('/?task=accounts-and-dimensions');
    expect(
      await screen.findByRole('heading', { name: 'Synthetic step 6' }),
    ).toBeInTheDocument();
  });
  it('guides users to refresh a draft after source records change', async () => {
    const overview = makeOverview();
    overview.steps[0].latest = summary;
    overview.steps[0].issues = [
      'The source snapshot changed; create a new version.',
    ];
    api.overview.mockResolvedValue(overview);
    mount();
    expect(
      await screen.findByText(
        /Source records changed after this draft was saved/,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Show 1 item to address')).toBeInTheDocument();
  });
  it('shows every step and lets users reopen previously reviewed answers', async () => {
    const overview = makeOverview();
    overview.steps[0].complete = true;
    overview.steps[0].latest = { ...summary, state: 'REVIEWED_INACTIVE' };
    api.overview.mockResolvedValue(overview);
    api.detail.mockResolvedValue({ ...detail, state: 'REVIEWED_INACTIVE' });
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    expect(
      screen.getByRole('button', { name: /^Company,/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Book,/ })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Accounts and policies/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Review and activate/ }),
    ).toBeInTheDocument();
    expect(stepButton(1)).toHaveTextContent('Reviewed');
    fireEvent.click(stepButton(1));
    expect(
      screen.getByText(
        'Check your company, legal records and insurance products.',
      ),
    ).toBeInTheDocument();
    expect(await screen.findByText(/Jurisdiction:/)).toBeInTheDocument();
    expect(
      screen.queryByLabelText('Legal entity and product perimeter'),
    ).not.toBeInTheDocument();
  });
  it('opens company legal record editing for an authorized company user', async () => {
    vi.mocked(foundationReadApi.scopes).mockResolvedValue([
      scope,
      { ...scope, bookId: uuid(190), book_code: 'SECONDARY' },
    ]);
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, 'update_company_data'],
      },
    });
    mount();
    fireEvent.mouseDown(
      await screen.findByRole('tab', { name: 'Company legal records' }),
      { button: 0 },
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Edit company details' }),
    );
    expect(screen.getByLabelText('Company name')).toHaveValue(
      'SYNTHETIC COMPANY',
    );
    expect(screen.getByLabelText('Accounting book')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByLabelText('Accounting book')).toBeEnabled();
  });
  it('navigates the existing setup steps and protects an unsaved draft', async () => {
    vi.mocked(foundationReadApi.scopes).mockResolvedValue([
      scope,
      { ...scope, bookId: uuid(190), book_code: 'SECONDARY' },
    ]);
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(stepButton(2)).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('button', { name: 'Back' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Effective from'), {
      target: { value: '2026-12-04' },
    });
    expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled();
    expect(screen.getByLabelText('Accounting book')).toBeDisabled();
    expect(
      screen.getByText('Save or cancel your changes before changing steps.'),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(stepButton(1)).toHaveAttribute('aria-current', 'step');
  });
  it('reveals the step form section by section and checks the date range first', async () => {
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    expect(
      screen.queryByRole('button', { name: 'Start this step' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Next: Supporting evidence' }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Effective from'), {
      target: { value: '2026-12-05' },
    });
    fireEvent.change(screen.getByLabelText('Ends before — optional'), {
      target: { value: '2026-12-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next: Details' }));
    expect(
      screen.getByText('The end date must be after the start date.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Next: Supporting evidence' }),
    ).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Ends before — optional'), {
      target: { value: '2027-12-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Next: Details' }));
    expect(
      screen.getByRole('button', { name: 'Next: Check and submit' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Supporting evidence')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /^When it applies/ }),
    ).toHaveTextContent('From 2026-12-05 until 2027-12-01');
  });
  it('returns to the last visited step for the same user and book', async () => {
    const view = mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    view.unmount();
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    expect(stepButton(2)).toHaveAttribute('aria-current', 'step');
  });
  it('opens the first incomplete step when there is no saved browser position', async () => {
    const data = makeOverview();
    data.steps[0].complete = true;
    api.overview.mockResolvedValue(data);
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    expect(stepButton(2)).toHaveAttribute('aria-current', 'step');
  });
  it('links review issues back to their setup step without implying activation', async () => {
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(stepButton(10));
    expect(screen.getByText('Setup review summary')).toBeInTheDocument();
    expect(
      screen.getByText(/Completing it does not activate/),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole('button', { name: /1\. Synthetic step 1/ }),
    );
    expect(stepButton(1)).toHaveAttribute('aria-current', 'step');
  });
  it('opens chart configuration within the setup step', async () => {
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(stepButton(6));
    fireEvent.click(screen.getByText('Prepare chart and account roles'));
    expect(
      screen.getByText('Configuration and policy review'),
    ).toBeInTheDocument();
    expect(stepButton(6)).toHaveAttribute('aria-current', 'step');
  });
  it('prepares a premium posting draft with the selected reviewed rules', async () => {
    const overview = makeOverview();
    overview.accountingBasis = 'IFRS';
    for (const index of [0, 2, 5]) overview.steps[index].complete = true;
    const previous = {
      id: uuid(101),
      kind: 'POSTING_RULES',
      configuration_key: 'Ledger',
      version: 1,
      release_hash: 'b'.repeat(64),
      state: 'REVIEWED_INACTIVE',
      effective_from: '2026-01-01',
      effective_to: '2027-01-01',
    };
    overview.inventory.configurations = [previous];
    api.overview.mockResolvedValue(overview);
    api.prepareInsurerPremiumPosting.mockResolvedValue({
      id: uuid(102),
      release_hash: 'c'.repeat(64),
    });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, CONFIG_PREPARE],
      },
    });
    mount();
    fireEvent.mouseDown(
      await screen.findByRole('tab', { name: 'Configurations and policies' }),
      { button: 0 },
    );
    fireEvent.change(
      screen.getByLabelText('Reviewed posting rules to carry forward'),
      {
        target: { value: previous.id },
      },
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Prepare premium posting draft' }),
    );
    await waitFor(() =>
      expect(api.prepareInsurerPremiumPosting).toHaveBeenCalledWith(
        scope,
        previous,
      ),
    );
    expect(api.decideConfiguration).not.toHaveBeenCalled();
  });

  it('loads reviewed premium ledger mappings alongside existing components', async () => {
    const overview = makeOverview();
    const chartId = uuid(103);
    const chartHash = 'c'.repeat(64);
    const posting = {
      id: uuid(104),
      kind: 'POSTING_RULES',
      configuration_key: 'Premium',
      version: 1,
      release_hash: 'd'.repeat(64),
      state: 'REVIEWED_INACTIVE',
      effective_from: '2026-01-01',
      effective_to: '2027-01-01',
    };
    overview.inventory.configurations = [posting];
    for (const index of [2, 5, 6]) {
      overview.steps[index].complete = true;
      overview.steps[index].latest = {
        ...summary,
        id: uuid(110 + index),
        step: overview.steps[index].id,
        state: 'REVIEWED_INACTIVE',
      };
    }
    const reviewedAnswers: Record<string, Record<string, unknown>> = {
      'G04-03': { accountingBasis: 'IFRS' },
      'G04-06': { chartReleaseId: chartId, chartReleaseHash: chartHash },
      'G04-07': {
        configurationPins: [{ id: posting.id, hash: posting.release_hash }],
      },
    };
    api.detail.mockImplementation(async (_scope, step) => ({
      ...detail,
      subject: {
        ...detail.subject,
        input: { ...detail.subject.input, answers: reviewedAnswers[step.step] },
      },
    }));
    api.configuration.mockResolvedValue({
      id: posting.id,
      tenant_id: scope.tenantId,
      legal_entity_id: scope.legalEntityId,
      book_id: scope.bookId,
      release_hash: posting.release_hash,
      events: [],
      payload: {
        premiumTemplate: {
          version: INSURER_PREMIUM_POSTING_TEMPLATE,
          chartReleaseId: chartId,
          chartReleaseHash: chartHash,
        },
      },
    });
    vi.mocked(foundationReadApi.documents).mockResolvedValue([]);
    render(
      <QueryClientProvider client={client}>
        <LedgerSetupDocuments
          scope={scope}
          permissions={['finance-foundation:prepare']}
          overview={overview}
          busy={false}
          run={vi.fn()}
          identity={[user.id]}
          guided
          kinds={['CURRENCY_CONTEXT']}
        />
      </QueryClientProvider>,
    );
    const json = screen.getByLabelText('Currency context data (JSON)');
    const manual = { origin: 'FIN02_GL', component: 'MANUAL' };
    fireEvent.change(json, {
      target: { value: JSON.stringify({ allowedComponents: [manual] }) },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Load reviewed book settings' }),
    );
    await waitFor(() =>
      expect(JSON.parse((json as HTMLTextAreaElement).value)).toMatchObject({
        chartReleaseId: chartId,
        allowedComponents: [
          manual,
          {
            component: 'PREMIUM_MEMO',
            effect: 'BILLING_MEMORANDUM',
            debitRoles: [],
            creditRoles: [],
          },
          {
            component: 'PREMIUM_COLLECTION',
            effect: 'CASH',
            debitRoles: ['CASH'],
            creditRoles: ['LRC'],
          },
        ],
      }),
    );
  });
  it('shows ten incomplete steps and real missing-data states to a reader without write controls', async () => {
    mount();
    expect(await screen.findByText(/0 of 10 steps/)).toBeInTheDocument();
    expect(
      screen.getByText('This step has not been prepared yet.'),
    ).toBeInTheDocument();
    fireEvent.mouseDown(
      await screen.findByRole('tab', { name: 'Company legal records' }),
      { button: 0 },
    );
    await screen.findByText('SYNTHETIC COMPANY', { exact: false });
    expect(screen.getByText('Licence: Not supplied')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Start this step' }),
    ).not.toBeInTheDocument();
    fireEvent.mouseDown(
      screen.getByRole('tab', { name: 'Configurations and policies' }),
      { button: 0 },
    );
    expect(
      screen.queryByLabelText('Prepared review file'),
    ).not.toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });
  it('does not fetch setup records for an unmatched company session', () => {
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        companyId: '00000000-0000-4000-8000-000000000099',
      },
    });
    mount();
    expect(
      screen.getByText('Company Finance access required'),
    ).toBeInTheDocument();
    expect(api.overview).not.toHaveBeenCalled();
    expect(foundationReadApi.scopes).not.toHaveBeenCalled();
  });
  it('reports an expired session when setup returns 401', async () => {
    api.overview.mockRejectedValue({ response: { status: 401 } });
    mount();
    await screen.findByText('Finance setup could not be verified');
    expect(screen.getByText(/Your session has expired/)).toBeInTheDocument();
    expect(screen.queryByText(/0 of 10 steps/)).not.toBeInTheDocument();
  });
  it('keeps setup read-only when a company permission has no current preparer appointment for the book', async () => {
    const overview = makeOverview();
    overview.viewerIdentity.hasSetupPreparerAppointment = false;
    api.overview.mockResolvedValue(overview);
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount('/');
    expect(
      await screen.findByText(
        /You need a current Finance preparer appointment for this book/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'View status' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Save and submit for review' }),
    ).not.toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });
  it('shows the appointment problem when the server rejects a setup submission', async () => {
    api.create.mockRejectedValue({
      response: {
        status: 403,
        data: { error: { code: 'FINANCE_PREPARER_APPOINTMENT_REQUIRED' } },
      },
    });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    fireEvent.click(
      await screen.findByRole('button', { name: /^Check and submit/ }),
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Save and submit for review' }),
    );
    expect(
      await screen.findByText(
        /You need a current Finance preparer appointment for this book/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Changes saved.')).not.toBeInTheDocument();
  });
  it('prepares an explicitly incomplete draft without inventing company choices or dates', async () => {
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    fireEvent.click(
      await screen.findByRole('button', { name: /^Check and submit/ }),
    );
    expect(
      screen.getByLabelText('Reason for this change (optional)'),
    ).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0]).toEqual([
      scope,
      expect.objectContaining({
        purpose: 'COMPANY_SETUP',
        step: 'G04-01',
        version: 1,
        effectiveFrom: null,
        effectiveTo: null,
        answers: {},
        dependencies: [],
        evidence: [],
      }),
      '',
    ]);
    expect(api.decide).not.toHaveBeenCalled();
  });
  it('generates monthly periods for the selected financial year without replacing them', async () => {
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(stepButton(4));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Details' }));
    fireEvent.change(screen.getByLabelText(/Financial year-end/), {
      target: { value: '06-30' },
    });
    fireEvent.change(screen.getByLabelText('Financial year ending in'), {
      target: { value: '2027' },
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Generate 12 monthly periods' }),
    );
    expect(
      screen.getByLabelText('Starts on', { selector: '#setup-from-0' }),
    ).toHaveValue('2026-07-01');
    expect(
      screen.getByLabelText('Ends before', { selector: '#setup-to-11' }),
    ).toHaveValue('2027-07-01');
    expect(
      screen.getByRole('button', { name: 'Generate 12 monthly periods' }),
    ).toBeDisabled();
  });
  it('keeps functional currency and accounting basis blank despite a system TZS setting', async () => {
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_PREPARE],
      },
    });
    mount();
    await screen.findByRole('navigation', { name: 'Setup progress' });
    fireEvent.click(stepButton(3));
    fireEvent.click(screen.getByRole('button', { name: 'Next: Details' }));
    expect(screen.getByLabelText('Assessed functional currency')).toHaveValue(
      '',
    );
    expect(screen.getByLabelText('Accounting basis')).toHaveValue('');
  });
  it('labels demonstration evidence independently of company completion', async () => {
    api.overview.mockResolvedValue({
      ...makeOverview(),
      completionMeaning: 'DEMONSTRATION_ONLY',
    });
    mount();
    await screen.findByText('Demonstration evidence only');
    expect(
      screen.getByText(/Demonstration evidence cannot be used to activate/),
    ).toBeInTheDocument();
  });
  it('does not offer independent review to the same subject or natural person', async () => {
    const data = makeOverview();
    data.steps[0].latest = { ...summary, state: 'SUBMITTED' };
    api.overview.mockResolvedValue(data);
    api.detail.mockResolvedValue({ ...detail, state: 'SUBMITTED' });
    useAuthStore.setState({
      authorizationContext: {
        ...context,
        permissions: [...context.permissions, SETUP_REVIEW],
      },
    });
    mount();
    await screen.findByText('Audit history');
    expect(
      screen.queryByRole('button', {
        name: 'Record independent inactive review',
      }),
    ).not.toBeInTheDocument();
  });
  it('renders saved markup as text and never interprets it as HTML', async () => {
    const data = makeOverview();
    data.steps[0].latest = summary;
    data.inventory.book.jurisdiction_code = '<img src=x onerror=alert(1)>';
    api.overview.mockResolvedValue(data);
    const view = mount();
    expect(
      await screen.findByText(
        /<img src=x onerror=alert\(1\)>/,
        {},
        { timeout: 10000 },
      ),
    ).toBeInTheDocument();
    expect(view.container.querySelector('img')).toBeNull();
  });
  it('discards pending company data after logout', async () => {
    let resolve!: (v: ReturnType<typeof makeOverview>) => void;
    api.overview.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      }),
    );
    mount();
    await screen.findByText(/Checking company setup and evidence/);
    act(() =>
      useAuthStore.setState({
        user: null,
        authorizationContext: null,
        accessToken: null,
      }),
    );
    await act(async () => resolve(makeOverview()));
    expect(
      screen.queryByText('SYNTHETIC COMPANY', { exact: false }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Company Finance access required'),
    ).toBeInTheDocument();
  });
});
