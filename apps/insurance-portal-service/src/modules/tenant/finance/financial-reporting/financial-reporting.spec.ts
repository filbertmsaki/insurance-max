import { randomUUID } from 'node:crypto';
import type {
  FinancialAccount,
  FinancialLine,
  ReportPack,
  CustomDefinition,
} from '@insurance-max/contracts';
import { statements, compare, customRows } from './report-statements';
import { reportView, periodComparable, type Version } from './report-archive';
import { financialLineKey } from './report-statements';
import {
  supportingRows,
  ledgerSupport,
  supportingEvidence,
  supportingFacts,
} from './report-supporting';
import type { EntityManager } from 'typeorm';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import { cashMappingIssues, periodInput, template } from './report-validation';
import { normalizeRates, present } from './report-presentation';
import { consolidate, type GroupMember } from './report-consolidation';
import { exportReport } from './report-export';

const account = (
  account: string,
  type: string,
  section: FinancialAccount['section'],
  flow: FinancialAccount['flow'] = 'OPERATING',
): FinancialAccount => ({
  account,
  name: account,
  type,
  section,
  flow,
  category: type === 'INCOME' || type === 'EXPENSE' ? 'OPERATING' : '',
  tax: 'NONE',
});
const chart = [
  account('bank', 'ASSET', 'CASH'),
  account('ar', 'ASSET', 'ASSET'),
  account('ap', 'LIABILITY', 'LIABILITY'),
  account('capital', 'EQUITY', 'EQUITY', 'FINANCING'),
  account('retained', 'EQUITY', 'RETAINED'),
  account('sales', 'INCOME', 'OTHER_INCOME'),
  account('cost', 'EXPENSE', 'OPERATING_EXPENSE'),
];
const line = (
  journal: string,
  account: string,
  debit: string,
  credit: string,
  opening = false,
  branch = 'North',
): FinancialLine => ({
  journal,
  reference: journal,
  day: opening ? '2026-09-01' : '2026-09-30',
  account,
  debit,
  credit,
  dimensions: { BRANCH: branch },
  opening,
});
function pack(
  currency: string,
  lines: FinancialLine[],
  accounts = chart,
): ReportPack {
  return {
    currency,
    from: '2026-09-01',
    to: '2026-09-30',
    basis: 'Fixture',
    mappingId: randomUUID(),
    evidence: randomUUID(),
    lines,
    accounts,
    notes: [],
    ...statements(accounts, lines, []),
  };
}
const result = (p: ReportPack, section: string, key: string) =>
  p.tables[section].find((r) => r.key === key)!.amount;
