import {
  REPORT_CLASSES,
  REPORT_DIMENSIONS,
  type FinancialAccount,
  type FinancialLine,
  type PeriodRequest,
  type ReportPack,
  type ReportRow,
  type ReportTables,
  type ReportDimension,
  type CustomDefinition,
} from '@insurance-max/contracts';
import { Money, measureClasses } from './report-validation';
import type Decimal from 'decimal.js';

const zero = () => new Money(0);
const sum = (numbers: Decimal.Value[]) =>
  numbers.reduce<Decimal>((t, n) => t.plus(n), zero());
const net = (l: FinancialLine) => new Money(l.debit).minus(l.credit);
const row = (
  key: string,
  label: string,
  n: Decimal.Value,
  accounts?: string[],
): ReportRow => ({
  key,
  label,
  amount: new Money(n).toFixed(),
  ...(accounts ? { accounts } : {}),
});
export const financialLineKey = (l: FinancialLine) =>
  JSON.stringify([
    l.journal,
    l.account,
    l.day,
    l.debit,
    l.credit,
    Object.entries(l.dimensions).sort(([a], [b]) => a.localeCompare(b)),
  ]);
export function trialRows(
  accounts: FinancialAccount[],
  lines: FinancialLine[],
) {
  const balances = new Map(
    accounts.map((a) => [
      a.account,
      { opening: zero(), debit: zero(), credit: zero() },
    ]),
  );
  for (const l of lines) {
    const b = balances.get(l.account);
    if (!b)
      throw new Error('Missing statement mapping for account ' + l.account);
    if (l.opening) b.opening = b.opening.plus(net(l));
    else {
      b.debit = b.debit.plus(l.debit);
      b.credit = b.credit.plus(l.credit);
    }
  }
  return accounts.map((a) => {
    const b = balances.get(a.account)!,
      movement = b.debit.minus(b.credit);
    return {
      ...row(a.account, a.name, b.opening.plus(movement), [a.account]),
      opening: b.opening.toFixed(),
      debit: b.debit.toFixed(),
      credit: b.credit.toFixed(),
      movement: movement.toFixed(),
    };
  });
}
const nominal = (a: FinancialAccount) =>
  measureClasses.some((k) => k === a.section);
