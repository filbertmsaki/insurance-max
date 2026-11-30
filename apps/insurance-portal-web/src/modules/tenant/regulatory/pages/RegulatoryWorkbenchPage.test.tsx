import { afterEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { RegulatoryWorkbenchPage } from './RegulatoryWorkbenchPage';
import { regulatoryApi, type RegulatoryReturnRecord } from '../api';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('records a later acknowledgment on the submitted return and refreshes the calendar', async () => {
  const page = <T,>(data: T[]) => ({
    data,
    pagination: {
      page: 1,
      limit: 20,
      total: data.length,
      totalPages: 1,
      hasNextPage: false,
      hasPreviousPage: false,
    },
  });
  const record: RegulatoryReturnRecord = {
    id: 'return-1',
    return_no: 'RET-001',
    version_number: 1,
    status: 'SUBMITTED',
    period_start: '2026-11-01',
    period_end: '2026-11-30',
    reconciliation_status: 'IN_BALANCE',
    read_only: true,
    versions: [],
    submissions: [
      {
        id: 'filing-1',
        submission_no: 'SUB-001',
        submission_channel: 'PORTAL',
        status: 'SUBMITTED',
        submitted_at: '2026-11-30',
      },
    ],
  };
  const calendar = vi
    .spyOn(regulatoryApi, 'listCalendarPage')
    .mockResolvedValue(page([]));
  vi.spyOn(regulatoryApi, 'listReturnsPage').mockImplementation(async () =>
    page([record]),
  );
  vi.spyOn(regulatoryApi, 'listLevyAssessmentsPage').mockResolvedValue(
    page([]),
  );
  vi.spyOn(regulatoryApi, 'getAuthorities').mockResolvedValue([]);
  vi.spyOn(regulatoryApi, 'getRegulatoryReturn').mockImplementation(
    async () => ({
      ...record,
      submissions: record.submissions.map((s) => ({ ...s })),
    }),
  );
  const send = vi
    .spyOn(regulatoryApi, 'acknowledgeSubmission')
    .mockImplementation(async (_id, _filing, reference) => {
      record.status = 'ACKNOWLEDGED';
      record.submissions[0] = {
        ...record.submissions[0],
        status: 'ACKNOWLEDGED',
        ...(typeof reference === 'string'
          ? { acknowledgement_reference: reference }
          : reference),
      };
      return {};
    });
  render(
    <MemoryRouter>
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        <RegulatoryWorkbenchPage />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  const nextYear = new Date().getFullYear() + 1;
  const generate = vi
    .spyOn(regulatoryApi, 'generateRegulatoryCalendar')
    .mockResolvedValue({});
  const yearInput = screen.getByLabelText('Calendar year');
  fireEvent.change(yearInput, { target: { value: '' } });
  const generateButton = screen.getByRole('button', {
    name: 'Generate calendar',
  });
  expect(generateButton).toBeDisabled();
  fireEvent.change(yearInput, { target: { value: String(nextYear) } });
  fireEvent.click(generateButton);
  expect(
    await screen.findByText('Calendar for ' + nextYear + ' is ready.'),
  ).toBeVisible();
  expect(generate).toHaveBeenCalledWith(nextYear);
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Returns' }), {
    button: 0,
  });
  const input = await screen.findByLabelText(
    'Regulator acknowledgment reference',
  );
  const button = screen.getByRole('button', {
    name: 'Record later acknowledgment',
  });
  expect(button).toBeDisabled();
  fireEvent.change(input, { target: { value: ' ACK-2026-17 ' } });
  fireEvent.click(button);
  expect(
    await screen.findByText('Regulator acknowledgment ACK-2026-17'),
  ).toBeVisible();
  expect(send).toHaveBeenCalledWith(
    'return-1',
    'filing-1',
    expect.objectContaining({ acknowledgement_reference: 'ACK-2026-17' }),
  );
  expect(
    screen.queryByRole('button', { name: 'Record later acknowledgment' }),
  ).toBeNull();
  await waitFor(() => expect(calendar.mock.calls.length).toBeGreaterThan(1));
});