const parent = {
  id: randomUUID(),
  entity: randomUUID(),
  pack: pack('TZS', [
    line('sale', 'ar', '100', '0'),
    line('sale', 'sales', '0', '100'),
  ]),
};
const member = {
  id: randomUUID(),
  entity: randomUUID(),
  pack: pack('USD', [
    line('open', 'bank', '20', '0', true),
    line('open', 'capital', '0', '20', true),
    line('bill', 'cost', '50', '0'),
    line('bill', 'ap', '0', '50'),
  ]),
};
const spec = (
  id: string,
  label: string,
  rate: string,
  ownership = '100',
): GroupMember => ({
  reportId: id,
  label,
  openingRate: rate,
  closingRate: rate,
  averageRate: rate,
  equityRate: rate,
  ownership,
  rateEvidence: 'Board-approved exchange rates',
  accountMap: {},
});
const pair = {
  leftReport: parent.id,
  leftAccount: 'ar',
  rightReport: member.id,
  rightAccount: 'ap',
  reason: 'Matched intercompany invoice',
};
const group = {
  name: 'Consolidation',
  members: [
    spec(parent.id, 'Parent', '1'),
    spec(member.id, 'Subsidiary', '2', '80'),
  ],
  eliminations: [pair],
  notes: [],
};
describe('FIN-07 financial statements', () => {
  it('checks the cash register even if a misclassified bank account produces a balanced empty cash flow', () => {
    const misclassified = chart.map((a) =>
      a.account === 'bank' ? { ...a, section: 'ASSET' as const } : a,
    );
    const p = pack(
      'TZS',
      [
        line('receipt', 'bank', '25000', '0'),
        line('receipt', 'sales', '0', '25000'),
      ],
      misclassified,
    );
    expect(result(p, 'cash', 'CLOSING_CASH')).toBe('0');
    expect(cashMappingIssues(misclassified, new Set(['bank']))).toHaveLength(1);
    expect(cashMappingIssues(chart, new Set(['bank']))).toEqual([]);
  });
  it('labels unbalanced department extracts and excludes journals from other departments', async () => {
    const lines = [
      {
        ...line('sale', 'bank', '25000', '0'),
        dimensions: { DEPARTMENT: 'Treasury' },
      },
      {
        ...line('sale', 'sales', '0', '25000'),
        dimensions: { DEPARTMENT: 'Sales' },
      },
    ];
    const p = pack('TZS', lines);
    const v = {
      id: randomUUID(),
      state: 'APPROVED',
      kind: 'PACK',
      payload: { pack: p },
    } as Version;
    const scope = { dimension: 'DEPARTMENT' as const, values: ['Treasury'] };
    const cash = await reportView({} as EntityManager, v, 'cash', scope),
      pos = await reportView({} as EntityManager, v, 'position', scope);
    expect(result(p, 'cash', 'CASH_DIFFERENCE')).toBe('0');
    expect(
      cash.tables.cash.find((r) => r.key === 'CASH_DIFFERENCE')?.amount,
    ).toBe('-25000');
    expect(
      pos.tables.position.find((r) => r.key === 'POSITION_DIFFERENCE')?.amount,
    ).toBe('25000');
    expect(cash.status).toBe('UNRECONCILED EXTRACT');
    expect(pos.issues.join(' ')).toContain('only part');
    const complete = await reportView({} as EntityManager, v, 'cash', {
      dimension: 'DEPARTMENT',
      values: ['Treasury', 'Sales'],
    });
    expect(complete.status).toBe('MANAGEMENT EXTRACT');
    expect(complete.issues).toEqual([]);
    const next = {
      ...pack('TZS', []),
      from: '2026-10-01',
      to: '2026-10-31',
      comparisonId: v.id,
    };
    const archive = {
      query: jest.fn().mockResolvedValue([v]),
    } as unknown as EntityManager;
    const comparison = await reportView(
      archive,
      { ...v, id: randomUUID(), payload: { pack: next } },
      'comparative',
      scope,
    );
    expect(comparison.status).toBe('UNRECONCILED EXTRACT');
    expect(comparison.issues.join(' ')).toContain(
      'Comparative period 2026-09-01 to 2026-09-30',
    );
  });
  it('carries each equity component and cumulative translation reserve into the next month at its approved amount', () => {
    const lines = [
      line('capital', 'bank', '50', '0', true),
      line('capital', 'capital', '0', '50', true),
      line('sale', 'bank', '100', '0'),
      line('sale', 'sales', '0', '100'),
    ];
    const first = pack('USD', lines),
      second = pack(
        'USD',
        lines.map((l) => ({ ...l, opening: true })),
      );
    const settings = {
      currency: 'TZS',
      openingRate: '2500',
      averageRate: '2500',
      closingRate: '2500',
      equityRate: '2000',
      rateEvidence: 'Reviewed',
    };
    const prior = present(first, normalizeRates(settings, first, ['TZS']), 2);
    const next = present(
      second,
      normalizeRates(
        { ...settings, averageRate: '3000', closingRate: '2600' },
        second,
        ['TZS'],
      ),
      2,
      prior.translationSources,
    );
    for (const key of ['PROFIT', 'OCI', 'TOTAL_EQUITY'])
      expect(next.tables.equity.find((r) => r.key === key)?.opening).toBe(
        result(prior, 'equity', key),
      );
    expect(next.tables.equity.find((r) => r.key === 'PROFIT')?.opening).toBe(
      '250000',
    );
    expect(result(next, 'profit', 'PROFIT')).toBe('0');
    expect(result(next, 'cash', 'EXCHANGE')).toBe('15000');
    expect(next.issues).toEqual([]);
  });
  it('allocates one intercompany control to several members and blocks any remaining balance', () => {
    const company = {
      ...parent,
      pack: pack('TZS', [
        line('sale', 'ar', '150000', '0'),
        line('sale', 'sales', '0', '150000'),
      ]),
    };
    const child = (total: string) => ({
      id: randomUUID(),
      entity: randomUUID(),
      pack: pack('TZS', [
        line('bill', 'ap', '0', total),
        line('bill', 'cost', total, '0'),
      ]),
    });
    const a = child('100000'),
      b = child('50000'),
      members = [company, a, b];
    const input = {
      ...group,
      members: members.map((m) => spec(m.id, m.id, '1')),
      eliminations: [a, b].map((m) => ({
        ...pair,
        leftReport: company.id,
        rightReport: m.id,
      })),
    };
    const g = consolidate(input, members, company, 2);
    expect(g.issues).toEqual([]);
    expect(result(g, 'trial', 'ar')).toBe('0');
    expect(result(g, 'trial', 'ap')).toBe('0');
    expect(
      consolidate(
        { ...input, eliminations: input.eliminations.slice(0, 1) },
        members,
        company,
        2,
      ).issues.join(' '),
    ).toContain('50000');
    expect(() =>
      consolidate(
        {
          ...input,
          eliminations: [input.eliminations[0], input.eliminations[0]],
        },
        members,
        company,
        2,
      ),
    ).toThrow();
  });
  it('matches note comparatives by title and traces only the included debit or credit legs through a formula', () => {
    const a = pack('TZS', [
      line('receipt', 'bank', '25000', '0'),
      line('receipt', 'sales', '0', '25000'),
      line('payment', 'bank', '0', '5000'),
      line('payment', 'cost', '5000', '0'),
    ]);
    const d: CustomDefinition = {
      name: 'Cash received',
      groupBy: '',
      filters: {},
      columns: ['amount'],
      rows: [
        {
          key: 'received',
          label: 'Cash debit',
          measure: 'DEBIT',
          sign: 1,
          accounts: ['bank'],
          terms: [],
        },
        {
          key: 'total',
          label: 'Total',
          measure: 'NET',
          sign: 1,
          accounts: [],
          terms: [{ row: 'received', weight: '1' }],
        },
      ],
    };
    for (const r of customRows(d, a)) {
      expect(r.amount).toBe('25000');
      expect(r.drillLines).toEqual([financialLineKey(a.lines[0])]);
    }
    const notes = {
      notes: [
        { key: '1', label: 'Tax', amount: '90' },
        { key: '2', label: 'Claims', amount: '200' },
      ],
    };
    compare(notes, {
      notes: [
        { key: '1', label: 'Claims', amount: '150' },
        { key: '2', label: 'Tax', amount: '70' },
      ],
    });
    expect(notes.notes).toMatchObject([
      { previous: '70', variance: '20' },
      { previous: '150', variance: '50' },
    ]);
    expect(
      periodComparable(
        { from: '2026-02-01', to: '2026-02-28' },
        { from: '2025-01-01', to: '2025-01-31' },
      ),
    ).toBe(true);
    expect(
      periodComparable(
        { from: '2026-02-01', to: '2026-02-28' },
        { from: '2025-01-01', to: '2025-12-31' },
      ),
    ).toBe(false);
  });
  it('calculates attributed supporting schedules including previous activity, and presents source and reporting currency together', () => {
    const f = {
      section: 'receivables' as const,
      day: '2026-09-01',
      currency: 'USD',
      party: 'P',
      label: 'Company',
      item: 'I',
      reference: 'I',
      kind: 'INVOICE',
      amount: '100',
      itemDelta: '100',
      due: '2026-08-01',
      dimensions: { BRANCH: 'North' },
      journals: ['bill'],
    };
    const rows = supportingRows(
      'receivables',
      [
        { ...f, day: '2026-08-01' },
        { ...f, amount: '-20', itemDelta: '-20', journals: ['receipt'] },
      ],
      '2026-09-01',
      '2026-09-30',
    );
    expect(rows.find((r) => r.key.startsWith('balance/'))).toMatchObject({
      opening: '100',
      amount: '80',
      movement: '-20',
      journals: ['bill', 'receipt'],
    });
    const p = pack('USD', []);
    p.tables.receivables = rows;
    const s = normalizeRates(
      {
        currency: 'TZS',
        openingRate: '2400',
        closingRate: '2500',
        averageRate: '2450',
        equityRate: '2400',
        rateEvidence: 'Approved',
      },
      p,
      ['TZS'],
    );
    const out = present(p, s, 2);
    expect(
      out.tables.receivables.find((r) => r.key.startsWith('balance/')),
    ).toMatchObject({
      amount: '80',
      currency: 'USD',
      reportingAmount: '200000',
      reportingCurrency: 'TZS',
    });
    expect(
      ledgerSupport(
        'payables',
        [{ ...chart[2], supporting: 'payables' }],
        [line('secondary bill', 'ap', '0', '500')],
        'TZS',
      )[0],
    ).toMatchObject({ opening: '0', amount: '500' });
  });
  it('retains entity-specific supporting rates on filtered consolidated statements and ties drill-downs to source IDs', async () => {
    const f = {
      section: 'receivables' as const,
      source: 'A',
      day: '2026-09-12',
      currency: 'EUR',
      party: 'P',
      label: 'Customer',
      item: 'I',
      reference: 'Invoice 1',
      kind: 'INVOICE',
      amount: '10',
      dimensions: { BRANCH: 'North' },
      journals: ['sale'],
    };
    const a = {
      ...parent,
      pack: {
        ...parent.pack,
        supportingFacts: [f],
        supportingRates: { EUR: '3000' },
      },
    };
    const b = {
      ...member,
      pack: {
        ...member.pack,
        supportingFacts: [{ ...f, source: 'B', journals: ['bill'] }],
        supportingRates: { EUR: '1.1' },
      },
    };
    const sourceJournals = supportingEvidence([
      ...a.pack.supportingFacts,
      ...b.pack.supportingFacts,
    ]);
    expect(sourceJournals('receivables', 'EUR', 'source', 'A')).toEqual([
      'sale',
    ]);
    expect(sourceJournals('receivables', 'EUR', 'source', 'B')).toEqual([
      'bill',
    ]);
    const g = consolidate(group, [a, b], a, 2);
    const v = {
      id: randomUUID(),
      state: 'APPROVED',
      kind: 'GROUP',
      payload: { pack: g },
    } as Version;
    const scoped = await reportView(
      {} as EntityManager,
      v,
      'receivables',
      null,
      undefined,
      'BRANCH',
      'North',
    );
    const balances = scoped.tables.receivables.filter((r) =>
      r.key.startsWith('balance/'),
    );
    expect(balances.map((r) => r.reportingAmount).sort()).toEqual([
      '22',
      '30000',
    ]);
    expect(
      balances.every(
        (r) => r.currency === 'EUR' && r.reportingCurrency === 'TZS',
      ),
    ).toBe(true);
  });
  it('selects supporting documents from the chosen book and follows journal evidence for cross-book postings', async () => {
    const primary = randomUUID(),
      secondary = randomUUID(),
      company = randomUUID();
    const first = {
      source: randomUUID(),
      owner: primary,
      section: 'payables',
      kind: 'INVOICE',
      party: 'SUP-1',
      item: 'bill-1',
      day: '2026-11-15',
      reference: 'INV-01',
      currency: 'TZS',
      amount: '500',
      dimensions: {},
    };
    const other = {
      ...first,
      source: randomUUID(),
      item: 'bill-2',
      owner: secondary,
    };
    const unrelated = { ...first, source: randomUUID(), item: 'bill-3' };
    const journal = {
      ...line('secondary payment', 'ap', '0', '500'),
      sourceId: first.source,
    };
    const m = {
      query: jest
        .fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([first, other, unrelated])
        .mockResolvedValueOnce([]),
    } as unknown as EntityManager;
    const b = {
      company_id: company,
      book_id: secondary,
      book_role: 'SECONDARY',
      timezone: 'Africa/Dar_es_Salaam',
    } as ActivePostingBook;
    const result = await supportingFacts(
      m,
      b,
      '2026-11-30',
      [journal],
      randomUUID(),
    );
    expect(result.map((r) => r.item)).toEqual(['bill-1', 'bill-2']);
    expect(result[0]).toMatchObject({
      journals: [journal.journal],
      dimensions: { BRANCH: 'North' },
    });
  });
  it('ties translated cash, OCI, equity and profit with differing opening, average and closing rates', () => {
    const p = pack('USD', [
      line('open', 'bank', '100', '0', true),
      line('open', 'capital', '0', '100', true),
      line('sale', 'bank', '20', '0'),
      line('sale', 'sales', '0', '20'),
    ]);
    const spec = {
      currency: 'TZS',
      openingRate: '2',
      closingRate: '3',
      averageRate: '2.5',
      equityRate: '2',
      rateEvidence: 'Approved rate evidence',
    };
    const t = present(p, normalizeRates(spec, p, ['TZS']), 2);
    expect(t.issues).toEqual([]);
    expect([
      result(t, 'cash', 'OPENING_CASH'),
      result(t, 'cash', 'OPERATING'),
      result(t, 'cash', 'EXCHANGE'),
      result(t, 'cash', 'CLOSING_CASH'),
    ]).toEqual(['200', '50', '110', '360']);
    expect([
      result(t, 'profit', 'PROFIT'),
      result(t, 'profit', 'OCI'),
      result(t, 'equity', 'TOTAL_EQUITY'),
      result(t, 'position', 'POSITION_DIFFERENCE'),
    ]).toEqual(['50', '110', '360', '0']);
    expect(t.lines.find((l) => l.journal === 'sale')?.dimensions.BRANCH).toBe(
      'North',
    );
    expect(() =>
      normalizeRates({ ...spec, closingRate: '-1' }, p, ['TZS']),
    ).toThrow();
    expect(() => normalizeRates(spec, p, [])).toThrow();
  });
  it('matches reciprocal balances in group currency and attributes the subsidiary loss to minority owners', () => {
    const g = consolidate(group, [parent, member], parent, 2);
    expect(g.issues).toEqual([]);
    expect([
      result(g, 'trial', 'ar'),
      result(g, 'trial', 'ap'),
      result(g, 'position', 'POSITION_DIFFERENCE'),
      result(g, 'cash', 'CASH_DIFFERENCE'),
    ]).toEqual(['0', '0', '0', '0']);
    expect([
      result(g, 'profit', 'PROFIT'),
      result(g, 'profit', 'NCI_PROFIT'),
      result(g, 'profit', 'PARENT_PROFIT'),
    ]).toEqual(['0', '-20', '20']);
    expect(g.lines.some((l) => l.journal === member.id + '/bill')).toBe(true);
  });
  it('exposes unmatched and unpaired intercompany balances and rejects incompatible eliminations', () => {
    const g = consolidate(
      {
        ...group,
        members: [group.members[0], spec(member.id, 'Subsidiary', '3')],
      },
      [parent, member],
      parent,
      2,
    );
    expect(g.issues.join(' ')).toContain('Unmatched');
    const flagged = {
      ...parent,
      pack: {
        ...parent.pack,
        accounts: chart.map((a) => ({
          ...a,
          intercompany: a.account === 'ar',
        })),
      },
    };
    expect(
      consolidate(
        { ...group, eliminations: [] },
        [flagged, member],
        flagged,
        2,
      ).issues.join(' '),
    ).toContain('Match the intercompany');
    expect(() =>
      consolidate(
        { ...group, eliminations: [{ ...pair, rightAccount: 'capital' }] },
        [parent, member],
        parent,
        2,
      ),
    ).toThrow();
  });
  it('posts balanced opening and period consolidation-only adjustments, with explicit cash classifications', () => {
    const allocation = {
      reference: 'Investment adjustment',
      reason: 'Approved consolidation workpaper',
      opening: true,
      lines: [
        { account: 'capital', debit: '16', credit: '0' },
        { account: 'retained', debit: '0', credit: '16' },
      ],
    };
    const finance = {
      reference: 'Cash adjustment',
      reason: 'Reviewed group cash adjustment',
      opening: false,
      lines: [
        { account: 'bank', debit: '5', credit: '0' },
        { account: 'capital', debit: '0', credit: '5' },
      ],
      cash: { operating: '0', investing: '0', financing: '5', exchange: '0' },
    };
    const g = consolidate(
      { ...group, adjustments: [allocation, finance] },
      [parent, member],
      parent,
      2,
    );
    expect(g.issues).toEqual([]);
    expect(result(g, 'cash', 'FINANCING')).toBe('5');
    expect(() =>
      consolidate(
        { ...group, adjustments: [{ ...finance, cash: undefined }] },
        [parent, member],
        parent,
        2,
      ),
    ).toThrow();
    expect(() =>
      consolidate(
        {
          ...group,
          adjustments: [{ ...allocation, lines: allocation.lines.slice(0, 1) }],
        },
        [parent, member],
        parent,
        2,
      ),
    ).toThrow();
  });
  it('uses independently selected balance-sheet comparatives, including a disappearing account', () => {
    const a = pack('TZS', parent.pack.lines),
      earlier = pack('TZS', member.pack.lines),
      position = pack('TZS', []);
    position.tables.position.push({
      key: 'OLD',
      label: 'Prior equity reserve',
      amount: '12',
    });
    compare(a.tables, earlier.tables, position.tables);
    expect(a.tables.position.find((r) => r.key === 'OLD')).toMatchObject({
      amount: '0',
      previous: '12',
      variance: '-12',
    });
    expect(a.tables.profit.find((r) => r.key === 'PROFIT')).toMatchObject({
      amount: '100',
      previous: '-50',
      variance: '150',
    });
  });
  it('validates custom formulas and calendar dates, preserves exact decimals and dynamic note measurements', () => {
    const definition: CustomDefinition = {
      name: 'Income',
      groupBy: 'BRANCH',
      filters: {},
      columns: ['amount'],
      rows: [
        {
          key: 'income',
          label: 'Sales',
          accounts: ['sales'],
          terms: [],
          sign: -1,
          measure: 'NET',
        },
        {
          key: 'weighted',
          label: 'Weighted',
          accounts: [],
          terms: [{ row: 'income', weight: '0.125' }],
          measure: 'NET',
          sign: 1,
        },
      ],
    };
    const rows = customRows(template(definition, chart), parent.pack);
    expect(rows.find((r) => r.key === 'North/weighted')?.amount).toBe('12.5');
    expect(() =>
      template(
        { ...definition, rows: [definition.rows[1], definition.rows[0]] },
        chart,
      ),
    ).toThrow();
    expect(() =>
      periodInput(
        {
          from: '2026-02-29',
          to: '2026-03-31',
          comparisonReason: 'Opening',
          notes: [],
        },
        chart,
      ),
    ).toThrow();
    const s = statements(
      chart,
      [
        line('old', 'sales', '0', '20', true),
        line('current', 'sales', '0', '5'),
      ],
      [
        {
          title: 'Sales',
          accounts: ['sales'],
          text: 'Period change',
          measure: 'MOVEMENT',
          sign: -1,
        },
      ],
    );
    expect(s.tables.notes[0].amount).toBe('5');
  });
  it('requires evidence for offsetting operating and investing cash movements in the same journal', () => {
    const accounts = chart.map((a) =>
      a.account === 'ar' ? { ...a, flow: 'INVESTING' as const } : a,
    );
    const lines = [
      line('compound', 'bank', '100', '0'),
      line('compound', 'sales', '0', '100'),
      line('compound', 'ar', '100', '0'),
      line('compound', 'bank', '0', '100'),
    ];
    expect(statements(accounts, lines, []).issues.join(' ')).toContain(
      'Classify',
    );
    const checked = statements(
      accounts,
      lines,
      [],
      [
        {
          journal: 'compound',
          operating: '100',
          investing: '-100',
          financing: '0',
          exchange: '0',
          reason: 'Classified receipts and investments',
        },
      ],
    );
    expect(checked.issues).toEqual([]);
    expect(checked.tables.cash.find((r) => r.key === 'OPERATING')?.amount).toBe(
      '100',
    );
    expect(checked.tables.cash.find((r) => r.key === 'INVESTING')?.amount).toBe(
      '-100',
    );
  });
  it('keeps formula-like text inert in CSV while retaining signed amounts', async () => {
    const art = await exportReport(
      {
        ...parent.pack,
        name: 'Example',
        version: 1,
        status: 'APPROVED',
        tables: {
          notes: [{ key: 'n', label: '=1+1', amount: '-12.50', detail: 'a,b' }],
        },
      },
      'CSV',
    );
    expect(art.bytes.toString()).toContain(`"'=1+1","-12.50","a,b"`);
  });
});