export function dimensions(
  accounts: FinancialAccount[],
  lines: FinancialLine[],
  dimension: ReportDimension,
  labels: Record<string, string> = {},
) {
  const mapping = new Map(accounts.map((a) => [a.account, a])),
    groups = new Map<
      string,
      {
        accounts: Set<string>;
        income: Decimal;
        expense: Decimal;
        debit: Decimal;
        credit: Decimal;
      }
    >();
  for (const l of lines) {
    if (l.opening) continue;
    const key = l.dimensions[dimension] || 'Unassigned';
    const g = groups.get(key) ?? {
      accounts: new Set<string>(),
      income: zero(),
      expense: zero(),
      debit: zero(),
      credit: zero(),
    };
    g.accounts.add(l.account);
    g.debit = g.debit.plus(l.debit);
    g.credit = g.credit.plus(l.credit);
    const a = mapping.get(l.account)!;
    if (nominal(a)) {
      if (a.type === 'INCOME') g.income = g.income.minus(net(l));
      else g.expense = g.expense.plus(net(l));
    }
    groups.set(key, g);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, g]) => ({
      ...row(
        key,
        labels[key] ?? key,
        g.income.minus(g.expense),
        [...g.accounts].sort(),
      ),
      debit: g.debit.toFixed(),
      credit: g.credit.toFixed(),
      dimensions: { [dimension]: key },
      periodOnly: true,
      detail:
        'Income ' + g.income.toFixed() + ' · Expenses ' + g.expense.toFixed(),
    }));
}
export function statements(
  accounts: FinancialAccount[],
  lines: FinancialLine[],
  notes: PeriodRequest['notes'],
  overrides: PeriodRequest['flows'] = [],
  labels: ReportPack['dimensionLabels'] = {},
) {
  const trial = trialRows(accounts, lines),
    index = new Map(accounts.map((a) => [a.account, a])),
    balances = new Map(trial.map((r) => [r.key, r]));
  const issues: string[] = [];
  const select = (
    filter: (a: FinancialAccount) => boolean,
    field: 'amount' | 'opening' | 'movement' = 'amount',
    sign = 1,
  ) =>
    sum(
      accounts.filter(filter).map((a) => balances.get(a.account)![field]),
    ).times(sign);
  const matching = (filter: (a: FinancialAccount) => boolean) =>
    accounts.filter(filter).map((a) => a.account);
  const pl = measureClasses.map((k) =>
    row(
      k,
      REPORT_CLASSES[k],
      select((a) => a.section === k, 'movement', -1),
      matching((a) => a.section === k),
    ),
  );
  const subtotal = (key: string, label: string, keys: string[]) =>
    row(
      key,
      label,
      sum(pl.filter((r) => keys.includes(r.key)).map((r) => r.amount)),
      pl.filter((r) => keys.includes(r.key)).flatMap((r) => r.accounts ?? []),
    );
  const service = subtotal('SERVICE_RESULT', 'Insurance service result', [
    'INSURANCE_REVENUE',
    'INSURANCE_EXPENSE',
    'REINSURANCE',
  ]);
  const beforeTax = subtotal(
    'BEFORE_TAX',
    'Profit before tax',
    measureClasses.filter((k) => !['TAX_EXPENSE', 'DISCONTINUED'].includes(k)),
  );
  const profit = subtotal('PROFIT', 'Profit after tax', [...measureClasses]);
  const categories = [
    'OPERATING',
    'INVESTING',
    'FINANCING',
    'INCOME_TAX',
    'DISCONTINUED',
  ].map((k) =>
    row(
      'CATEGORY_' + k,
      k.replaceAll('_', ' ').toLowerCase(),
      select((a) => a.category === k, 'movement', -1),
      matching((a) => a.category === k),
    ),
  );
  const position = trial
    .filter(
      (r) => !nominal(index.get(r.key)!) && index.get(r.key)!.section !== 'OCI',
    )
    .map((r) => {
      const sign = index.get(r.key)!.type === 'ASSET' ? 1 : -1;
      return {
        ...row(r.key, r.label, new Money(r.amount).times(sign), r.accounts),
        detail: index.get(r.key)!.type,
      };
    });
  const earnings = (a: FinancialAccount) => nominal(a) || a.section === 'OCI';
  const assets = select((a) => a.type === 'ASSET'),
    liabilities = select((a) => a.type === 'LIABILITY', 'amount', -1);
  const eq = (a: FinancialAccount) => a.type === 'EQUITY' && !earnings(a);
  const totalEquity = select(eq, 'amount', -1).plus(
    select(earnings, 'amount', -1),
  );
  position.push(
    ...[
      row(
        'UNDISTRIBUTED',
        'Unclosed earnings and other comprehensive income',
        select(earnings, 'amount', -1),
        matching(earnings),
      ),
      row(
        'ASSETS',
        'Total assets',
        assets,
        matching((a) => a.type === 'ASSET'),
      ),
      row(
        'LIABILITIES',
        'Total liabilities',
        liabilities,
        matching((a) => a.type === 'LIABILITY'),
      ),
      row(
        'EQUITY',
        'Total equity',
        totalEquity,
        matching((a) => eq(a) || earnings(a)),
      ),
      row(
        'POSITION_DIFFERENCE',
        'Assets less liabilities and equity',
        assets.minus(liabilities).minus(totalEquity),
      ),
    ].map((r) => ({ ...r, detail: 'Total' })),
  );
  const equity = accounts.filter(eq).map((a) => {
    const r = balances.get(a.account)!;
    return {
      ...row(a.account, a.name, new Money(r.amount).neg(), [a.account]),
      opening: new Money(r.opening).neg().toFixed(),
      movement: new Money(r.movement).neg().toFixed(),
    };
  });
  for (const [key, label, match] of [
    ['PROFIT', 'Unclosed profit and loss', nominal],
    [
      'OCI',
      'Other comprehensive income',
      (a: FinancialAccount) => a.section === 'OCI',
    ],
  ] as const) {
    equity.push({
      ...row(key, label, select(match, 'amount', -1), matching(match)),
      opening: select(match, 'opening', -1).toFixed(),
      movement: select(match, 'movement', -1).toFixed(),
    });
  }
  equity.push({
    ...row('TOTAL_EQUITY', 'Closing equity', totalEquity),
    opening: sum(equity.map((r) => r.opening)).toFixed(),
    movement: sum(equity.map((r) => r.movement)).toFixed(),
  });
  const flows = new Map(
    ['OPERATING', 'INVESTING', 'FINANCING', 'EXCHANGE', 'UNCLASSIFIED'].map(
      (k) => [k, zero()],
    ),
  );
  const journals = new Map<string, FinancialLine[]>();
  for (const l of lines.filter((l) => !l.opening)) {
    const j = journals.get(l.journal) ?? [];
    j.push(l);
    journals.set(l.journal, j);
  }
  const chosen = new Map(overrides.map((f) => [f.journal, f]));
  const flowAccounts = new Map<string, Set<string>>(),
    flowJournals = new Map<string, Set<string>>();
  function includeJournal(k: string, j: string) {
    const set = flowJournals.get(k) ?? new Set<string>();
    set.add(j);
    flowJournals.set(k, set);
  }
  for (const [j, legs] of journals) {
    const moneyLegs = legs.filter(
      (l) => index.get(l.account)!.section === 'CASH',
    );
    const change = sum(moneyLegs.map(net)),
      override = chosen.get(j);
    if (!moneyLegs.length || moneyLegs.length === legs.length) continue;
    if (override) {
      const allocation = [
        override.operating,
        override.investing,
        override.financing,
        override.exchange,
      ];
      if (!sum(allocation).eq(change))
        issues.push(
          'Cash classification does not agree with journal ' +
            legs[0].reference,
        );
      else {
        ['OPERATING', 'INVESTING', 'FINANCING', 'EXCHANGE'].forEach((k, i) => {
          if (new Money(allocation[i]).isZero()) return;
          includeJournal(k, j);
          flows.set(k, flows.get(k)!.plus(allocation[i]));
          const set = flowAccounts.get(k) ?? new Set<string>();
          for (const l of legs) set.add(l.account);
          flowAccounts.set(k, set);
        });
        chosen.delete(j);
        continue;
      }
    }
    const others = legs.filter((l) => index.get(l.account)!.section !== 'CASH');
    const classes = new Set(others.map((l) => index.get(l.account)!.flow));
    // Multiple classifications in a compound journal need evidence of the cash portion.
    const mixed =
      classes.size > 1 &&
      (change.isZero() || others.some((l) => net(l).times(change).gt(0)));
    if (mixed || classes.has('REVIEW')) {
      flows.set('UNCLASSIFIED', flows.get('UNCLASSIFIED')!.plus(change));
      issues.push(
        'Classify the cash movement in ' + legs[0].reference + ' (' + j + ').',
      );
      continue;
    }
    for (const l of others) {
      const k = index.get(l.account)!.flow;
      includeJournal(k, j);
      flows.set(k, flows.get(k)!.minus(net(l)));
      const set = flowAccounts.get(k) ?? new Set<string>();
      set.add(l.account);
      for (const x of moneyLegs) set.add(x.account);
      flowAccounts.set(k, set);
    }
  }
  if (chosen.size)
    issues.push(
      'Review cash allocations that do not identify a period cash movement.',
    );
  const cashAccount = (a: FinancialAccount) => a.section === 'CASH';
  const cashOpen = select(cashAccount, 'opening'),
    cashClose = select(cashAccount);
  const cash = [
    row(
      'OPENING_CASH',
      'Opening cash and cash equivalents',
      cashOpen,
      matching(cashAccount),
    ),
    ...[...flows].map(([k, n]) =>
      row(
        k,
        k === 'EXCHANGE' ? 'Effect of exchange rates' : k.toLowerCase(),
        n,
        [...(flowAccounts.get(k) ?? [])].sort(),
      ),
    ),
    row(
      'CLOSING_CASH',
      'Closing cash and cash equivalents',
      cashClose,
      matching(cashAccount),
    ),
    row(
      'CASH_DIFFERENCE',
      'Cash reconciliation difference',
      cashOpen.plus(sum([...flows.values()])).minus(cashClose),
    ),
  ];
  if (
    !new Money(position.at(-1)!.amount).isZero() ||
    !new Money(cash.at(-1)!.amount).isZero()
  )
    issues.push('Primary statements do not reconcile.');
  for (const r of cash)
    if (flowJournals.has(r.key))
      Object.assign(r, {
        journals: [...flowJournals.get(r.key)!],
        periodOnly: true,
      });
  const tax: ReportRow[] = [];
  for (const a of accounts.filter((a) => a.tax !== 'NONE')) {
    const balance = balances.get(a.account)!;
    tax.push({
      ...balance,
      label: a.tax + ' · ' + a.name,
      detail: 'Control balance in book currency',
    });
    let running = new Money(balance.opening);
    for (const [i, l] of lines
      .filter((l) => !l.opening && l.account === a.account)
      .entries()) {
      running = running.plus(net(l));
      tax.push({
        ...row(a.account + '/' + i, l.reference, net(l), [a.account]),
        debit: l.debit,
        credit: l.credit,
        reference: l.journal,
        journals: [l.journal],
        periodOnly: true,
        detail:
          a.tax + ' · ' + l.day + ' · Running balance ' + running.toFixed(),
      });
    }
  }
  const profitRows = [
    ...pl.slice(0, 3),
    service,
    ...pl
      .slice(3)
      .filter((r) => !['TAX_EXPENSE', 'DISCONTINUED'].includes(r.key)),
    beforeTax,
    ...pl.filter((r) => ['TAX_EXPENSE', 'DISCONTINUED'].includes(r.key)),
    profit,
    row(
      'OCI',
      'Other comprehensive income',
      select((a) => a.section === 'OCI', 'movement', -1),
      matching((a) => a.section === 'OCI'),
    ),
    ...categories,
    row(
      'OPERATING_PROFIT',
      'Operating profit',
      categories[0].amount,
      categories[0].accounts,
    ),
    row(
      'BEFORE_FINANCING_TAX',
      'Profit before financing and income taxes',
      sum(categories.slice(0, 2).map((r) => r.amount)),
      categories.slice(0, 2).flatMap((r) => r.accounts ?? []),
    ),
  ];
  const otherComprehensive = profitRows.find((r) => r.key === 'OCI')!;
  profitRows.push(
    row(
      'COMPREHENSIVE',
      'Total comprehensive income',
      new Money(profit.amount).plus(otherComprehensive.amount),
      [...(profit.accounts ?? []), ...(otherComprehensive.accounts ?? [])],
    ),
  );
  const running = new Map<string, Decimal>();
  const ledger = lines.map((l, i) => {
    const balance = (running.get(l.account) ?? zero()).plus(net(l));
    running.set(l.account, balance);
    return {
      ...row(l.journal + '/' + i, l.reference, net(l), [l.account]),
      debit: l.debit,
      credit: l.credit,
      reference: l.journal,
      dimensions: l.dimensions,
      openingEvidence: l.opening,
      drillLines: [financialLineKey(l)],
      detail: [
        l.opening ? 'Opening evidence' : 'Posted',
        l.day,
        l.account,
        ...Object.entries(l.dimensions).map(([k, v]) => k + ' ' + v),
        'Running balance ' + balance.toFixed(),
      ].join(' · '),
    };
  });
  const tables: ReportTables = {
    trial,
    ledger,
    position,
    profit: profitRows.map((r) => ({ ...r, periodOnly: true })),
    cash,
    equity,
    tax,
    insurance: profitRows.map((r) => ({ ...r, periodOnly: true })),
    notes: notes.map((n, i) => ({
      ...row(
        String(i + 1),
        n.title,
        sum(
          n.accounts.map((a) =>
            n.measure === 'MOVEMENT'
              ? balances.get(a)!.movement
              : balances.get(a)!.amount,
          ),
        ).times(n.sign ?? 1),
        n.accounts,
      ),
      periodOnly: n.measure === 'MOVEMENT',
      detail: n.text,
    })),
  };
  for (const a of accounts.filter((a) =>
    [
      'CONTRACT_ASSET',
      'CONTRACT_LIABILITY',
      'REINSURANCE_ASSET',
      'REINSURANCE_LIABILITY',
    ].includes(a.section),
  )) {
    const r = balances.get(a.account)!;
    tables.insurance.push({
      ...r,
      label: REPORT_CLASSES[a.section] + ' · ' + a.name,
      detail: 'Contract carrying amount · debit less credit',
    });
  }
  REPORT_DIMENSIONS.forEach(
    (d, i) =>
      (tables[['branch', 'department', 'product', 'costCentre'][i]] =
        dimensions(accounts, lines, d, labels[d])),
  );
  return { tables, issues };
}
export function compare(
  tables: ReportTables,
  previous?: ReportTables,
  position?: ReportTables,
) {
  for (const [section, rows] of Object.entries(tables)) {
    if (['ledger', 'comparative'].includes(section)) continue;
    const old = (section === 'position' ? (position ?? previous) : previous)?.[
      section
    ];
    if (!old) continue;
    const comparable = (r: ReportRow) =>
      !r.reference && !r.key.startsWith('activity/');
    const keyOf = (r: ReportRow) => (section === 'notes' ? r.label : r.key);
    const prior = new Map(old.filter(comparable).map((r) => [keyOf(r), r]));
    for (const r of rows) {
      if (!comparable(r)) continue;
      r.previous = prior.get(keyOf(r))?.amount ?? '0';
      r.variance = new Money(r.amount).minus(r.previous).toFixed();
      prior.delete(keyOf(r));
    }
    for (const r of prior.values())
      rows.push({
        ...row(
          section === 'notes' ? 'prior/' + r.label : r.key,
          r.label,
          0,
          r.accounts,
        ),
        previous: r.amount,
        variance: new Money(r.amount).neg().toFixed(),
      });
  }
  tables.comparative = ['position', 'profit', 'cash', 'equity'].flatMap((k) =>
    (tables[k] ?? []).map((r) => ({ ...r, key: k + '/' + r.key, detail: k })),
  );
}
export function customRows(
  def: CustomDefinition,
  pack: Pick<ReportPack, 'lines' | 'dimensionLabels'>,
  prior?: Pick<ReportPack, 'lines' | 'dimensionLabels'>,
): ReportRow[] {
  const select = (p: Pick<ReportPack, 'lines'> | undefined) =>
    (p?.lines ?? []).filter((l) =>
      Object.entries(def.filters).every(
        ([k, v]) => (l.dimensions[k as ReportDimension] ?? 'Unassigned') === v,
      ),
    );
  const current = select(pack),
    previous = select(prior),
    groups = def.groupBy
      ? [
          ...new Set(
            [...current, ...previous].map(
              (l) =>
                l.dimensions[def.groupBy as ReportDimension] ?? 'Unassigned',
            ),
          ),
        ].sort()
      : [''];
  const result: ReportRow[] = [];
  const sources = new Map<string, string[]>(),
    periods = new Map<string, boolean>();
  for (const r of def.rows) {
    sources.set(
      r.key,
      r.terms.length
        ? [...new Set(r.terms.flatMap((t) => sources.get(t.row) ?? []))]
        : r.accounts,
    );
    periods.set(
      r.key,
      r.terms.length
        ? r.terms.every((t) => periods.get(t.row))
        : r.measure !== 'CLOSING',
    );
  }
  for (const group of groups) {
    const trace = new Map<string, string[]>();
    const amounts = (lines: FinancialLine[], record = false) => {
      const amounts = new Map<string, Decimal>();
      for (const r of def.rows) {
        const legs = lines.filter(
          (l) =>
            (!def.groupBy ||
              (l.dimensions[def.groupBy] ?? 'Unassigned') === group) &&
            r.accounts.includes(l.account) &&
            (r.measure === 'CLOSING' || !l.opening),
        );
        if (record)
          trace.set(
            r.key,
            r.terms.length
              ? [
                  ...new Set(
                    r.terms
                      .filter((t) => !new Money(t.weight).isZero())
                      .flatMap((t) => trace.get(t.row) ?? []),
                  ),
                ]
              : legs
                  .filter((l) =>
                    r.measure === 'DEBIT'
                      ? !new Money(l.debit).isZero()
                      : r.measure === 'CREDIT'
                        ? !new Money(l.credit).isZero()
                        : true,
                  )
                  .map(financialLineKey),
          );
        const value = r.terms.length
          ? sum(r.terms.map((t) => amounts.get(t.row)!.times(t.weight)))
          : sum(
              legs.map((l) =>
                r.measure === 'DEBIT'
                  ? l.debit
                  : r.measure === 'CREDIT'
                    ? l.credit
                    : net(l),
              ),
            );
        amounts.set(r.key, value.times(r.sign));
      }
      return amounts;
    };
    const a = amounts(current, true),
      b = amounts(previous);
    for (const r of def.rows)
      result.push({
        ...row(
          group + '/' + r.key,
          [
            def.groupBy
              ? (pack.dimensionLabels?.[def.groupBy]?.[group] ??
                prior?.dimensionLabels?.[def.groupBy]?.[group] ??
                group)
              : '',
            r.label,
          ]
            .filter(Boolean)
            .join(' · '),
          a.get(r.key)!,
          sources.get(r.key),
        ),
        dimensions: {
          ...def.filters,
          ...(def.groupBy ? { [def.groupBy]: group } : {}),
        },
        periodOnly: periods.get(r.key),
        drillLines: trace.get(r.key),
        ...(prior
          ? {
              previous: b.get(r.key)!.toFixed(),
              variance: a.get(r.key)!.minus(b.get(r.key)!).toFixed(),
            }
          : {}),
      });
  }
  return result;
}
