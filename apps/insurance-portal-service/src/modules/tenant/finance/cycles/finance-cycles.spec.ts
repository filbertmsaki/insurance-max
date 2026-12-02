import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { insurancePlan } from './insurance-accounting';
import type { Work } from './cycle-types';
import Decimal from 'decimal.js';
import { calculateTax, statutoryPlan } from './statutory';
import { FiscalDeliveryService } from './fiscal-delivery';
import { verifyMemoLinks } from '../accounting/general-ledger/finance-ifrs-premiums';

describe('Insurance and statutory transaction controls', () => {
  it.each([
    ['PERCENT', 'EXCLUSIVE', 'HALF_UP', '100.05', '10', '10.01'],
    ['PERCENT', 'EXCLUSIVE', 'HALF_EVEN', '100.05', '10', '10'],
    ['PERCENT', 'INCLUSIVE', 'HALF_UP', '118', '18', '18'],
    ['FIXED', 'EXCLUSIVE', 'DOWN', '1', '2.555', '2.55'],
    ['EXEMPT', 'EXCLUSIVE', 'DOWN', '100', '0', '0'],
  ])(
    'computes %s on %s using %s',
    (method, basis, rounding, base, rate, expected) => {
      expect(
        calculateTax(
          new Decimal(base),
          { method, basis, rounding, rate },
          2,
        ).toFixed(),
      ).toBe(expected);
    },
  );
  it.each(['DEBT', 'EQUITY'])(
    'accounts for a partial FVOCI %s disposal using the approved reserve',
    async (instrumentType) => {
      const policy = randomUUID(),
        lot = randomUUID(),
        bank = randomUUID(),
        dimensions = { BRANCH: 'DAR' };
      const w = {
        f: { policy, origin: lot, bank, quantity: '5', amount: '625' },
        v: {
          kind: 'INVESTMENT_SELL',
          day: '2026-11-30',
          currency: 'TZS',
          dimensions,
        },
        id: randomUUID(),
        scale: 2,
        b: { book_id: randomUUID() },
        m: {
          query: async (sql: string, params: unknown[]) => {
            if (sql.includes('kind=ANY'))
              return params[1] === policy
                ? [{ currency: 'TZS', data: { roles: {} } }]
                : [
                    {
                      id: lot,
                      currency: 'TZS',
                      amount: '1000',
                      data: {
                        quantity: '10',
                        classification: 'FVOCI',
                        instrumentType,
                        asset: 'INVESTMENT',
                        reserve: 'OCI',
                        retained: 'RETAINED',
                        gain: 'GAIN',
                        loss: 'LOSS',
                      },
                    },
                  ];
            if (sql.includes('FROM finance_cb_accounts'))
              return [
                { id: bank, role: 'BANK', branch: 'DAR', currency: 'TZS' },
              ];
            if (sql.includes('coalesce(sum'))
              return [{ delta: '200', sold: '0', reserve: '200' }];
            return [];
          },
        },
      } as unknown as Work;
      const result = await insurancePlan(w);
      expect(result!.data).toMatchObject({
        sold: '5',
        change: '-600',
        reserveChange: '-100',
      });
      const amounts = (side: 'debit' | 'credit') =>
        result!.lines.reduce((sum, l) => sum.plus(l[side]), new Decimal(0));
      expect(amounts('debit').equals(amounts('credit'))).toBe(true);
      expect(result!.lines).toContainEqual(
        expect.objectContaining({
          role: instrumentType === 'EQUITY' ? 'RETAINED' : 'GAIN',
          credit: instrumentType === 'EQUITY' ? '125' : '100',
        }),
      );
    },
  );
  it.each([
    ['1000', '60', 'TAX_COST'],
    ['100', '30', 'TAX_DUE'],
  ])(
    'posts only the change in cumulative income tax on profit %s',
    async (profit, expected, debitRole) => {
      const expense = 'TAX_COST',
        due = 'TAX_DUE';
      const w = {
        id: randomUUID(),
        scale: 2,
        b: {
          company_id: randomUUID(),
          book_id: randomUUID(),
          context: { functionalCurrency: 'TZS' },
        },
        v: {
          kind: 'TAX_ASSESS',
          currency: 'TZS',
          day: '2026-12-31',
          dimensions: {},
        },
        f: {
          code: 'CIT',
          sourceType: 'TAXABLE_PROFIT',
          direction: 'OUTPUT',
          transaction: 'PROFIT',
          from: '2026-01-01',
          mode: 'ACCRUE',
        },
        m: {
          query: async (sql: string, args: unknown[]) => {
            if (sql.includes('SELECT id,definition,version'))
              return [
                {
                  id: 'rate',
                  version: 1,
                  definition: {
                    applies: 'PROFIT',
                    family: 'INCOME_TAX',
                    method: 'PERCENT',
                    basis: 'PROFIT',
                    rate: '10',
                    rounding: 'HALF_UP',
                    recoverable: '0',
                    roles: { expense, payable: due, receivable: 'TAX_ASSET' },
                  },
                },
              ];
            if (sql.includes('FROM companies'))
              return [{ tin: 'TEST-TAXPAYER' }];
            if (sql.includes('finance_configuration_releases'))
              return [
                {
                  payload: {
                    proposal: {
                      roles: [{ code: expense, accountCode: '710000' }],
                      accounts: [
                        { code: '410000', type: 'INCOME', posting: true },
                        { code: '710000', type: 'EXPENSE', posting: true },
                      ],
                    },
                  },
                },
              ];
            if (sql.includes('SELECT DISTINCT definition'))
              return [{ expense }];
            if (sql.includes('functional_credit-l.functional_debit')) {
              expect(args[3]).toEqual(['410000', '710000']);
              expect(args[4]).toEqual(['710000']);
              return [{ profit }];
            }
            if (sql.includes("data->>'sourceType'='TAXABLE_PROFIT'"))
              return [
                {
                  id: 'interim',
                  day: '2026-06-30',
                  data: { source: '2026-01-01/2026-06-30' },
                  amount: '40',
                  state: 'POSTED',
                  financial: true,
                },
              ];
            throw Error('Unexpected assessment query');
          },
        },
      } as unknown as Work;
      const plan = await statutoryPlan(w);
      expect(plan!.amount).toBe(expected);
      expect(plan!.data.coveredAssessments).toEqual(['interim']);
      expect(plan!.lines).toContainEqual(
        expect.objectContaining({
          role: debitRole,
          debit: expected,
          credit: '0',
        }),
      );
    },
  );
  it('rejects an actuarial delivery whose signed source hash changed', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([{ id: 'input', digest: 'changed' }]),
    };
    await expect(
      verifyMemoLinks(manager as any, 'book', {
        schema: 'FINANCE_IFRS17_MOVEMENT_V2',
        sources: [{ id: 'input', hash: 'approved' }],
        memoranda: [],
      } as any),
    ).rejects.toThrow('unchanged');
  });
  it.each(['legacy provider', 'approved book channel'] as const)(
    'retries the same document through the %s after an outage and verifies its signed acknowledgement',
    async (provider) => {
      const registered = provider === 'approved book channel';
      const alias = 'FISCAL_CYCLES_TEST';
      const prefix = registered
        ? `FINANCE_CONNECTOR_${alias}_`
        : 'FINANCE_FISCAL_PROVIDER_';
      const keys = [
        prefix + 'URL',
        prefix + 'SECRET',
        ...(registered ? [prefix + 'COMPANY'] : []),
      ];
      const original = new Map(keys.map((key) => [key, process.env[key]]));
      const fetchOriginal = global.fetch;
      let channelState = 'SUSPENDED';
      const secret = randomBytes(32).toString('base64url'),
        row = {
          id: 'document-1',
          company_id: randomUUID(),
          mode: 'PROVIDER',
          digest: 'source-hash',
          payload: { total: '1000' },
          state: 'QUEUED',
          acknowledgement: null as any,
        };
      const m = {
        query: jest.fn(async (sql: string, args: any[]) => {
          if (sql.includes('FROM finance_exchange_channels'))
            return registered ? [{ alias, state: channelState }] : [];
          if (sql.startsWith('SELECT f.* FROM finance_fiscal_deliveries'))
            return [row];
          if (sql.includes("SET state='FAILED'")) row.state = 'FAILED';
          if (sql.includes("SET state='ACCEPTED'")) {
            row.state = 'ACCEPTED';
            row.acknowledgement = args[2];
          }
          return [];
        }),
      };
      try {
        const url = registered
          ? 'https://company.invalid/fiscal'
          : 'https://legacy.invalid/fiscal';
        process.env[prefix + 'URL'] = url;
        process.env[prefix + 'SECRET'] = secret;
        if (registered) process.env[prefix + 'COMPANY'] = row.company_id;
        const acknowledgement = (code?: string) => {
          const raw = JSON.stringify({
            id: row.id,
            digest: row.digest,
            channel: 'PROVIDER',
            code,
          });
          return new Response(raw, {
            headers: {
              'X-Response-Signature': createHmac('sha256', secret)
                .update(raw)
                .digest('hex'),
            },
          });
        };
        const stub = jest
          .fn()
          .mockRejectedValueOnce(new Error('test outage'))
          .mockResolvedValueOnce(acknowledgement())
          .mockResolvedValueOnce(acknowledgement('PROVIDER-1'));
        global.fetch = stub;
        const fiscal = new FiscalDeliveryService({} as any);
        if (registered) {
          expect(await fiscal.deliver(m as any, 'book', row.id)).toMatchObject({
            state: 'FAILED',
          });
          expect(stub).not.toHaveBeenCalled();
          channelState = 'ACTIVE';
        }
        expect(await fiscal.deliver(m as any, 'book', row.id)).toMatchObject({
          state: 'FAILED',
          message: 'test outage',
        });
        expect(await fiscal.deliver(m as any, 'book', row.id)).toMatchObject({
          state: 'FAILED',
          message:
            'Fiscal acknowledgement differs from the submitted document.',
        });
        expect(await fiscal.deliver(m as any, 'book', row.id)).toMatchObject({
          code: 'PROVIDER-1',
        });
        expect(await fiscal.deliver(m as any, 'book', row.id)).toMatchObject({
          code: 'PROVIDER-1',
        });
        expect(stub).toHaveBeenCalledTimes(3);
        expect(stub.mock.calls.map((call) => call[0])).toEqual([url, url, url]);
        expect(
          stub.mock.calls.map((call) => call[1].headers['Idempotency-Key']),
        ).toEqual([row.id, row.id, row.id]);
      } finally {
        global.fetch = fetchOriginal;
        for (const [key, value] of original) {
          if (value === undefined) delete process.env[key];
          else process.env[key] = value;
        }
      }
    },
  );
});
