import { DateTime } from 'luxon';
import type { EntityManager } from 'typeorm';
import type { BudgetCategory } from '@insurance-max/contracts';
import {
  bookChart,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import { periodRates } from '../financial-reporting/report-scheduled-inputs';
import { Money, conflict, installed, sum } from './planning-controls';

// PostgreSQL numeric arrays are decoded as JavaScript numbers by the driver.
export const selectBudgetLines = `SELECT id,book_id,cycle,source,label,category,account,dimensions,original::text[],allocation::text[],revision,
    (SELECT t.body->>'code' FROM finance_plan_documents d JOIN finance_plan_documents t ON t.book_id=d.book_id
      AND t.id::text=d.body->>'typeId' AND t.kind='TYPE' AND t.state='APPROVED'
      WHERE d.id=finance_budget_lines.source AND d.book_id=finance_budget_lines.book_id) budget_type FROM finance_budget_lines`;
export interface BudgetLine {
  id: string;
  book_id: string;
  cycle: string;
  account: string;
  label: string;
  category: BudgetCategory;
  budget_type?: string | null;
  dimensions: Record<string, string>;
  original: string[];
  allocation: string[];
  revision: number;
}
export interface Cycle {
  id: string;
  book_id: string;
  starts: string;
  ends: string;
  warning: number;
  critical: number;
  currency: string;
  control: 'MONTHLY' | 'ANNUAL' | 'MONITOR';
  coverage: 'SELECTED' | 'COMPANY';
}
export async function cycleAt(
  m: EntityManager,
  book: string,
  date: string,
): Promise<Cycle | undefined> {
  return (
    await m.query(
      'SELECT *,starts::text,ends::text FROM finance_budget_cycles WHERE book_id=$1 AND $2 BETWEEN starts AND ends',
      [book, date],
    )
  )[0];
}
export async function datedBudget(
  m: EntityManager,
  book: string,
  through: string,
  currency?: string | null,
  branch?: string,
  visibility?: { key: string; values: string[] } | null,
) {
  const cycle = await cycleAt(m, book, through);
  if (!cycle || (currency && currency !== cycle.currency))
    return { cycle, budgets: [], unbudgetedActuals: [] };
  const visible = (line: { dimensions: Record<string, string> }) =>
    (!branch || line.dimensions.BRANCH === branch) &&
    (!visibility ||
      visibility.values.includes(line.dimensions[visibility.key]));
  const lines: BudgetLine[] = await m.query(
    selectBudgetLines +
      ' WHERE cycle=$1 AND EXISTS(SELECT 1 FROM finance_plan_documents src WHERE src.id=finance_budget_lines.source AND src.day<=$2) ORDER BY label,id',
    [cycle.id, through],
  );
  return {
    cycle,
    budgets: (
      await bookPositions(m, lines.filter(visible), [cycle], through, through)
    ).map((line) => ({
      ...line,
      periodOriginal: line.original[monthSlot(cycle.starts, through)] ?? '0',
    })),
    unbudgetedActuals: (
      await unbudgetedActuals(m, book, [cycle], visibility ?? null, {
        from: through.slice(0, 7) + '-01',
        to: through,
      })
    ).filter(visible),
  };
}
export function monthSlot(start: string, day: string) {
  return (
    (Number(day.slice(0, 4)) - Number(start.slice(0, 4))) * 12 +
    Number(day.slice(5, 7)) -
    Number(start.slice(5, 7))
  );
}
export async function budgetLine(
  m: EntityManager,
  c: Cycle,
  account: string,
  dims: Record<string, string>,
  mustCover = false,
): Promise<BudgetLine | undefined> {
  const [line] = await m.query(
    selectBudgetLines +
      ' WHERE cycle=$1 AND account=$2 AND $3::jsonb @> dimensions FOR UPDATE',
    [c.id, account, JSON.stringify(dims)],
  );
  if (!line && mustCover && c.control !== 'MONITOR') {
    const [enrolled] = await m.query(
      'SELECT 1 FROM finance_budget_lines WHERE cycle=$1 AND account=$2 LIMIT 1',
      [c.id, account],
    );
    if (c.coverage === 'COMPANY' || enrolled)
      conflict(
        'No approved budget allocation covers account ' +
          account +
          ' and these dimensions.',
      );
  }
  return line;
}
export async function balances(
  m: EntityManager,
  line: BudgetLine,
  c: Cycle,
  month?: number,
) {
  const start =
    month === undefined
      ? c.starts
      : DateTime.fromISO(c.starts).plus({ months: month }).toISODate()!;
  const end =
    month === undefined
      ? c.ends
      : DateTime.fromISO(start).endOf('month').toISODate()!;
  const [totals] = await m.query(
    `SELECT (SELECT coalesce(sum(amount),0)::text FROM finance_budget_actuals WHERE line_id=$1 AND day BETWEEN $2 AND $3) actual,
    (SELECT coalesce(sum(open_amount),0)::text FROM finance_budget_open_at(ARRAY[$1::uuid],$3::date)) committed`,
    [line.id, start, end],
  );
  const allocation =
    month === undefined
      ? sum(line.allocation)
      : new Money(line.allocation[month]);
  return figures(
    allocation.toFixed(),
    totals.actual,
    totals.committed,
    c,
    line.category,
  );
}
export async function bookPositions(
  m: EntityManager,
  lines: BudgetLine[],
  cycles: Cycle[],
  month?: string,
  through?: string,
) {
  const ids = lines.map((l) => l.id),
    start = month ? month.slice(0, 7) + '-01' : null;
  const end =
    through ??
    (start ? DateTime.fromISO(start).endOf('month').toISODate() : null);
  const rows = await m.query(
    `SELECT l.id,coalesce(a.total,0)::text actual,coalesce(r.total,0)::text committed,
      CASE WHEN $4::date IS NOT NULL THEN (
        SELECT (l.original[extract(month FROM age($2::date,date_trunc('month',c.starts)::date))::int+1] + coalesce(sum(
          (doc.body->'months'->>extract(month FROM age($2::date,date_trunc('month',c.starts)::date))::int)::numeric
          * CASE WHEN doc.kind='TRANSFER' AND doc.body->>'line'=l.id::text THEN -1 ELSE 1 END),0))::text
        FROM finance_budget_cycles c LEFT JOIN finance_plan_documents doc ON doc.book_id=l.book_id AND doc.kind IN ('TRANSFER','REVISION')
          AND doc.state='APPROVED' AND doc.day<=$4 AND (doc.body->>'line'=l.id::text OR doc.body->>'to'=l.id::text)
        WHERE c.id=l.cycle GROUP BY c.starts)
      END as_of_allocation FROM finance_budget_lines l
    LEFT JOIN (SELECT line_id,sum(amount) total FROM finance_budget_actuals WHERE line_id=ANY($1::uuid[]) AND ($2::date IS NULL OR day BETWEEN $2 AND $3) GROUP BY line_id) a ON a.line_id=l.id
    LEFT JOIN (SELECT line_id,sum(open_amount) total FROM finance_budget_open_at($1,$3::date) GROUP BY line_id) r ON r.line_id=l.id
    WHERE l.id=ANY($1::uuid[])`,
    [ids, start, end, through ?? null],
  );
  const totals = new Map<
    string,
    { actual: string; committed: string; as_of_allocation: string | null }
  >(
    rows.map(
      (r: {
        id: string;
        actual: string;
        committed: string;
        as_of_allocation: string | null;
      }) => [r.id, r],
    ),
  );
  const years = new Map(cycles.map((c) => [c.id, c]));
  return lines.map((line) => {
    const c = years.get(line.cycle)!,
      row = totals.get(line.id)!;
    return {
      ...line,
      ...figures(
        start
          ? (row.as_of_allocation ??
              line.allocation[monthSlot(c.starts, start)])
          : sum(line.allocation).toFixed(),
        row.actual,
        row.committed,
        c,
        line.category,
      ),
    };
  });
}
export async function unbudgetedActuals(
  m: EntityManager,
  book: string,
  cycles: Cycle[],
  visibility: { key: string; values: string[] } | null,
  period?: { from: string; to: string },
) {
  if (!cycles.length) return [];
  const rows: {
    cycle: string;
    account: string;
    label: string;
    category: BudgetCategory;
    dimensions: Record<string, string>;
    actual: string;
    id: string;
  }[] = await m.query(
    `
    WITH unmatched AS (
      SELECT c.id AS cycle,e.account_code AS account,a.name AS label,
        CASE a.type WHEN 'INCOME' THEN 'REVENUE' WHEN 'ASSET' THEN 'CAPITAL' ELSE 'OPERATING' END AS category,
        jsonb_strip_nulls(jsonb_build_object('BRANCH',e.dimensions->'BRANCH','DEPARTMENT',e.dimensions->'DEPARTMENT',
          'PRODUCT',e.dimensions->'PRODUCT','COST_CENTRE',e.dimensions->'COST_CENTRE')) AS dimensions,
        (e.functional_debit-e.functional_credit)*CASE WHEN a.type='INCOME' THEN -1 ELSE 1 END AS amount
      FROM finance_budget_cycles c JOIN finance_foundation_journals j ON j.book_id=c.book_id AND j.mode='LIVE' AND j.accounting_date BETWEEN c.starts AND c.ends
      JOIN finance_foundation_lines e ON e.journal_id=j.id
      JOIN finance_foundation_documents ctx ON ctx.id=j.context_id
      JOIN finance_configuration_releases chart ON chart.id=(ctx.payload->>'chartReleaseId')::uuid
      JOIN LATERAL jsonb_to_recordset(chart.payload#>'{proposal,accounts}') AS a(code text,name text,type text) ON a.code=e.account_code
      WHERE c.book_id=$1 AND c.id=ANY($4::uuid[]) AND ($2::text IS NULL OR e.dimensions->>$2=ANY($3::text[]))
      AND ($5::date IS NULL OR j.accounting_date BETWEEN $5 AND $6::date)
      AND NOT EXISTS (SELECT 1 FROM finance_budget_lines l WHERE l.cycle=c.id AND l.account=e.account_code AND e.dimensions @> l.dimensions
        AND ($6::date IS NULL OR EXISTS (SELECT 1 FROM finance_plan_documents src WHERE src.id=l.source AND src.day<=$6)))
      AND (a.type IN ('EXPENSE','INCOME') OR (a.type='ASSET' AND (
        EXISTS (SELECT 1 FROM finance_budget_lines l WHERE l.cycle=c.id AND l.category='CAPITAL' AND l.account=e.account_code)
        OR EXISTS (SELECT 1 FROM finance_fa_documents f WHERE f.book_id=c.book_id AND f.kind='CATEGORY' AND f.state='POSTED'
          AND f.effective_date<=j.accounting_date AND f.plan#>>'{master,policy,accounts,asset}'=e.account_code)
        OR EXISTS (SELECT 1 FROM finance_ap_records ap JOIN finance_foundation_journals origin ON origin.candidate_id=ap.candidate_id
          WHERE origin.id=coalesce(j.reversal_of,j.id) AND ap.book_id=c.book_id AND ap.kind IN ('BILL','CREDIT','DEBIT')
          AND ap.data#>'{details,lines}' @> jsonb_build_array(jsonb_build_object('role',e.role_code)))
      )))
    )
    SELECT cycle,account,max(label) label,category,dimensions,sum(amount)::text actual,
      concat('unbudgeted/',cycle,'/',account,'/',category,'/',md5(dimensions::text)) id
    FROM unmatched GROUP BY cycle,account,category,dimensions ORDER BY cycle,account,category,dimensions
  `,
    [
      book,
      visibility?.key ?? null,
      visibility?.values ?? [],
      cycles.map((c) => c.id),
      period?.from ?? null,
      period?.to ?? null,
    ],
  );
  const years = new Map(cycles.map((c) => [c.id, c]));
  return rows.map((row) => ({
    ...row,
    ...figures('0', row.actual, '0', years.get(row.cycle)!, row.category),
    original: [] as string[],
    unbudgeted: true as const,
  }));
}
export function figures(
  allocated: string,
  actual: string,
  committed: string,
  c: Pick<Cycle, 'warning' | 'critical'>,
  category: BudgetCategory = 'OPERATING',
) {
  const budget = new Money(allocated),
    spent = new Money(actual),
    used = spent.plus(committed);
  const revenue = category === 'REVENUE';
  const pct = budget.isZero() ? null : used.times(100).div(budget);
  return {
    allocated: budget.toFixed(),
    actual: spent.toFixed(),
    committed: new Money(committed).toFixed(),
    available: (revenue
      ? Money.max(0, budget.minus(spent))
      : budget.minus(used)
    ).toFixed(),
    variance: (revenue ? spent.minus(budget) : budget.minus(spent)).toFixed(),
    utilization: pct?.toFixed(2) ?? null,
    warning: revenue
      ? spent.gt(budget)
        ? 'ABOVE_TARGET'
        : spent.lt(budget)
          ? 'BELOW_TARGET'
          : budget.isZero()
            ? 'NO_TARGET'
            : 'TARGET_MET'
      : used.gt(budget)
        ? 'OVER'
        : pct?.gte(c.critical)
          ? 'CRITICAL'
          : pct?.gte(c.warning)
            ? 'WARNING'
            : 'NORMAL',
  };
}
function uncovered(increase: string, balanceAfter: string) {
  return Money.min(increase, Money.max(0, new Money(balanceAfter).neg()));
}
export async function previewPurchase(
  m: EntityManager,
  line: BudgetLine,
  c: Cycle,
  date: string,
  requested: string,
  branch?: string,
) {
  const pos = await balances(
    m,
    line,
    c,
    c.control === 'MONTHLY' ? monthSlot(c.starts, date) : undefined,
  );
  const after = new Money(pos.available).minus(requested).toFixed();
  const shortfall = uncovered(requested, after);
  const dims = branch
    ? { ...line.dimensions, BRANCH: branch }
    : line.dimensions;
  const [uncoveredYear] = await m.query(
    `SELECT c.starts::text AS starts FROM finance_budget_cycles c WHERE c.book_id=$1 AND c.starts>$2
    AND c.coverage='COMPANY' AND c.control<>'MONITOR' AND NOT EXISTS (SELECT 1 FROM finance_budget_lines l
    WHERE l.cycle=c.id AND l.account=$3 AND $4::jsonb @> l.dimensions) ORDER BY c.starts LIMIT 1`,
    [c.book_id, date, line.account, JSON.stringify(dims)],
  );
  return {
    ...pos,
    requested,
    balanceAfter: after,
    uncoveredYear: uncoveredYear?.starts ?? null,
    shortfall: shortfall.toFixed(),
    period:
      c.control === 'MONTHLY' ? date.slice(0, 7) : c.starts + ' to ' + c.ends,
    decision: uncoveredYear
      ? 'ALLOCATION_REQUIRED'
      : c.control === 'MONITOR'
        ? 'MONITOR'
        : shortfall.gt(0)
          ? 'OVERRIDE_REQUIRED'
          : 'AVAILABLE',
  };
}
async function guard(
  m: EntityManager,
  c: Cycle,
  line: BudgetLine,
  day: string,
  increase: string,
  source: string,
) {
  if (
    c.control === 'MONITOR' ||
    line.category === 'REVENUE' ||
    new Money(increase).lte(0)
  )
    return;
  const f = await balances(
    m,
    line,
    c,
    c.control === 'MONTHLY' ? monthSlot(c.starts, day) : undefined,
  );
  const excess = uncovered(increase, f.available);
  if (excess.isZero()) return;
  const allowed = await m.query(
    `WITH consumed AS (UPDATE finance_budget_overrides SET used=used+$4,last_used_at=now() WHERE book_id=$1 AND line_id=$2 AND source=$3 AND used+$4<=amount RETURNING document) SELECT document FROM consumed`,
    [c.book_id, line.id, source, excess.toFixed()],
  );
  if (!allowed.length) {
    const peers: BudgetLine[] = await m.query(
      selectBudgetLines +
        " WHERE cycle=$1 AND category<>'REVENUE' AND (dimensions->>'DEPARTMENT') IS NOT DISTINCT FROM $2",
      [c.id, line.dimensions.DEPARTMENT ?? null],
    );
    const scope = await bookPositions(
      m,
      peers,
      [c],
      c.control === 'MONTHLY' ? day : undefined,
    );
    const combined = sum(scope.map((l) => l.available));
    conflict(
      'Insufficient budget for ' +
        line.label +
        '. Line shortfall ' +
        c.currency +
        ' ' +
        excess.toFixed() +
        '. Department balance after request ' +
        c.currency +
        ' ' +
        combined.toFixed() +
        '. Obtain an independent override for this transaction.',
    );
  }
}
export async function reserve(
  m: EntityManager,
  c: Cycle,
  line: BudgetLine,
  source: string,
  item: string,
  day: string,
  qty: string,
  total: string,
  currency: string,
  scale: number,
  rate: string,
  requestId?: string,
  credit = '0',
  historical = false,
) {
  await m.query(
    `INSERT INTO finance_budget_reservations(book_id,line_id,source,item,day,quantity,remaining_qty,amount,remaining,currency,scale,rate,request_id)
    VALUES($1,$2,$3,$4,$5,$6,$6,$7,$7,$8,$9,$10,$11)`,
    [
      c.book_id,
      line.id,
      source,
      item,
      day,
      qty,
      total,
      currency,
      scale,
      rate,
      requestId ?? null,
    ],
  );
  if (!historical)
    await guard(
      m,
      c,
      line,
      day,
      new Money(total).minus(credit).toFixed(),
      source,
    );
}
async function orderInCycle(
  m: EntityManager,
  b: ActivePostingBook,
  r: any,
  c: Cycle,
  backfill: boolean,
  strict: boolean,
) {
  const reserveDay = r.doc_date < c.starts ? c.starts : r.doc_date;
  const chart = await bookChart(m, b),
    scale = b.context.currencyScales[c.currency];
  let rate: string | undefined;
  for (const item of r.data.details.lines) {
    const account = chart.roles.find((x) => x.code === item.role)?.accountCode;
    if (!account) conflict('The purchase account is unavailable.');
    const line = await budgetLine(
      m,
      c,
      account,
      r.data.dimensions ?? {},
      !backfill,
    );
    if (!line) {
      if (!backfill && r.data.details.budgetRequestId)
        conflict(
          'The linked purchase request requires a matching allocation on this order.',
        );
      if (strict) {
        const [billed] = await m.query(
          `SELECT coalesce(sum(CASE WHEN j.reversal_of IS NULL THEN q.quantity ELSE -q.quantity END),0)::text quantity
          FROM finance_ap_order_quantities q JOIN finance_ap_records ap ON ap.id=q.document_id AND ap.kind='BILL'
          JOIN finance_foundation_journals original ON original.book_id=q.book_id AND original.candidate_id=ap.candidate_id AND original.mode='LIVE'
          JOIN finance_foundation_journals j ON j.book_id=q.book_id AND j.mode='LIVE' AND (j.id=original.id OR j.reversal_of=original.id)
          WHERE q.book_id=$1 AND q.order_id=$2 AND q.item=$3 AND j.accounting_date<=$4`,
          [b.book_id, r.id, item.item, c.ends],
        );
        if (new Money(item.quantity).gt(billed.quantity))
          conflict(
            'Allocate account ' +
              account +
              ' for open purchase order ' +
              r.reference +
              ' before activating company-wide budget controls.',
          );
      }
      continue;
    }
    const [existing] = await m.query(
      'SELECT 1 FROM finance_budget_reservations WHERE book_id=$1 AND source=$2 AND item=$3 AND line_id=$4',
      [b.book_id, r.id, item.item, line.id],
    );
    if (existing) continue;
    rate ??= (
      await periodRates(m, b, r.doc_date, r.doc_date, r.currency, c.currency)
    ).closingRate;
    const qty = new Money(item.quantity);
    const value = new Money(item.net)
      .plus(item.vat)
      .minus(item.recoverableVat)
      .times(rate)
      .toDecimalPlaces(scale);
    const request = r.data.details.budgetRequestId;
    let credit = '0';
    if (request && !backfill) {
      const [prior] = await m.query(
        'SELECT *,day::text FROM finance_budget_reservations WHERE book_id=$1 AND source=$2 AND line_id=$3 FOR UPDATE',
        [b.book_id, request, line.id],
      );
      if (
        !prior ||
        prior.day > r.doc_date ||
        new Money(prior.remaining).lt(value)
      )
        conflict(
          'The linked purchase request has insufficient reserved funds for this line.',
        );
      await m.query(
        'UPDATE finance_budget_reservations SET remaining=remaining-$3 WHERE book_id=$1 AND source=$2',
        [b.book_id, request, value.toFixed()],
      );
      credit = value.toFixed();
    }
    await reserve(
      m,
      c,
      line,
      r.id,
      item.item,
      reserveDay,
      qty.toFixed(),
      value.toFixed(),
      r.currency,
      scale,
      rate,
      request,
      credit,
      !!backfill,
    );
    if (backfill) {
      const historical = await m.query(
        `SELECT j.id journal,j.reversal_of,q.quantity FROM finance_ap_order_quantities q
        JOIN finance_ap_records ap ON ap.book_id=q.book_id AND ap.id=q.document_id AND ap.kind='BILL'
        JOIN finance_foundation_journals original ON original.book_id=q.book_id AND original.candidate_id=ap.candidate_id AND original.mode='LIVE'
        JOIN finance_foundation_journals j ON j.book_id=original.book_id AND j.mode='LIVE' AND (j.id=original.id OR j.reversal_of=original.id)
        WHERE q.book_id=$1 AND q.order_id=$2 AND q.item=$3 ORDER BY j.sequence`,
        [b.book_id, r.id, item.item],
      );
      const [reservation] = await m.query(
        'SELECT id FROM finance_budget_reservations WHERE book_id=$1 AND source=$2 AND item=$3 AND line_id=$4',
        [b.book_id, r.id, item.item, line.id],
      );
      let openUnits = qty,
        openValue = value;
      const settled = new Map<string, string>();
      for (const h of historical) {
        const units = new Money(h.quantity).times(h.reversal_of ? -1 : 1);
        const accrued = h.reversal_of
          ? new Money(settled.get(h.reversal_of)!).neg()
          : units.eq(openUnits)
            ? openValue
            : value.times(units).div(qty).toDecimalPlaces(scale);
        openUnits = openUnits.minus(units);
        openValue = openValue.minus(accrued);
        settled.set(h.journal, accrued.toFixed());
        await m.query(
          'INSERT INTO finance_budget_settlements(journal,reservation,quantity,amount) VALUES($1,$2,$3,$4)',
          [h.journal, reservation.id, units.toFixed(), accrued.toFixed()],
        );
      }
      await m.query(
        'UPDATE finance_budget_reservations SET remaining_qty=$2,remaining=$3 WHERE id=$1',
        [reservation.id, openUnits.toFixed(), openValue.toFixed()],
      );
    }
  }
}
async function nextCycles(
  m: EntityManager,
  book: string,
  date: string,
): Promise<Cycle[]> {
  return m.query(
    'SELECT *,starts::text,ends::text FROM finance_budget_cycles WHERE book_id=$1 AND starts>$2 ORDER BY finance_budget_cycles.starts',
    [book, date],
  );
}
const companyBlocking = (c: Cycle) =>
  c.coverage === 'COMPANY' && c.control !== 'MONITOR';
export async function reserveOrder(
  m: EntityManager,
  b: ActivePostingBook,
  r: any,
) {
  if (!(await installed(m))) return;
  const current = await cycleAt(m, b.book_id, r.doc_date);
  if (current) await orderInCycle(m, b, r, current, false, false);
  for (const c of await nextCycles(m, b.book_id, r.doc_date))
    await orderInCycle(m, b, r, c, true, companyBlocking(c));
}
type RequestReservation = BudgetLine & {
  origin_id: string;
  request_day: string;
  request_title: string;
  remaining: string;
};
async function carryRequest(
  m: EntityManager,
  c: Cycle,
  r: RequestReservation,
  strict: boolean,
) {
  const line = await budgetLine(m, c, r.account, r.dimensions);
  if (!line) {
    if (strict && new Money(r.remaining).gt(0))
      conflict(
        'Allocate account ' +
          r.account +
          ' for open purchase request ' +
          r.request_title +
          ' before activating company-wide budget controls.',
      );
    return;
  }
  await m.query(
    `INSERT INTO finance_budget_reservations(book_id,line_id,source,item,day,quantity,remaining_qty,amount,remaining,currency,scale,rate)
    SELECT book_id,$2,source,item,greatest(day,$3::date),quantity,remaining_qty,amount,remaining,currency,scale,rate
    FROM finance_budget_reservations WHERE id=$1 ON CONFLICT(book_id,line_id,source,item) DO NOTHING`,
    [r.origin_id, line.id, c.starts],
  );
}
async function requestOrigins(
  m: EntityManager,
  book: string,
  end: string,
  source?: string,
): Promise<RequestReservation[]> {
  return m.query(
    `SELECT l.*,l.dimensions || jsonb_strip_nulls(jsonb_build_object('BRANCH',d.branch)) AS dimensions,r.id origin_id,d.day::text request_day,d.title request_title,finance_budget_request_open(d.book_id,d.id,r.amount,$2,setup.timezone)::text remaining FROM finance_plan_documents d
    JOIN LATERAL (SELECT timezone FROM finance_operating_setups WHERE book_id=d.book_id ORDER BY withdrawn_at DESC NULLS FIRST LIMIT 1) setup ON true
    JOIN finance_budget_reservations r ON r.book_id=d.book_id AND r.source=d.id AND r.line_id=(d.body->>'line')::uuid
    JOIN finance_budget_lines l ON l.id=r.line_id WHERE d.book_id=$1 AND d.kind='REQUEST' AND d.day<=$2 AND
      (($3::uuid IS NULL AND d.state IN ('APPROVED','CANCELLED')) OR d.id=$3)`,
    [book, end, source ?? null],
  );
}
export async function carryNewRequest(
  m: EntityManager,
  c: Cycle,
  source: string,
  date: string,
) {
  const [r] = await requestOrigins(m, c.book_id, date, source);
  if (!r) conflict('The approved request needs an opening reservation.');
  for (const next of await nextCycles(m, c.book_id, date))
    await carryRequest(m, next, r, companyBlocking(next));
}
export async function synchronizeCommitments(
  m: EntityManager,
  b: ActivePostingBook,
  c: Cycle,
  strict = companyBlocking(c),
) {
  for (const r of await requestOrigins(m, b.book_id, c.ends)) {
    if (r.request_day < c.starts) await carryRequest(m, c, r, strict);
  }
  const orders = await m.query(
    `SELECT o.*,o.doc_date::text FROM finance_ap_records o WHERE o.book_id=$1 AND o.kind='ORDER' AND o.doc_date<=$2 AND
       (o.state='APPROVED' OR (o.state='CANCELLED' AND EXISTS(SELECT 1 FROM finance_ap_events e WHERE e.book_id=o.book_id AND e.record_id=o.id
          AND e.action='VOID_PURCHASE' AND (e.at AT TIME ZONE $3)::date>$2))) ORDER BY o.doc_date,o.id`,
    [b.book_id, c.ends, b.timezone],
  );
  for (const order of orders) await orderInCycle(m, b, order, c, true, strict);
}
export async function releaseOrder(
  m: EntityManager,
  book: string,
  source: string,
) {
  if (!(await installed(m))) return;
  const rows = await m.query(
    'SELECT * FROM finance_budget_reservations WHERE book_id=$1 AND source=$2 FOR UPDATE',
    [book, source],
  );
  const restored = new Set<string>();
  for (const r of rows) {
    if (r.request_id && !restored.has(r.item)) {
      await m.query(
        `UPDATE finance_budget_reservations a SET remaining=a.remaining+$3 FROM finance_plan_documents d
      WHERE d.id=a.source AND d.state='APPROVED' AND a.book_id=$1 AND a.source=$2`,
        [book, r.request_id, r.remaining],
      );
      restored.add(r.item);
    }
    await m.query(
      'UPDATE finance_budget_reservations SET remaining=0,remaining_qty=0 WHERE id=$1',
      [r.id],
    );
  }
}
export async function settleBudgetJournal(
  m: EntityManager,
  book: string,
  journal: string,
) {
  if (!(await installed(m))) return;
  const [j] = await m.query(
    `SELECT j.*,j.accounting_date::text AS day,ap.id ap_id,ap.data,ap.kind ap_kind FROM finance_foundation_journals j
    LEFT JOIN finance_ap_records ap ON ap.candidate_id=j.candidate_id AND ap.book_id=j.book_id WHERE j.id=$1 AND j.book_id=$2 AND j.mode='LIVE'`,
    [journal, book],
  );
  if (!j) return;
  const changes = new Map<
    string,
    {
      line: BudgetLine;
      cycle: Cycle;
      day: string;
      net: InstanceType<typeof Money>;
    }
  >();
  const collect = (line: BudgetLine, c: Cycle, day: string, value: string) => {
    const key = line.id + (c.control === 'MONTHLY' ? day.slice(0, 7) : '');
    const cell = changes.get(key) ?? { line, cycle: c, day, net: new Money(0) };
    cell.net = cell.net.plus(value);
    changes.set(key, cell);
  };
  let settlements: any[] = [];
  if (j.reversal_of) {
    settlements = await m.query(
      `SELECT r.*,r.day::text, -s.quantity qty,-s.amount released FROM finance_budget_settlements s JOIN finance_budget_reservations r ON r.id=s.reservation WHERE s.journal=$1`,
      [j.reversal_of],
    );
  } else if (j.ap_kind === 'BILL' && j.data.orderId) {
    settlements = await m.query(
      `SELECT r.*,r.day::text,q.quantity qty,CASE WHEN q.quantity=r.remaining_qty THEN r.remaining ELSE round(r.amount*q.quantity/r.quantity,r.scale) END released
      FROM finance_ap_order_quantities q JOIN finance_budget_reservations r ON r.book_id=q.book_id AND r.source=q.order_id AND r.item=q.item WHERE q.book_id=$1 AND q.document_id=$2 FOR UPDATE OF r`,
      [book, j.ap_id],
    );
  }
  for (const s of settlements) {
    await m.query(
      'UPDATE finance_budget_reservations SET remaining_qty=remaining_qty-$2,remaining=remaining-$3 WHERE id=$1',
      [s.id, s.qty, s.released],
    );
    await m.query(
      'INSERT INTO finance_budget_settlements(journal,reservation,quantity,amount) VALUES($1,$2,$3,$4)',
      [journal, s.id, s.qty, s.released],
    );
    const c = await cycleAt(m, book, s.day),
      [line] = await m.query(selectBudgetLines + ' WHERE id=$1', [s.line_id]);
    if (c && j.day >= c.starts && j.day <= c.ends)
      collect(line, c, j.day, new Money(s.released).neg().toFixed());
  }
  const c = await cycleAt(m, book, j.day);
  if (c) {
    const rows = await m.query(
      `SELECT l.account_code,l.role_code,l.dimensions,(l.functional_debit-l.functional_credit)::text net,
      (SELECT a->>'type' FROM finance_configuration_releases r CROSS JOIN LATERAL jsonb_array_elements(r.payload#>'{proposal,accounts}') a
        WHERE r.id=(ctx.payload->>'chartReleaseId')::uuid AND a->>'code'=l.account_code LIMIT 1) type
      FROM finance_foundation_lines l JOIN finance_foundation_documents ctx ON ctx.id=$2 WHERE l.journal_id=$1`,
      [journal, j.context_id],
    );
    for (const r of rows) {
      const purchasedAsset =
        r.type === 'ASSET' &&
        j.data?.details?.lines?.some(
          (i: { role: string }) => i.role === r.role_code,
        );
      const enrolledCapital =
        r.type === 'ASSET' &&
        (
          await m.query(
            "SELECT 1 FROM finance_budget_lines WHERE cycle=$1 AND account=$2 AND category='CAPITAL' LIMIT 1",
            [c.id, r.account_code],
          )
        ).length > 0;
      const line = await budgetLine(
        m,
        c,
        r.account_code,
        r.dimensions,
        (r.type === 'EXPENSE' || purchasedAsset || enrolledCapital) &&
          new Money(r.net).gt(0),
      );
      if (line)
        collect(
          line,
          c,
          j.day,
          new Money(r.net)
            .times(line.category === 'REVENUE' ? -1 : 1)
            .toFixed(),
        );
    }
  }
  for (const { line, cycle, net, day } of changes.values())
    await guard(m, cycle, line, day, net.toFixed(), j.ap_id ?? j.candidate_id);
}
