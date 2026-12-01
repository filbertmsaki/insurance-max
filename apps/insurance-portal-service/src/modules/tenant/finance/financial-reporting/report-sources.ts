import type { EntityManager } from 'typeorm';
import type {
  FinancialAccount,
  FinancialLine,
  PeriodRequest,
  ReportPack,
} from '@insurance-max/contracts';
import { REPORT_DIMENSIONS } from '@insurance-max/contracts';
import type {
  FoundationActor,
  FinanceLedgerFoundationService,
} from '../accounting/general-ledger/finance-ledger-foundation.service';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import {
  certifiedOpening,
  nextDate,
} from '../accounting/general-ledger/finance-gl-balances';
import {
  accountReport,
  controlReport,
} from '../receivables/customer-accounts/customer-account-reports';
import {
  report as supplierReport,
  tieOut,
} from '../payables/trade-payables/trade-payables-reports';
import { assetReport } from '../assets/fixed-assets/fixed-asset-reports';
import { Money, invalid, cashMappingIssues } from './report-validation';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import { statements } from './report-statements';
import { filedTaxRows } from './report-tax-filings';
import {
  supportingFacts,
  supportingEvidence,
  supportingRows,
  ledgerSupport,
  supportingAmounts,
  supportingSections,
} from './report-supporting';

export async function cashAccounts(
  m: EntityManager,
  b: ActivePostingBook,
  through?: string,
): Promise<Set<string>> {
  const rows: { code: string }[] = await m.query(
    'SELECT DISTINCT a.account_code code FROM finance_cb_accounts a WHERE a.book_id=$1 AND ($2::date IS NULL OR a.starts<=$2)',
    [b.book_id, through ?? null],
  );
  return new Set([
    ...rows.map((r) => r.code),
    ...b.controls.paymentMethods
      .filter((p) =>
        ['CASH', 'BANK_TRANSFER', 'CHEQUE'].includes(
          (p as { method?: string }).method ?? '',
        ),
      )
      .map((p) => p.accountCode),
  ]);
}

