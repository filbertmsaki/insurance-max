import type { ReactElement } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiClient } from '@/modules/shared/api/client';
import { FirstFinanceBook } from '../FirstFinanceBook';
import { OperatingPostings } from '../OperatingPostings';
import { scope, uuid } from './fixtures';

afterEach(() => {
  vi.restoreAllMocks();
});
function show(child: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>{child}</QueryClientProvider>,
  );
}
it('creates the standard general insurer draft using the appointed roles and entered limits', async () => {
  const preparer = uuid(20);
  const administrator = uuid(19);
  const created = vi.fn();
  const post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
  vi.spyOn(apiClient, 'get').mockResolvedValue({
    data: {
      currency: 'TZS',
      roles: [
        { name: 'INSURANCE_ADMIN', displayName: 'Insurance administrator' },
      ],
      administratorId: administrator,
      members: [{ id: preparer, firstName: 'Asha', lastName: 'Moshi' }],
      standardSetup: {
        bookCode: 'PRIMARY',
        businessProfile: 'GENERAL_INSURER',
        approvalRole: 'INSURANCE_ADMIN',
      },
    },
  });
  show(<FirstFinanceBook identity={['company']} created={created} />);

  expect(
    await screen.findByText('General insurer · TZS · PRIMARY'),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText('Business profile')).not.toBeInTheDocument();
  expect(
    screen.queryByLabelText('Journal approval role'),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: 'Create draft book' }),
  ).toBeDisabled();

  fireEvent.click(
    screen.getByRole('button', { name: 'Advanced book options' }),
  );
  expect(screen.getByLabelText('Business profile')).toBeInTheDocument();
  expect(screen.getByLabelText('Finance preparer')).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole('button', { name: 'Use standard settings' }),
  );
  const selfReview = screen.getByRole('checkbox', {
    name: 'Allow me to prepare, review and approve this book',
  });
  expect(selfReview).not.toBeChecked();
  fireEvent.click(selfReview);

  const fill = (name: string, value: string) =>
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  fill('Appointment reference', 'Board resolution 12');
  fill('Appointment ends before', '2027-06-01');
  fill('Journal approval limit (TZS)', '1000');
  expect(
    screen.getByRole('radio', { name: 'Insurance billing and collections' }),
  ).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'Manual journals only' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create draft book' }));
  await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
  expect(created).toHaveBeenCalledWith('standard');
  expect(post).toHaveBeenCalledWith('/tenant/finance/setup/onboarding', {
    bookCode: 'PRIMARY',
    businessProfile: 'GENERAL_INSURER',
    preparerUserId: administrator,
    singleUserReview: true,
    authorityReference: 'Board resolution 12',
    validUntil: '2027-06-01',
    approvalRole: 'INSURANCE_ADMIN',
    additionalCheckerUserIds: [],
    limits: { TZS: '1000' },
  });
});
it.each([false, true])(
  'submits the first book with single-user review set to %s',
  async (singleUserReview) => {
    const administrator = uuid(19),
      preparer = uuid(20),
      created = vi.fn(),
      post = vi.spyOn(apiClient, 'post').mockResolvedValue({ data: {} });
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: {
        currency: 'TZS',
        roles: [{ name: 'REVIEWER', displayName: 'Reviewer' }],
        administratorId: administrator,
        members: singleUserReview
          ? []
          : [{ id: preparer, firstName: 'Asha', lastName: 'Moshi' }],
      },
    });
    show(<FirstFinanceBook identity={['company']} created={created} />);
    const selfReview = await screen.findByRole('checkbox', {
      name: 'Allow me to prepare, review and approve this book',
    });
    const fill = (name: string, value: string) =>
      fireEvent.change(screen.getByLabelText(name), { target: { value } });
    fill('Business profile', 'BROKER');
    if (singleUserReview) fireEvent.click(selfReview);
    else fill('Finance preparer', preparer);
    fill('Appointment reference', 'Board resolution 12');
    fill('Appointment ends before', '2027-06-01');
    fill('Journal approval role', 'REVIEWER');
    fill('Journal approval limit (TZS)', '1000');
    fireEvent.click(screen.getByRole('button', { name: /Create draft book/ }));
    await waitFor(() => expect(created).toHaveBeenCalledTimes(1));
    expect(post).toHaveBeenCalledWith(
      '/tenant/finance/setup/onboarding',
      expect.objectContaining({
        preparerUserId: singleUserReview ? administrator : preparer,
        ...(singleUserReview ? { singleUserReview: true } : {}),
        approvalRole: 'REVIEWER',
        authorityReference: 'Board resolution 12',
        limits: { TZS: '1000' },
      }),
    );
  },
);
it.each([false, true])(
  'shows both journal legs and approves the exact candidate with self-review set to %s',
  async (selfReview) => {
    const id = uuid(45),
      hash = 'a'.repeat(64),
      post = vi
        .spyOn(apiClient, 'post')
        .mockResolvedValue({ data: { journalId: uuid(46) } });
    vi.spyOn(apiClient, 'get').mockResolvedValue({
      data: [
        {
          candidateId: id,
          hash,
          maker: selfReview,
          selfReview,
          expired: false,
          decisions: 0,
          requiredCheckers: '1',
          snapshot: {
            sourceId: uuid(44),
            eventType: 'RECEIPT_POSTED',
            reference: 'RC0001',
            amount: '125.00',
            currency: 'TZS',
            transactionDate: '2026-11-24',
          },
          lines: [
            { account: '1100', role: 'CASH', debit: '125.00', credit: '0' },
            { account: '1200', role: 'AR', debit: '0', credit: '125.00' },
          ],
        },
      ],
    });
    show(<OperatingPostings scope={scope} canApprove />);
    expect(await screen.findByText('1100')).toBeInTheDocument();
    expect(screen.getByText('1200')).toBeInTheDocument();
    const approve = screen.getByRole('button', {
      name: selfReview ? 'Approve my journal' : 'Approve journal',
    });
    expect(approve).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Decision reason'), {
      target: { value: 'Verified source receipt' },
    });
    fireEvent.click(approve);
    await screen.findByText('Journal posted.');
    expect(post).toHaveBeenCalledWith(
      '/tenant/finance/foundation/operating-postings/' + id + '/approve',
      {
        scope: { legalEntityId: scope.legalEntityId, bookId: scope.bookId },
        subjectHash: hash,
        reason: 'Verified source receipt',
      },
    );
  },
);
