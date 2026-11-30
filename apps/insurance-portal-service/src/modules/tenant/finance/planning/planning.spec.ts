import { approvalRoles, bands } from './planning-controls';
import { figures, monthSlot } from './budget-ledger';
import { monthly } from './budget-program';
import {
  reportingPeriods,
  compareRegulatoryBasis,
} from '../../regulatory-compliance/services/regulatory-ledger-basis';
describe('Budget availability, approval boundaries and regulatory periods', () => {
  it('preserves exact amounts and treats warning thresholds as inclusive', () => {
    expect(
      figures('169000000', '126000000', '0', { warning: 80, critical: 90 }),
    ).toMatchObject({
      available: '43000000',
      utilization: '74.56',
      warning: 'NORMAL',
    });
    expect(
      figures('169000000', '130000000', '6000000', {
        warning: 80,
        critical: 90,
      }).available,
    ).toBe('33000000');
    for (const [n, state] of [
      ['79.99', 'NORMAL'],
      ['80', 'WARNING'],
      ['90', 'CRITICAL'],
      ['100.01', 'OVER'],
    ])
      expect(
        figures('100', n, '0', { warning: 80, critical: 90 }).warning,
      ).toBe(state);
    expect(monthSlot('2026-07-01', '2027-01-31')).toBe(6);
    expect(() => monthly(['123'], 2)).toThrow('twelve');
  });
  it('uses the requested approval roles at both sides of each band', () => {
    const rules = bands(
      [
        { maximum: '500000', roles: ['Supervisor'] },
        { maximum: '5000000', roles: ['Supervisor', 'Manager'] },
        { maximum: '25000000', roles: ['Manager', 'CFO'] },
        { maximum: '100000000', roles: ['Manager', 'CFO', 'GMD'] },
        { maximum: null, roles: ['CFO', 'GMD', 'Committee'] },
      ],
      2,
    );
    expect(approvalRoles(rules, '5000000')).toEqual(['Supervisor', 'Manager']);
    expect(approvalRoles(rules, '5000001')).toEqual(['Manager', 'CFO']);
    expect(approvalRoles(rules, '100000001')).toEqual([
      'CFO',
      'GMD',
      'Committee',
    ]);
    expect(() =>
      bands(
        [
          { maximum: null, roles: ['a'] },
          { maximum: '50', roles: ['c'] },
        ],
        2,
      ),
    ).toThrow();
  });
  it('distinguishes absent evidence, verified zero and independent ledger differences', () => {
    expect(compareRegulatoryBasis('0', null, '0.01').status).toBe(
      'MISSING_EVIDENCE',
    );
    expect(compareRegulatoryBasis(null, '0', '0.01').status).toBe(
      'MISSING_EVIDENCE',
    );
    expect(compareRegulatoryBasis('0', '0', '0.01').status).toBe('IN_BALANCE');
    expect(
      compareRegulatoryBasis(
        '12345678901234567890.01',
        '12345678901234467890.01',
        '0',
      ).difference,
    ).toBe('100000');
  });
  it('uses the configured financial year for each reporting frequency', () => {
    for (const [f, n] of [
      ['MONTHLY', 12],
      ['QUARTERLY', 4],
      ['SEMI_ANNUAL', 2],
      ['ANNUAL', 1],
      ['DAILY', 366],
      ['AD_HOC', 0],
    ] as const) {
      const periods = reportingPeriods(2023, f, 'Africa/Dar_es_Salaam', 7);
      expect(periods).toHaveLength(n);
      if (n) {
        expect(periods[0].start.toISODate()).toBe('2023-07-01');
        expect(periods.at(-1)?.end.toISODate()).toBe('2024-06-30');
      }
    }
  });
});
