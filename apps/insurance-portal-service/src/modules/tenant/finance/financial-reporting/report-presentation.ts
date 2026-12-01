import type {
  FinancialAccount,
  FinancialLine,
  PresentationRates,
  ReportPack,
} from '@insurance-max/contracts';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import { Money, invalid, money, textValue } from './report-validation';
import { statements } from './report-statements';
import { supportingAmounts, supportingSections } from './report-supporting';

export function normalizeRates(
  input: PresentationRates,
  pack: Pick<ReportPack, 'currency' | 'accounts'>,
  currencies: string[],
) {
  if (!currencies.includes(input.currency) || input.currency === pack.currency)
    invalid('Choose an approved alternative presentation currency.');
  const positive = (s: string) => {
    const n = money(s);
    if (new Money(n).lte(0)) invalid('Presentation rates must be positive.');
    return n;
  };
  const historicalRates: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.historicalRates ?? {})) {
    if (!pack.accounts.some((a) => a.account === k && a.type === 'EQUITY'))
      invalid(
        'Historical rate overrides require an equity account in the book.',
      );
    historicalRates[k] = positive(v);
  }
  const supportingRates: Record<string, string> = {};
  for (const [currency, rate] of Object.entries(input.supportingRates ?? {})) {
    if (
      !/^[A-Z]{3}$/.test(currency) ||
      currency === pack.currency ||
      currency === input.currency
    )
      invalid(
        'Enter a third supporting currency and its rate to the book currency.',
      );
    supportingRates[currency] = positive(rate);
  }
  return {
    currency: input.currency,
    openingRate: positive(input.openingRate),
    closingRate: positive(input.closingRate),
    averageRate: positive(input.averageRate),
    equityRate: positive(input.equityRate),
    historicalRates,
    supportingRates,
    rateEvidence: textValue(input.rateEvidence, 2000),
  };
}

function translationKey(l: FinancialLine) {
  return JSON.stringify([
    l.account,
    Object.entries(l.dimensions).sort(([a], [b]) => a.localeCompare(b)),
  ]);
}
export function carriedClosing(
  p?: ReportPack,
): ReportPack['translationSources'] {
  if (!p || p.translationSources) return p?.translationSources;
  const balances: NonNullable<ReportPack['translationSources']> = {};
  for (const l of p.lines.filter((l) => l.account !== '@PRESENTATION_FX')) {
    const key = translationKey(l);
    balances[key] = {
      translated: new Money(balances[key]?.translated ?? 0)
        .plus(l.debit)
        .minus(l.credit)
        .toFixed(),
    };
  }
  return balances;
}

