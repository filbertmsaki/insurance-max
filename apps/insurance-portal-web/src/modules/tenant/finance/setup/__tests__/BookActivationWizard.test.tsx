import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  foundationReadApi,
  type FoundationDocumentKind,
} from '../../foundation/api';
import { BookActivationWizard } from '../BookActivationWizard';
import type { SetupOverview } from '../api';
import { makeOverview, scope, uuid } from './fixtures';

vi.mock('../../foundation/api', async (original) => ({
  ...(await original<typeof import('../../foundation/api')>()),
  foundationReadApi: { scopes: vi.fn(), documents: vi.fn(), document: vi.fn() },
}));

type Row = {
  kind: FoundationDocumentKind;
  mode?: 'VALIDATION' | 'LIVE';
  state: 'REVIEWED' | 'APPROVED' | 'REJECTED' | null;
  created_at?: string;
};
let rows: Row[] = [];
const doc = (row: Row, index: number) => ({
  id: uuid(300 + index),
  kind: row.kind,
  mode: row.mode ?? 'VALIDATION',
  document_key: '2026-12-01',
  version: 1,
  subject_hash: 'a'.repeat(64),
  state: row.state,
  created_at: row.created_at ?? '2026-12-01T00:00:00Z',
});

beforeEach(() => {
  vi.resetAllMocks();
  rows = [];
  vi.mocked(foundationReadApi.documents).mockImplementation(
    async (_scope, kind) =>
      rows.map(doc).filter((row) => row.kind === kind) as Awaited<
        ReturnType<typeof foundationReadApi.documents>
      >,
  );
  vi.mocked(foundationReadApi.document).mockImplementation(
    async (_scope, summary) =>
      ({
        ...summary,
        tenant_id: scope.tenantId,
        legal_entity_id: scope.legalEntityId,
        book_id: scope.bookId,
        parent_id: null,
        payload: {},
      }) as Awaited<ReturnType<typeof foundationReadApi.document>>,
  );
});

function show(
  overview: SetupOverview,
  permissions: string[] = [],
  onOpenSetup = vi.fn(),
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <BookActivationWizard
          scope={scope}
          identity={[uuid(1)]}
          overview={overview}
          permissions={permissions}
          busy={false}
          run={vi.fn()}
          onOpenSetup={onOpenSetup}
        />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return onOpenSetup;
}
const completed = () => {
  const overview = makeOverview();
  overview.complete = true;
  for (const step of overview.steps) step.complete = true;
  return overview;
};
const steps = () => screen.getByRole('list', { name: 'Book activation steps' });

it('starts on the setup review until every setup step is reviewed', async () => {
  const onOpenSetup = show(makeOverview());
  expect(
    await screen.findByRole('heading', { name: 'Setup review' }),
  ).toBeInTheDocument();
  expect(screen.getByText('0 of 8 steps complete')).toBeInTheDocument();
  expect(
    within(steps()).getByRole('button', { name: /^Setup review, 0 of 10/ }),
  ).toHaveAttribute('aria-current', 'step');
  fireEvent.click(screen.getByRole('button', { name: 'Open detailed setup' }));
  expect(onOpenSetup).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  expect(
    screen.getByRole('heading', { name: 'Ledger settings' }),
  ).toBeInTheDocument();
});

it('opens the first unfinished ledger step with its preparation section', async () => {
  rows = [{ kind: 'CURRENCY_CONTEXT', state: 'REVIEWED' }];
  show(completed(), ['finance-foundation:prepare']);
  expect(
    await screen.findByRole('heading', { name: 'Rehearsal balances' }),
  ).toBeInTheDocument();
  expect(
    within(steps()).getByRole('button', { name: 'Ledger settings, reviewed' }),
  ).toBeInTheDocument();
  expect(
    within(steps()).getByRole('button', {
      name: 'Rehearsal balances, not started',
    }),
  ).toHaveAttribute('aria-current', 'step');
  expect(
    screen.getByRole('button', { name: /^Prepare opening balances/ }),
  ).toHaveAttribute('aria-expanded', 'true');
  expect(
    screen.getByRole('button', { name: /^Current version/ }),
  ).toHaveTextContent('No opening balances prepared yet');
});

it('flags a rejected acceptance for changes', async () => {
  rows = [
    { kind: 'CURRENCY_CONTEXT', state: 'REVIEWED' },
    { kind: 'OPENING', state: 'REVIEWED' },
    { kind: 'B45_ACCEPTANCE', state: 'REJECTED' },
  ];
  show(completed());
  expect(
    await within(steps()).findByRole('button', {
      name: 'Acceptance, changes requested',
    }),
  ).toHaveAttribute('aria-current', 'step');
});

it('shows a live book as complete with its ledger posting controls', async () => {
  const overview = completed();
  const releaseId = uuid(310);
  overview.operating = {
    activation: {
      id: uuid(311),
      bookRole: 'PRIMARY',
      setupId: uuid(312),
      releaseId,
      startsOn: '2026-12-01',
      endsBefore: '2027-12-01',
      current: true,
    },
    approvedReleases: [],
    deployment: { action: 'ENABLE', releaseId },
  };
  rows = [
    { kind: 'CURRENCY_CONTEXT', state: 'REVIEWED' },
    { kind: 'OPENING', state: 'REVIEWED' },
    { kind: 'OPENING', mode: 'LIVE', state: 'REVIEWED' },
    { kind: 'B45_ACCEPTANCE', state: 'REVIEWED' },
    { kind: 'RELEASE', mode: 'LIVE', state: 'APPROVED' },
  ];
  show(overview);
  expect(await screen.findByText('8 of 8 steps complete')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'Go live' })).toBeInTheDocument();
  expect(
    screen.getByRole('link', { name: 'Open ledger posting controls' }),
  ).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
});
