import Decimal from 'decimal.js';
import { DateTime } from 'luxon';
import type { EntityManager } from 'typeorm';
import type { RegulatoryFrequency } from '@insurance-max/contracts';
import type { RegulatoryReturn } from '../entities/regulatory-return.entity';
import { activePostingBook } from '../../finance/accounting/general-ledger/finance-book-request';

const Money = Decimal.clone({ precision: 48 });

export function reportingPeriods(
  year: number,
  frequency: RegulatoryFrequency,
  zone: string,
  firstMonth = 1,
) {
  const first = DateTime.fromObject(
    { year, month: firstMonth, day: 1 },
    { zone },
  );
  if (!first.isValid || year < 1900 || year > 9998)
    throw new Error('Invalid reporting year or timezone.');
  const nextYear = first.plus({ years: 1 });
  if (frequency === 'EVENT_DRIVEN' || frequency === 'AD_HOC') return [];
  const step = {
    DAILY: { days: 1 },
    WEEKLY: { weeks: 1 },
    MONTHLY: { months: 1 },
    QUARTERLY: { months: 3 },
    SEMI_ANNUAL: { months: 6 },
    ANNUAL: { years: 1 },
  }[frequency];
  if (!step) throw new Error('Unsupported regulatory frequency.');
  const periods: { start: DateTime; end: DateTime }[] = [];
  for (let start = first; start < nextYear; start = start.plus(step)) {
    const end = DateTime.min(nextYear, start.plus(step))
      .minus({ days: 1 })
      .endOf('day');
    periods.push({ start, end });
  }
  return periods;
}

export function compareRegulatoryBasis(
  reported: string | null,
  posted: string | null,
  permitted: string,
) {
  const tolerance = new Money(permitted);
  if (!tolerance.isFinite() || tolerance.isNegative())
    throw new Error('Invalid regulatory reconciliation tolerance.');
  const difference =
    reported === null || posted === null
      ? null
      : new Money(reported).minus(posted).abs();
  return {
    reportedBasis: reported,
    financeBasis: posted,
    difference: difference?.toFixed() ?? null,
    tolerance: tolerance.toFixed(),
    status:
      difference === null
        ? 'MISSING_EVIDENCE'
        : difference.lte(tolerance)
          ? 'IN_BALANCE'
          : 'OUT_OF_BALANCE',
  };
}

export async function regulatoryLedgerBasis(
  m: EntityManager,
  record: RegulatoryReturn,
) {
  const [selected] = await m.query(
    "SELECT book_id FROM finance_operating_setups WHERE company_id=$1 AND book_role='PRIMARY' AND withdrawn_at IS NULL",
    [record.company_id],
  );
  if (!selected) return null;
  const book = await activePostingBook(
    m,
    record.company_id,
    'SHARE',
    selected.book_id,
  );
  const currency = record.currency_code ?? record.currency;
  if (!book || book.context.functionalCurrency !== currency) return null;
  const [mapping] = await m.query(
    `SELECT id,body FROM finance_plan_documents WHERE book_id=$1 AND kind='OBLIGATION' AND state='APPROVED'
      AND body->>'code'=$2 AND (body->>'effective')::date<=$3 ORDER BY (body->>'effective')::date DESC,created_at DESC LIMIT 1`,
    [
      book.book_id,
      record.return_code ?? record.report_definition_code,
      record.period_start,
    ],
  );
  if (!mapping) return null;
  const [source] = await m.query(
    `SELECT sum(l.functional_debit-l.functional_credit)::text net,array_agg(DISTINCT j.id) journals
      FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id
      WHERE j.book_id=$1 AND j.mode='LIVE' AND j.functional_currency=$2 AND j.accounting_date BETWEEN $3 AND $4 AND l.account_code=ANY($5::text[])`,
    [
      book.book_id,
      currency,
      record.period_start,
      record.period_end,
      mapping.body.accounts,
    ],
  );
  // An empty population is a verified zero only when the complete reporting period has been closed.
  if (source.net === null) {
    const [coverage] = await m.query(
      `SELECT NOT EXISTS(SELECT 1 FROM generate_series($2::date,$3::date,'1 day') AS calendar(stamp)
      WHERE NOT EXISTS(SELECT 1 FROM finance_foundation_periods p WHERE p.book_id=$1 AND p.mode='LIVE' AND p.state='CLOSED'
      AND p.period_kind='REGULAR' AND p.starts_on<=stamp AND p.ends_before>stamp)) complete`,
      [book.book_id, record.period_start, record.period_end],
    );
    if (!coverage.complete) return null;
  }
  return {
    amount: new Money(source.net ?? 0)
      .times(mapping.body.side === 'CREDIT' ? -1 : 1)
      .toFixed(),
    book: book.book_id,
    currency,
    mapping: mapping.id,
    accounts: mapping.body.accounts,
    journals: source.journals ?? [],
  };
}