export function present(
  pack: ReportPack,
  spec: ReturnType<typeof normalizeRates>,
  scale: number,
  carry?: ReportPack['translationSources'],
): ReportPack {
  const converted = (amount: string, rate: string) =>
    new Money(amount).times(rate).toDecimalPlaces(scale);
  const fx: FinancialAccount = {
    account: '@PRESENTATION_FX',
    name: 'Presentation currency translation differences',
    type: 'EQUITY',
    section: 'OCI',
    category: '',
    flow: 'EXCHANGE',
    tax: 'NONE',
  };
  const accounts = pack.accounts.some((a) => a.account === fx.account)
      ? [...pack.accounts]
      : [...pack.accounts, fx],
    chart = new Map(accounts.map((a) => [a.account, a]));
  const lines: FinancialLine[] = [];
  const translationSources: NonNullable<ReportPack['translationSources']> = {};
  const continuityIssues: string[] = [];
  type D = InstanceType<typeof Money>;
  const zero = () => new Money(0);
  const settlements = new Map<
    string,
    {
      leg: FinancialLine;
      original: D;
      translated: D;
      opening: D;
      translatedOpening: D;
    }
  >();
  const changes = new Map<string, { leg: FinancialLine; amount: D }>();
  const push = (leg: FinancialLine, account: string, amount: D) => {
    if (!amount.isZero())
      lines.push({
        ...leg,
        account,
        debit: Money.max(amount, 0).toFixed(),
        credit: Money.max(amount.neg(), 0).toFixed(),
      });
  };
  for (const l of pack.lines) {
    const a = chart.get(l.account)!;
    const rate = l.opening
      ? a.type === 'EQUITY'
        ? (spec.historicalRates[a.account] ?? spec.equityRate)
        : spec.openingRate
      : a.type === 'EQUITY'
        ? (spec.historicalRates[a.account] ?? spec.equityRate)
        : spec.averageRate;
    const debit = converted(l.debit, rate),
      credit = converted(l.credit, rate),
      net = debit.minus(credit);
    lines.push({ ...l, debit: debit.toFixed(), credit: credit.toFixed() });
    const key = [l.opening, l.journal].join('/');
    const change = changes.get(key) ?? {
      leg: { ...l, dimensions: { ...l.dimensions } },
      amount: zero(),
    };
    change.amount = change.amount.plus(net);
    for (const dim of Object.keys(change.leg.dimensions))
      if (change.leg.dimensions[dim] !== l.dimensions[dim])
        delete change.leg.dimensions[dim];
    changes.set(key, change);
    {
      const group = translationKey(l);
      const b = settlements.get(group) ?? {
        leg: l,
        original: zero(),
        translated: zero(),
        opening: zero(),
        translatedOpening: zero(),
      };
      const original = new Money(l.debit).minus(l.credit);
      b.original = b.original.plus(original);
      b.translated = b.translated.plus(net);
      if (l.opening) {
        b.opening = b.opening.plus(original);
        b.translatedOpening = b.translatedOpening.plus(net);
      }
      settlements.set(group, b);
    }
  }
  for (const { leg, amount } of changes.values())
    push(
      { ...leg, reference: 'Translation · ' + leg.reference },
      fx.account,
      amount.neg(),
    );
  const cumulative = new Map<string, D>();
  for (const [group, b] of [...settlements].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    // Allocate rounding cumulatively across dimensions so each translated account also ties in total.
    const target = (period: string, n: D, rate: string) => {
      const key = b.leg.account + '/' + period,
        previous = cumulative.get(key) ?? zero();
      cumulative.set(key, previous.plus(n));
      return converted(previous.plus(n).toFixed(), rate).minus(
        converted(previous.toFixed(), rate),
      );
    };
    const type = chart.get(b.leg.account)!.type;
    const monetary = type === 'ASSET' || type === 'LIABILITY';
    const prior = carry?.[group];
    if (prior?.functional !== undefined && !b.opening.eq(prior.functional))
      continuityIssues.push(
        'Restate the prior translated closing balance for account ' +
          b.leg.account +
          ' to match the current functional opening.',
      );
    const openingTarget = prior
      ? new Money(prior.translated)
      : monetary
        ? target('open', b.opening, spec.openingRate)
        : b.translatedOpening;
    const opening = openingTarget.minus(b.translatedOpening);
    const closing = monetary
      ? target('close', b.original, spec.closingRate)
          .minus(b.translated)
          .minus(opening)
      : zero();
    translationSources[group] = {
      functional: b.original.toFixed(),
      translated: b.translated.plus(opening).plus(closing).toFixed(),
    };
    for (const [before, change] of [
      [true, opening],
      [false, closing],
    ] as const) {
      const leg = {
        ...b.leg,
        journal: 'translation/' + group + '/' + before,
        reference: 'Presentation currency translation',
        day: before ? pack.from : pack.to,
        opening: before,
      };
      push(leg, b.leg.account, change);
      push(leg, fx.account, change.neg());
    }
  }
  for (const [key, prior] of Object.entries(carry ?? {}))
    if (!settlements.has(key) && !new Money(prior.translated).isZero())
      continuityIssues.push(
        'Reconcile missing opening account allocation ' +
          JSON.parse(key)[0] +
          ' with the prior translated statement.',
      );
  lines.sort(
    (a, b) =>
      Number(b.opening) - Number(a.opening) || a.day.localeCompare(b.day),
  );
  const flows = (pack.flows ?? []).map((f) => {
    const translated = lines
      .filter(
        (l) =>
          l.journal === f.journal && chart.get(l.account)?.section === 'CASH',
      )
      .reduce((n, l) => n.plus(l.debit).minus(l.credit), zero());
    const amounts = [f.operating, f.investing, f.financing, f.exchange].map(
      (v) => converted(v, spec.averageRate),
    );
    const residual = translated.minus(
      amounts.reduce((n, v) => n.plus(v), zero()),
    );
    const last = amounts.findIndex((n) => !n.isZero());
    amounts[Math.max(0, last)] = amounts[Math.max(0, last)].plus(residual);
    return {
      ...f,
      operating: amounts[0].toFixed(),
      investing: amounts[1].toFixed(),
      financing: amounts[2].toFixed(),
      exchange: amounts[3].toFixed(),
    };
  });
  const { tables, issues } = statements(
    accounts,
    lines,
    pack.notes,
    flows,
    pack.dimensionLabels,
  );
  const rates: Record<string, string> = {};
  for (const [c, r] of Object.entries({
    ...pack.supportingRates,
    ...spec.supportingRates,
  }))
    rates[c] = new Money(r).times(spec.closingRate).toFixed();
  rates[pack.currency] = spec.closingRate;
  rates[spec.currency] = '1';
  const filingRows = (pack.tables.tax ?? [])
    .filter((r) => r.key.startsWith('filing/'))
    .map((r) => ({ ...r, supportingRate: undefined }));
  tables.tax.push(
    ...supportingAmounts(filingRows, spec.currency, rates, scale, issues),
  );
  for (const section of supportingSections)
    tables[section] = supportingAmounts(
      (pack.tables[section] ?? []).map((r) => ({
        ...r,
        currency: r.currency ?? pack.currency,
      })),
      spec.currency,
      rates,
      scale,
      issues,
    );
  return {
    ...pack,
    currency: spec.currency,
    accounts,
    lines,
    tables,
    flows,
    supportingRates: rates,
    supportingScale: scale,
    translationSources,
    issues: [
      ...new Set([
        ...pack.issues.filter(
          (msg) => !msg.startsWith('Supply the approved closing exchange rate'),
        ),
        ...issues,
        ...continuityIssues,
      ]),
    ],
    evidence: hash({ functional: pack.evidence, spec }),
  };
}