export async function capture(
  ledger: FinanceLedgerFoundationService,
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  mapping: {
    id: string;
    payload: {
      accounts: FinancialAccount[];
      basis: string;
      requiredNotes?: string[];
    };
  },
  input: PeriodRequest,
): Promise<ReportPack> {
  const { from, to, notes } = input,
    opening = await certifiedOpening(m, b.book_id, from);
  const scope = { bookId: b.book_id, legalEntityId: b.legal_entity_id };
  const [identity] = await m.query(
    'SELECT e.id AS "legalEntityId",e.legal_name AS "legalName",b.id AS "bookId",b.book_code AS "bookCode" FROM finance_accounting_books b JOIN finance_legal_entities e ON e.id=b.legal_entity_id WHERE b.id=$1 AND e.id=$2',
    [b.book_id, b.legal_entity_id],
  );
  const trial = await ledger.trialBalance(
    a,
    scope,
    {
      mode: 'LIVE',
      openingId: opening.id,
      openingHash: opening.subject_hash,
      from,
      to: nextDate(to),
      includeJournals: false,
    },
    m,
  );
  const accounts = mapping.payload.accounts;
  const codes = new Set(accounts.map((a) => a.account));
  const lines: FinancialLine[] = [];
  const allocated: { account_code: string; branch: string; net: string }[] =
    await m.query(
      `SELECT s.account_code,x->>'branch' branch,sum((x->>'carrying')::numeric)::text net FROM finance_gl_fx_opening_sets s
      CROSS JOIN LATERAL jsonb_array_elements(s.payload) x WHERE s.opening_id=$1 GROUP BY 1,2 ORDER BY 1,2`,
      [opening.id],
    );
  const cashierOpenings: {
    account_code: string;
    branch: string;
    net: string;
  }[] = await m.query(
    'SELECT account_code,branch::text,opening::text net FROM finance_cb_accounts WHERE book_id=$1 AND certificate=$2 AND starts=$3 AND currency=$4',
    [b.book_id, opening.id, opening.payload.date, b.context.functionalCurrency],
  );
  for (const r of opening.payload.balances as {
    accountCode: string;
    signedBalance: string;
  }[]) {
    const amount = new Money(r.signedBalance);
    const portions: {
      dimensions: FinancialLine['dimensions'];
      amount: InstanceType<typeof Money>;
    }[] = allocated
      .filter((p) => p.account_code === r.accountCode)
      .map((p) => ({
        dimensions: { BRANCH: p.branch },
        amount: new Money(p.net).times(
          accounts.find((a) => a.account === r.accountCode)?.type ===
            'LIABILITY'
            ? -1
            : 1,
        ),
      }));
    const registered = cashierOpenings.find(
      (k) => k.account_code === r.accountCode,
    );
    if (!portions.length && registered && amount.eq(registered.net))
      portions.push({ dimensions: { BRANCH: registered.branch }, amount });
    const remainder = portions.reduce(
      (left, p) => left.minus(p.amount),
      amount,
    );
    if (!remainder.isZero())
      portions.push({ dimensions: {}, amount: remainder });
    for (const { dimensions, amount } of portions)
      if (!amount.isZero())
        lines.push({
          journal: opening.id,
          reference: 'Certified opening',
          day: opening.payload.date,
          account: r.accountCode,
          debit: Money.max(amount, 0).toFixed(),
          credit: Money.max(amount.neg(), 0).toFixed(),
          dimensions,
          opening: true,
        });
  }
  const postings = await m.query(
    `SELECT j.id journal, coalesce(nullif(p.snapshot->>'reference',''),j.payload#>>'{source,reference}',j.journal_no,j.sequence::text) reference,
       j.accounting_date::text AS day,l.account_code account,l.functional_debit debit,l.functional_credit credit,l.dimensions,l.role_code role,p.source_id::text AS "sourceId",p.source_type AS "sourceType",j.reversal_of::text AS "originalJournal",
       j.accounting_date<$4::date AS opening FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id
       LEFT JOIN finance_operating_postings p ON p.book_id=j.book_id AND p.candidate_id=j.candidate_id
       WHERE j.book_id=$1 AND j.mode='LIVE' AND j.accounting_date BETWEEN $2 AND $3 ORDER BY j.accounting_date,j.sequence,l.line_key`,
    [b.book_id, opening.payload.date, to, from],
  );
  for (const l of postings)
    lines.push({
      ...l,
      dimensions: Object.fromEntries(
        REPORT_DIMENSIONS.filter((d) => l.dimensions[d]).map((d) => [
          d,
          l.dimensions[d],
        ]),
      ),
    });
  if (lines.some((l) => !codes.has(l.account)))
    invalid('A posted or opening balance has no approved statement mapping.');
  const fields = await documentDimensionFields(m, b.company_id, b.book_id);
  const dimensionLabels: ReportPack['dimensionLabels'] = {};
  for (const d of REPORT_DIMENSIONS) {
    const used = new Set(lines.map((l) => l.dimensions[d]));
    dimensionLabels[d] = Object.fromEntries(
      (fields.find((f) => f.code === d)?.options ?? [])
        .filter((o) => used.has(o.value))
        .map((o) => [o.value, o.label]),
    );
  }
  const { tables, issues } = statements(
    accounts,
    lines,
    notes,
    input.flows,
    dimensionLabels,
  );
  issues.push(...cashMappingIssues(accounts, await cashAccounts(m, b, to)));
  for (const title of mapping.payload.requiredNotes ?? [])
    if (!notes.some((n) => n.title === title))
      issues.push('Complete required disclosure: ' + title + '.');
  const measured = new Map(tables.trial.map((r) => [r.key, r]));
  for (const t of trial.rows) {
    const r = measured.get(t.accountCode);
    if (
      !new Money(r?.amount ?? 0).eq(t.closing) ||
      !new Money(r?.debit ?? 0).eq(t.debit) ||
      !new Money(r?.credit ?? 0).eq(t.credit)
    )
      invalid(
        'The report no longer agrees with the certified trial balance. Generate it again.',
      );
  }
  const facts = await supportingFacts(m, b, to, lines, opening.id);
  const journalsFor = supportingEvidence(facts);
  tables.receivables = [];
  tables.payables = [];
  tables.assets = [];
  if (b.book_role === 'PRIMARY') {
    for (const currency of Object.keys(b.context.currencyScales).sort()) {
      const ar = await accountReport(m, b, from, to, currency),
        control = await controlReport(m, b, currency, to);
      if (
        ar.balanceExceptions.length ||
        (control.status !== 'MATCHED' &&
          (control.status !== 'POLICY_REQUIRED' ||
            ar.totals.some(
              (x: { closing: string }) => !new Money(x.closing).isZero(),
            ) ||
            ar.lines.length))
      )
        issues.push('Reconcile customer balances in ' + currency + '.');
      for (const r of ar.aging)
        tables.receivables.push({
          key: currency + '/' + r.customer_id,
          label: r.customer,
          journals: journalsFor(
            'receivables',
            currency,
            'party',
            r.customer_id,
          ),
          currency,
          amount: r.outstanding,
          detail:
            currency +
            ' · Current ' +
            r.current +
            ' · 1–30 ' +
            r.days_1_30 +
            ' · 31–60 ' +
            r.days_31_60 +
            ' · 61–90 ' +
            r.days_61_90 +
            ' · Over 90 ' +
            r.over_90,
        });
      for (const r of ar.totals)
        tables.receivables.push({
          key: 'balance/' + currency + '/' + r.customer_id,
          label: 'Customer balance ' + r.customer_id,
          journals: journalsFor(
            'receivables',
            currency,
            'party',
            r.customer_id,
          ),
          currency,
          opening: r.opening,
          movement: r.movement,
          amount: r.closing,
          detail: currency,
        });
      for (const [i, r] of ar.lines.entries())
        tables.receivables.push({
          key: 'activity/' + currency + '/' + r.source + '/' + i,
          label: r.customer + ' · ' + r.kind,
          journals: journalsFor(
            'receivables',
            currency,
            'activity',
            r.source,
            r.customer_id,
            r.kind,
            r.invoice_id ?? '',
          ),
          currency,
          amount: r.net,
          reference: String(r.source),
          detail: r.day + ' · ' + currency + ' · Running balance ' + r.running,
        });
      if (control.status !== 'POLICY_REQUIRED')
        tables.receivables.push({
          key: 'control/' + currency,
          label: 'Receivables control difference',
          currency,
          amount: control.difference ?? '0',
          detail: currency + ' · ' + control.status,
        });
      const ap = await supplierReport(m, b.book_id, '', currency, from, to);
      for (const [name, opening, closing] of [
        ['Payables', ap.opening, ap.closing],
        ['Supplier and staff advances', ap.advanceOpening, ap.advanceClosing],
      ]) {
        tables.payables.push({
          key: 'balance/' + currency + '/' + name,
          label: name,
          journals: journalsFor(
            'payables',
            currency,
            'ledger',
            name === 'Payables' ? 'payable' : 'advance',
          ),
          currency,
          opening,
          amount: closing,
          movement: new Money(closing).minus(opening).toFixed(),
        });
      }
      for (const r of ap.agingTotals)
        tables.payables.push({
          key: 'aging/' + currency + '/' + r.party,
          label: 'Supplier aging ' + r.party,
          journals: journalsFor('payables', currency, 'party', r.party),
          currency,
          amount: r.total,
          detail: ['CURRENT', '1-30', '31-60', '61-90', '90+', 'CREDIT']
            .map((k) => k + ' ' + r[k])
            .join(' · '),
        });
      for (const r of ap.entries)
        tables.payables.push({
          key:
            'activity/' +
            currency +
            '/' +
            r.id +
            '/' +
            r.party +
            '/' +
            r.ledger,
          label: String(r.reference),
          journals: journalsFor(
            'payables',
            currency,
            'apActivity',
            r.id,
            r.party,
            r.ledger === 'ADVANCE' ? 'advance' : 'payable',
          ),
          currency,
          amount: String(r.amount),
          reference: String(r.journal_no ?? r.id),
          detail: [
            r.date,
            r.party,
            currency,
            r.ledger,
            'Running balance ' + r.runningBalance,
          ].join(' · '),
        });
      for (const r of ap.aging)
        tables.payables.push({
          key: currency + '/' + r.id,
          label: r.reference,
          journals: journalsFor('payables', currency, 'item', r.id),
          currency,
          amount: r.balance,
          detail: [r.party, currency, r.bucket, r.due_date].join(' · '),
        });
    }
    for (const r of await tieOut(m, b.book_id, to)) {
      tables.payables.push({
        key: 'control/' + r.account,
        label: 'Payables control difference ' + r.account,
        amount: r.difference,
        detail: b.context.functionalCurrency,
        accounts: [r.account],
      });
      if (
        r.unresolvedConversion ||
        r.openingBranchRequired ||
        !new Money(r.difference).isZero()
      )
        issues.push('Reconcile supplier control ' + r.account + '.');
    }
    const assets = await assetReport(m, b, from, to);
    for (const [key, value] of Object.entries({
      opening: assets.opening,
      movement: assets.change,
      closing: assets.closing,
      cost: assets.cost,
      depreciation: assets.depreciation,
      impairment: assets.impairment,
      leaseLiability: assets.leaseLiability,
    }))
      tables.assets.push({ key, label: key, amount: value });
    for (const a of assets.assets)
      tables.assets.push({
        key: 'asset/' + a.code,
        label: a.code + ' · ' + a.name,
        amount: new Money(a.cost)
          .minus(a.accumulated)
          .minus(a.impairment)
          .toFixed(),
        journals: journalsFor('assets', trial.currency, 'party', a.code),
        detail: [
          a.category,
          a.location,
          a.status,
          'Cost ' + a.cost,
          'Accumulated depreciation ' + a.accumulated,
          'Impairment ' + a.impairment,
        ].join(' · '),
      });
    for (const [i, r] of assets.activity.entries())
      tables.assets.push({
        key: 'activity/' + r.code + '/' + i,
        label: r.reference,
        journals: journalsFor('assets', trial.currency, 'source', r.id),
        amount: r.carrying_change,
        ...(r.journal_id ? { reference: r.journal_id } : {}),
        detail: [r.effective_date, r.code, r.kind, r.location].join(' · '),
      });
    for (const v of assets.valuations) {
      if (['PARTIAL', 'IN_REVIEW'].includes(v.state))
        issues.push(
          'Complete the asset class valuation ' +
            v.reference +
            ' before release.',
        );
    }
    for (const r of assets.reconciliation) {
      tables.assets.push({
        key: 'control/' + r.account,
        label: 'Asset control difference ' + r.account,
        amount: r.difference,
        accounts: [r.account],
      });
      if (!new Money(r.difference).isZero())
        issues.push('Reconcile fixed asset control ' + r.account + '.');
    }
    if (!new Money(assets.opening).plus(assets.change).eq(assets.closing))
      issues.push('Reconcile opening to closing asset carrying value.');
  }
  const quotes: { currency: string; rate: string }[] = await m.query(
    `SELECT DISTINCT ON (d.payload->>'transactionCurrency') d.payload->>'transactionCurrency' currency,d.payload->>'rate' rate
    FROM finance_foundation_documents d JOIN finance_foundation_decisions v ON v.document_id=d.id AND v.state='REVIEWED'
    WHERE d.parent_id=$1 AND d.kind='EXCHANGE_RATE' AND d.payload->>'rateDate'<=$2 AND d.payload->>'validTo'>$2 AND $2::date-(d.payload->>'rateDate')::date<=$3
    ORDER BY d.payload->>'transactionCurrency',d.payload->>'rateDate' DESC,d.version DESC,d.id`,
    [b.context_id, to, b.context.maxRateAgeDays],
  );
  const rates = Object.fromEntries(quotes.map((q) => [q.currency, q.rate]));
  const scale = b.context.currencyScales[trial.currency];
  tables.tax.push(
    ...supportingAmounts(
      await filedTaxRows(m, b.book_id, from, to),
      trial.currency,
      rates,
      scale,
      issues,
    ),
  );
  for (const section of supportingSections) {
    if (b.book_role !== 'PRIMARY')
      tables[section] = supportingRows(section, facts, from, to);
    tables[section].push(
      ...ledgerSupport(section, accounts, lines, trial.currency),
    );
    tables[section] = supportingAmounts(
      tables[section].map((r) => ({
        ...r,
        currency: r.currency ?? trial.currency,
      })),
      trial.currency,
      rates,
      scale,
      issues,
    );
  }
  return {
    supportingFacts: facts,
    supportingRates: rates,
    supportingScale: scale,
    from,
    to,
    currency: trial.currency,
    identity,
    flows: input.flows ?? [],
    basis: mapping.payload.basis,
    requiredNotes: mapping.payload.requiredNotes ?? [],
    mappingId: mapping.id,
    evidence: trial.evidenceHash,
    dimensionLabels,
    accounts,
    lines,
    tables,
    notes,
    issues,
    ...(input.comparisonId ? { comparisonId: input.comparisonId } : {}),
    ...(input.positionComparisonId
      ? { positionComparisonId: input.positionComparisonId }
      : {}),
    ...(input.comparisonReason
      ? { comparisonReason: input.comparisonReason }
      : {}),
  };
}
