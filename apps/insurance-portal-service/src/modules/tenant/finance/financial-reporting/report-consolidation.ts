import type {
  FinancialAccount,
  FinancialLine,
  ReportPack,
  ReportNote,
  ReportRow,
  PresentationRates,
} from '@insurance-max/contracts';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import { id, invalid, money, Money, textValue } from './report-validation';
import { compare, statements } from './report-statements';
import { supportingAmounts } from './report-supporting';
import { normalizeRates, present } from './report-presentation';

export interface GroupMember extends Omit<PresentationRates, 'currency'> {
  reportId: string;
  label: string;
  ownership: string;
  accountMap: Record<string, string>;
}
export interface Elimination {
  leftReport: string;
  leftAccount: string;
  rightReport: string;
  rightAccount: string;
  reason: string;
}
export interface GroupAdjustment {
  reference: string;
  reason: string;
  opening: boolean;
  lines: { account: string; debit: string; credit: string }[];
  cash?: {
    operating: string;
    investing: string;
    financing: string;
    exchange: string;
  };
  nciProfit?: string;
}
export interface GroupInput {
  name: string;
  members: GroupMember[];
  eliminations: Elimination[];
  adjustments?: GroupAdjustment[];
  notes: ReportNote[];
  comparisonId?: string;
  comparisonReason?: string;
}
export type ApprovedMember = { id: string; entity: string; pack: ReportPack };
const cashKeys = ['OPERATING', 'INVESTING', 'FINANCING', 'EXCHANGE'] as const;
const zero = () => new Money(0);
type D = InstanceType<typeof Money>;
const balance = (rows: ReportRow[], key: string) =>
  new Money(rows.find((r) => r.key === key)?.amount ?? 0);
