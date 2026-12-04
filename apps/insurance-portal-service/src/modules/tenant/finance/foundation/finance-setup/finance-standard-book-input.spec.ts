import { randomUUID } from 'node:crypto';
import {
  standardBookAccounts,
  standardBookInput,
  standardCalendar,
} from './finance-standard-book-input';

const input = {
  yearEndMonth: 6,
  branchId: randomUUID(),
  legalDocuments: { LICENCE: randomUUID() },
  approvalDocument: randomUUID(),
  openingDocument: randomUUID(),
};

it('generates a fiscal calendar containing the cutover date', () => {
  const calendar = standardCalendar('2026-12-04', 6);
  expect(calendar.fiscalYearEnd).toBe('06-30');
  expect(calendar.periods).toHaveLength(12);
  expect(calendar.periods[0].from).toBe('2026-07-01');
  expect(calendar.periods.at(-1)?.to).toBe('2027-07-01');
});

it('accepts exact signed balances and requires an explicit all-zero declaration', () => {
  const balances = standardBookAccounts.map(({ code }, index) => ({
    accountCode: code,
    signedBalance: ['0.01', '-0.01'][index] ?? '0',
  }));
  expect(
    standardBookInput({ ...input, opening: { mode: 'BALANCES', balances } })
      .opening.mode,
  ).toBe('BALANCES');
  expect(() =>
    standardBookInput({
      ...input,
      opening: {
        mode: 'BALANCES',
        balances: balances.map((row) => ({ ...row, signedBalance: '0' })),
      },
    }),
  ).toThrow(/Confirm zero/);
  expect(() =>
    standardBookInput({
      ...input,
      opening: {
        mode: 'BALANCES',
        balances: [
          { ...balances[0], signedBalance: '0.02' },
          ...balances.slice(1),
        ],
      },
    }),
  ).toThrow(/must equal/);
  expect(
    standardBookInput({
      ...input,
      opening: { mode: 'ZERO', reason: 'No prior accounting balances.' },
    }).opening.mode,
  ).toBe('ZERO');
});
