import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { reinsuranceApi } from '../api';
import { SettlementForm } from './SettlementForm';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('chooses the approved incoming bank method for a recovery and creates a referenced draft', async () => {
  vi.spyOn(reinsuranceApi, 'settlementOptions').mockResolvedValue({
    counterparties: [{ id: 'company-b', name: 'Reinsurer B' }],
    dimensions: [
      {
        code: 'BRANCH',
        label: 'Branch',
        required: true,
        options: [{ value: 'branch-a', label: 'Dar' }],
      },
    ],
    activeBranch: 'branch-a',
    methods: [
      { method: 'EFT', direction: 'OUTGOING', accountCode: '112002' },
      { method: 'BANK_TRANSFER', direction: 'INCOMING', accountCode: '112001' },
    ],
    currencies: ['TZS'],
    functionalCurrency: 'TZS',
  });
  const create = vi
    .spyOn(reinsuranceApi, 'createSettlement')
    .mockResolvedValue({ id: 'new', settlement_no: 'RIS-1' });
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <SettlementForm identity="company-a/finance" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText('New reinsurance settlement'));
  fireEvent.change(await screen.findByLabelText('Counterparty'), {
    target: { value: 'company-b' },
  });
  fireEvent.change(screen.getByLabelText('Settlement type'), {
    target: { value: 'CLAIM_RECOVERY' },
  });
  expect(
    (screen.getByLabelText('Cash direction') as HTMLSelectElement).value,
  ).toBe('IN');
  expect(
    (screen.getByLabelText('Payment method') as HTMLSelectElement).value,
  ).toBe('BANK_TRANSFER');
  fireEvent.change(screen.getByLabelText('Gross amount'), {
    target: { value: '1000' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Create draft' }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        request_key: expect.any(String),
        counterparty_company_id: 'company-b',
        cash_direction: 'IN',
        payment_method: 'BANK_TRANSFER',
        currency: 'TZS',
        gross_amount: '1000',
      }),
    ),
  );
  expect(await screen.findByText('Created settlement RIS-1.')).toBeTruthy();
});