function reciprocal(left: FinancialAccount, right: FinancialAccount) {
  const types = [left.type, right.type].sort().join('/');
  return types === 'ASSET/LIABILITY' || types === 'EXPENSE/INCOME';
}
export function consolidate(
  input: GroupInput,
  members: ApprovedMember[],
  parent: ApprovedMember,
  scale: number,
  previous?: ReportPack,
  preceding?: ReportPack,
): ReportPack {
  textValue(input.name);
  if (
    members.length < 2 ||
    members.length !== input.members.length ||
    new Set(members.map((m) => m.entity)).size !== members.length ||
    !members.some((m) => m.id === parent.id)
  )
    invalid('Select the parent and distinct controlled legal entities.');
  const { currency, from, to, basis } = parent.pack;
  const accounts: FinancialAccount[] = parent.pack.accounts.map((a) => ({
    ...a,
  }));
  for (const [account, name, section] of [
    ['@TRANSLATION', 'Foreign currency translation differences', 'OCI'],
    ['@NCI', 'Non-controlling interests', 'RESERVE'],
  ] as const) {
    if (accounts.some((a) => a.account === account))
      invalid('The group chart contains a reserved consolidation account.');
    accounts.push({
      account,
      name,
      type: 'EQUITY',
      section,
      category: '',
      tax: 'NONE',
      flow: 'EXCHANGE',
    });
  }
  const chart = new Map(accounts.map((a) => [a.account, a]));
  const lines: FinancialLine[] = [],
    issues: string[] = [],
    rows: ReportRow[] = [];
  const supporting: Record<string, ReportRow[]> = {
    receivables: [],
    payables: [],
    assets: [],
  };
  const taxFilings: ReportRow[] = [];
  const supportingFacts: NonNullable<ReportPack['supportingFacts']> = [];
  const groupFlows: NonNullable<ReportPack['flows']> = [];
  const cashFlows = new Map(cashKeys.map((k) => [k, zero()]));
  const balances = new Map<
    string,
    { start: D; end: D; target: FinancialAccount; intercompany?: boolean }
  >();
  const memberTranslations: NonNullable<ReportPack['memberTranslations']> = {};
  const flowEvidence = new Map<string, Set<string>>();
  const flowAccounts = new Map<string, Set<string>>();
  const link = (key: string, journals: string[], accts: string[]) => {
    const j = flowEvidence.get(key) ?? new Set<string>();
    journals.forEach((id) => j.add(id));
    flowEvidence.set(key, j);
    const a = flowAccounts.get(key) ?? new Set<string>();
    accts.forEach((code) => a.add(code));
    flowAccounts.set(key, a);
  };
  let minorityProfit = zero();
  function leg(reference: string, account: string, n: D, opening: boolean) {
    if (!n.isZero())
      lines.push({
        journal: reference,
        reference,
        account,
        day: opening ? from : to,
        opening,
        dimensions: {},
        debit: Money.max(n, 0).toFixed(),
        credit: Money.max(n.neg(), 0).toFixed(),
      });
  }
  for (const member of members) {
    const spec = input.members.find((m) => m.reportId === member.id);
    if (
      !spec ||
      member.pack.from !== from ||
      member.pack.to !== to ||
      member.pack.basis !== basis ||
      member.pack.issues.length
    )
      invalid(
        'Choose approved members with reconciled statements for the same period and basis.',
      );
    const label = textValue(spec.label),
      percent = new Money(money(spec.ownership)),
      rateEvidence = textValue(spec.rateEvidence, 2000);
    if (
      percent.lte(0) ||
      percent.gt(100) ||
      (member.id === parent.id && !percent.eq(100))
    )
      invalid(
        'Enter the controlled ownership percentage and use 100 for the parent.',
      );
    let translated = member.pack;
    if (member.pack.currency !== currency)
      translated = present(
        member.pack,
        normalizeRates({ ...spec, currency }, member.pack, [currency]),
        scale,
        preceding?.memberTranslations?.[member.entity],
      );
    else if (
      [
        spec.openingRate,
        spec.closingRate,
        spec.averageRate,
        spec.equityRate,
        ...Object.values(spec.historicalRates ?? {}),
      ].some((n) => !new Money(money(n)).eq(1))
    )
      invalid('Use unit rates for matching currencies.');
    for (const f of translated.supportingFacts ?? []) {
      const rate =
        f.currency === currency
          ? '1'
          : translated.supportingRates?.[f.currency];
      supportingFacts.push({
        ...f,
        ...(rate ? { supportingRate: rate } : {}),
        party: member.entity + '/' + f.party,
        label: label + ' · ' + f.label,
        journals: f.journals.map((j) => member.id + '/' + j),
      });
    }
    for (const r of translated.tables.tax ?? []) {
      if (!r.key.startsWith('filing/')) continue;
      taxFilings.push({
        ...r,
        key: 'filing/' + member.entity + '/' + r.key.slice(7),
        label: label + ' ? ' + r.label,
        journals: r.journals?.map((id) => member.id + '/' + id),
      });
    }
    if (translated.translationSources)
      memberTranslations[member.entity] = translated.translationSources;
    issues.push(...translated.issues.map((s) => label + ' · ' + s));
    for (const section of Object.keys(supporting))
      for (const r of supportingAmounts(
        translated.tables[section] ?? [],
        currency,
        translated.supportingRates ?? {},
        scale,
        issues,
      ))
        supporting[section].push({
          ...r,
          key: member.entity + '/' + r.key,
          ...(r.journals
            ? { journals: r.journals.map((j) => member.id + '/' + j) }
            : {}),
          ...(r.accounts
            ? { accounts: r.accounts.map((a) => spec.accountMap?.[a] ?? a) }
            : {}),
          label: label + ' · ' + r.label,
          currency: r.currency ?? member.pack.currency,
        });
    for (const f of translated.flows ?? [])
      groupFlows.push({ ...f, journal: member.id + '/' + f.journal });
    const targets = new Map<string, FinancialAccount>();
    let assetsOpen = zero(),
      assetsClose = zero();
    for (const a of translated.accounts) {
      const key =
        a.account === '@PRESENTATION_FX'
          ? '@TRANSLATION'
          : (spec.accountMap?.[a.account] ?? a.account);
      const target = chart.get(key);
      if (!target || target.type !== a.type || target.section !== a.section)
        invalid(
          'Map ' +
            label +
            ' account ' +
            a.account +
            ' to a compatible group account.',
        );
      targets.set(a.account, target);
      const r = translated.tables.trial.find((r) => r.key === a.account);
      if (!r) continue;
      const start = new Money(r.opening ?? 0),
        end = new Money(r.amount);
      balances.set(member.id + '/' + a.account, {
        start,
        end,
        target,
        intercompany: a.intercompany,
      });
      if (['ASSET', 'LIABILITY'].includes(a.type)) {
        assetsOpen = assetsOpen.plus(start);
        assetsClose = assetsClose.plus(end);
      }
    }
    for (const l of translated.lines)
      lines.push({
        ...l,
        account: targets.get(l.account)!.account,
        journal: member.id + '/' + l.journal,
        reference: label + ' · ' + l.reference,
      });
    for (const entry of translated.tables.cash)
      link(
        entry.key,
        (entry.journals ?? []).map((j) => member.id + '/' + j),
        (entry.accounts ?? []).map((k) => targets.get(k)?.account ?? k),
      );
    const minority = new Money(1).minus(percent.div(100));
    if (!minority.isZero()) {
      const retained =
        accounts.find((a) => a.section === 'RETAINED') ??
        accounts.find((a) => a.section === 'EQUITY');
      if (!retained)
        invalid('Map parent equity to record non-controlling interests.');
      const start = assetsOpen.times(minority).neg().toDecimalPlaces(scale),
        end = assetsClose.times(minority).neg().toDecimalPlaces(scale);
      for (const [opening, n] of [
        [true, start],
        [false, end.minus(start)],
      ] as const) {
        leg(label + ' · NCI allocation', '@NCI', n, opening);
        leg(label + ' · NCI allocation', retained.account, n.neg(), opening);
      }
      minorityProfit = minorityProfit.plus(
        balance(translated.tables.profit, 'PROFIT')
          .times(minority)
          .toDecimalPlaces(scale),
      );
    }
    for (const k of cashKeys)
      cashFlows.set(
        k,
        cashFlows.get(k)!.plus(balance(translated.tables.cash, k)),
      );
    rows.push({
      key: member.id,
      label,
      amount: percent.toFixed(),
      reference: member.id,
      detail:
        member.pack.currency +
        ' to ' +
        currency +
        ' · Opening ' +
        spec.openingRate +
        ' · Closing ' +
        spec.closingRate +
        ' · Average ' +
        spec.averageRate +
        ' · ' +
        rateEvidence,
    });
  }
  const used = new Set<string>(),
    pairs = new Set<string>();
  for (const pair of input.eliminations) {
    const left = id(pair.leftReport) + '/' + pair.leftAccount,
      right = id(pair.rightReport) + '/' + pair.rightAccount;
    const l = balances.get(left),
      r = balances.get(right);
    if (
      !l ||
      !r ||
      pair.leftReport === pair.rightReport ||
      pairs.has([left, right].sort().join('|')) ||
      !reciprocal(l.target, r.target) ||
      [l.target.section, r.target.section].includes('CASH')
    )
      invalid(
        'Choose an unused intercompany receivable/payable or income/expense pair from different entities.',
      );
    pairs.add([left, right].sort().join('|'));
    used.add(left);
    used.add(right);
    const reason = textValue(pair.reason, 1000);
    const matched = (a: D, b: D) =>
      a.times(b).lt(0)
        ? Money.min(a.abs(), b.abs()).times(a.isNegative() ? -1 : 1)
        : zero();
    const start = matched(l.start, r.start),
      end = matched(l.end, r.end);
    for (const [opening, n] of [
      [true, start],
      [false, end.minus(start)],
    ] as const) {
      leg(reason, l.target.account, n.neg(), opening);
      leg(reason, r.target.account, n, opening);
    }
    l.start = l.start.minus(start);
    r.start = r.start.plus(start);
    l.end = l.end.minus(end);
    r.end = r.end.plus(end);
    rows.push({
      key: left + '/' + right,
      label: reason,
      amount: end.toFixed(),
      detail: 'Matched · ' + pair.leftAccount + ' / ' + pair.rightAccount,
    });
  }
  for (const [key, b] of balances)
    if (
      (b.intercompany || used.has(key)) &&
      (!b.end.isZero() || !b.start.isZero())
    )
      issues.push(
        (used.has(key)
          ? 'Unmatched intercompany balance for '
          : 'Match the intercompany account ') +
          key +
          ' (opening ' +
          b.start.toFixed() +
          ', closing ' +
          b.end.toFixed() +
          ').',
      );
  const refs = new Set<string>();
  const decimal = (v: string) => {
    const n = new Money(money(v));
    if (n.decimalPlaces() > scale) invalid('Use the group currency precision.');
    return n;
  };
  for (const adj of input.adjustments ?? []) {
    const ref = textValue(adj.reference),
      reason = textValue(adj.reason, 2000);
    if (
      refs.has(ref) ||
      typeof adj.opening !== 'boolean' ||
      !Array.isArray(adj.lines) ||
      adj.lines.length < 2
    )
      invalid('Enter a distinct, balanced consolidation journal.');
    refs.add(ref);
    let net = zero(),
      turnover = zero(),
      cash = zero();
    for (const l of adj.lines) {
      const a = chart.get(l.account),
        d = decimal(l.debit),
        c = decimal(l.credit);
      if (!a || d.lt(0) || c.lt(0) || d.isZero() === c.isZero())
        invalid(
          'Use one positive side per consolidation line and an approved group account.',
        );
      const n = d.minus(c);
      net = net.plus(n);
      turnover = turnover.plus(d);
      if (a.section === 'CASH') cash = cash.plus(n);
      leg(ref, l.account, n, adj.opening);
    }
    if (!net.isZero())
      invalid('Consolidation journal ' + ref + ' is out of balance.');
    const split = cashKeys.map((k) =>
      decimal(adj.cash?.[k.toLowerCase()] ?? '0'),
    );
    if (
      adj.opening
        ? split.some((n) => !n.isZero())
        : !split.reduce((n, v) => n.plus(v), zero()).eq(cash)
    )
      invalid('Classify the exact group cash flow effect of ' + ref + '.');
    if (!adj.opening && adj.cash)
      groupFlows.push({ journal: ref, reason, ...adj.cash });
    cashKeys.forEach((k, i) =>
      cashFlows.set(k, cashFlows.get(k)!.plus(split[i])),
    );
    for (const [i, k] of cashKeys.entries())
      if (!split[i].isZero())
        link(
          k,
          [ref],
          adj.lines.map((l) => l.account),
        );
    if (adj.nciProfit)
      minorityProfit = minorityProfit.plus(decimal(adj.nciProfit));
    rows.push({
      key: 'adjustment/' + ref,
      label: ref,
      amount: turnover.toFixed(),
      detail: reason,
      accounts: [...new Set(adj.lines.map((l) => l.account))],
    });
  }
  const notes = input.notes.map((n) => {
    if (!Array.isArray(n.accounts) || n.accounts.some((c) => !chart.has(c)))
      invalid('Choose valid group note accounts.');
    return { ...n, title: textValue(n.title), text: textValue(n.text, 16000) };
  });
  if (new Set(notes.map((n) => n.title)).size !== notes.length)
    invalid('Give each group disclosure a distinct title.');
  for (const n of notes)
    if (
      new Set(n.accounts).size !== n.accounts.length ||
      (n.sign !== undefined && n.sign !== 1 && n.sign !== -1) ||
      (n.measure && !['CLOSING', 'MOVEMENT'].includes(n.measure))
    )
      invalid('Choose distinct group note accounts, measurement and sign.');
  for (const title of parent.pack.requiredNotes ?? [])
    if (!notes.some((n) => n.title === title))
      issues.push('Complete required group disclosure: ' + title + '.');
  const dimensionLabels: NonNullable<ReportPack['dimensionLabels']> = {};
  for (const member of members)
    for (const [d, names] of Object.entries(member.pack.dimensionLabels ?? {}))
      dimensionLabels[d] = { ...dimensionLabels[d], ...names };
  const { tables } = statements(accounts, lines, notes, [], dimensionLabels);
  const start = balance(tables.cash, 'OPENING_CASH'),
    end = balance(tables.cash, 'CLOSING_CASH');
  const difference = [...cashFlows.values()]
    .reduce((n, v) => n.plus(v), start)
    .minus(end);
  tables.cash = [
    {
      key: 'OPENING_CASH',
      label: 'Opening cash and cash equivalents',
      amount: start.toFixed(),
    },
    ...cashKeys.map((k) => ({
      key: k,
      label: k === 'EXCHANGE' ? 'Effect of exchange rates' : k,
      amount: cashFlows.get(k)!.toFixed(),
    })),
    {
      key: 'CLOSING_CASH',
      label: 'Closing cash and cash equivalents',
      amount: end.toFixed(),
    },
    {
      key: 'CASH_DIFFERENCE',
      label: 'Cash reconciliation difference',
      amount: difference.toFixed(),
    },
  ];
  for (const r of tables.cash) {
    r.accounts = [...(flowAccounts.get(r.key) ?? [])];
    r.journals = [...(flowEvidence.get(r.key) ?? [])];
    if (['OPENING_CASH', 'CLOSING_CASH'].includes(r.key)) {
      r.accounts = accounts
        .filter((a) => a.section === 'CASH')
        .map((a) => a.account);
      r.journals = [
        ...new Set(
          lines
            .filter(
              (l) =>
                r.accounts!.includes(l.account) &&
                (r.key === 'CLOSING_CASH' || l.opening),
            )
            .map((l) => l.journal),
        ),
      ];
    }
  }
  Object.assign(tables, supporting);
  tables.tax.push(...taxFilings);
  tables.group = rows;
  tables.profit.push(
    {
      key: 'NCI_PROFIT',
      label: 'Profit attributable to non-controlling interests',
      amount: minorityProfit.toFixed(),
    },
    {
      key: 'PARENT_PROFIT',
      label: 'Profit attributable to owners of the parent',
      amount: balance(tables.profit, 'PROFIT').minus(minorityProfit).toFixed(),
    },
  );
  if (
    !difference.isZero() ||
    !balance(tables.position, 'POSITION_DIFFERENCE').isZero()
  )
    issues.push('Consolidated cash or financial position does not reconcile.');
  compare(tables, previous?.tables);
  return {
    from,
    to,
    currency,
    basis,
    ...(parent.pack.identity ? { identity: parent.pack.identity } : {}),
    mappingId: parent.pack.mappingId,
    requiredNotes: parent.pack.requiredNotes ?? [],
    supportingFacts,
    supportingScale: scale,
    memberTranslations,
    ...(previous
      ? { comparisonPeriod: { from: previous.from, to: previous.to } }
      : {}),
    ...(input.comparisonReason
      ? { comparisonReason: textValue(input.comparisonReason, 1000) }
      : {}),
    flows: groupFlows,
    dimensionLabels,
    evidence: hash({
      sources: members.map((m) => [m.id, m.pack.evidence]),
      input,
    }),
    accounts,
    lines,
    tables,
    notes,
    issues,
    ...(input.comparisonId ? { comparisonId: input.comparisonId } : {}),
  };
}
