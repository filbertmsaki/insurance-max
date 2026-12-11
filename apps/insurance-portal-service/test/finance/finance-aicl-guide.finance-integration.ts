import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { withFoundationDatabase } from '../support/finance-ledger-foundation-fixture';
import type {
  ChartAccountType,
  ChartRoleProposal,
} from '../../src/modules/tenant/finance/foundation/chart-of-accounts/finance-chart.types';

describe('AICL guide baseline — isolated synthetic UAT only', () => {
  it('rehearses a synthetic insurer opening across all starter chart accounts', async () => {
    const directory = join(__dirname, 'fixtures', 'synthetic-insurer-opening');
    const sample: {
      openingDate: string;
      evidenceReference: string;
      openingControlTotals: { debit: string; credit: string };
      opening: {
        accountCode: string;
        accountName: string;
        accountType: ChartAccountType;
        role: string;
        normalBalance: 'DR' | 'CR';
        signedBalance: string;
      }[];
    } = JSON.parse(readFileSync(join(directory, 'sample-pilot.json'), 'utf8'));
    const [header, ...rows] = readFileSync(
      join(directory, 'opening-balances.csv'),
      'utf8',
    )
      .trim()
      .split(/\r?\n/);
    expect(header).toBe('account_code,signed_balance');
    const balances = rows.map((row) => {
      const [accountCode, signedBalance] = row.split(',');
      return { accountCode, signedBalance };
    });
    expect(balances).toEqual(
      sample.opening.map(({ accountCode, signedBalance }) => ({
        accountCode,
        signedBalance,
      })),
    );
    const aliases: Record<string, string> = { CASH: 'BANK', LRC: 'CLEARING' };
    const roles: ChartRoleProposal[] = sample.opening.map((row) => ({
      code: aliases[row.role] ?? row.role,
      accountCode: row.accountCode,
      accountType: row.accountType,
      requiredDimensions: row.role === 'CASH' ? ['CURRENCY'] : [],
      dependencyRefs: ['DEC-05'],
    }));
    const accounts = sample.opening.map((row) => ({
      code: row.accountCode,
      name: row.accountName,
      type: row.accountType,
      normalBalance: row.normalBalance,
      posting: true,
      control: ['AR', 'TRADE_AP'].includes(row.role),
      parentCode: null,
    }));
    await withFoundationDatabase(
      async (fixture) => {
        expect(fixture.calendar.start).toBe(sample.openingDate);
        const balance = await fixture.reportLedger();
        expect(balance.rows).toHaveLength(accounts.length);
        const byCode = new Map(
          balances.map((row) => [row.accountCode, row.signedBalance]),
        );
        let debits = 0n;
        let credits = 0n;
        for (const row of balance.rows) {
          const expected = byCode.get(row.accountCode)!;
          expect(row.opening).toBe(expected + '0000000000');
          const amount = BigInt(expected.replace('.', ''));
          if (amount < 0n) credits -= amount;
          else debits += amount;
        }
        expect(debits).toBe(
          BigInt(sample.openingControlTotals.debit.replace('.', '')),
        );
        expect(credits).toBe(
          BigInt(sample.openingControlTotals.credit.replace('.', '')),
        );
        expect(credits).toBe(debits);
      },
      {
        businessDate: '2027-02-01',
        suppliedOpening: {
          accounts,
          roles,
          balances,
          reference: sample.evidenceReference,
        },
      },
    );
  }, 120000);
  it('reviews the sample opening and validates an idempotent premium collection journal', async () => {
    await withFoundationDatabase(
      async (f) => {
        const initial = await f.reportLedger();
        const openingDebits = initial.rows.reduce((sum, row) => {
          const n = BigInt(row.opening.split('.')[0]);
          return sum + (n > 0n ? n : 0n);
        }, 0n);
        const openingCredits = initial.rows.reduce((sum, row) => {
          const n = BigInt(row.opening.split('.')[0]);
          return sum + (n < 0n ? -n : 0n);
        }, 0n);
        expect(openingDebits).toBe(220000000n);
        expect(openingCredits).toBe(220000000n);
        const input = f.input();
        input.currency = 'TZS';
        input.decimalScale = 2;
        input.accountingDate = f.today;
        input.economicSourceId = 'UAT-PAY-0001';
        input.lines[0].dimensions = { CURRENCY: 'TZS' };
        input.lines[0].debit = '1000000';
        input.lines[1].credit = '1000000';
        const candidate = await f.validate(await f.prepare(input));
        const accept = () =>
          f.ledger.acceptCandidate(
            f.checker,
            f.scope,
            { ...f.ledgerInput(candidate), rateId: null, rateHash: null },
            'Synthetic UAT premium collection',
          );
        const first = await accept();
        const second = await accept();
        expect(first).toMatchObject({
          mode: 'VALIDATION',
          financialEffects: 0,
        });
        expect(second.journalId).toBe(first.journalId);
        expect(second.reused).toBe(true);
        const report = await f.reportLedger();
        expect(
          report.rows.find((row) => row.accountCode === '1000')?.debit,
        ).toBe('1000000.000000000000');
        expect(
          report.rows.find((row) => row.accountCode === '1100')?.credit,
        ).toBe('1000000.000000000000');
      },
      { guideUat: true, aiclBookCode: 'STATUTORY_TZ', aiclBasis: 'STATUTORY' },
    );
  }, 120000);
});
