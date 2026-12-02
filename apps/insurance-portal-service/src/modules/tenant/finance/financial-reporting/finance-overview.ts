import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { FinancialAccount, FinancialLine } from '@insurance-max/contracts';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import { assetRegister } from '../assets/fixed-assets/fixed-asset-reports';
import { net } from '../assets/fixed-assets/fixed-asset.types';
import {
  bookPositions,
  cycleAt,
  selectBudgetLines,
  unbudgetedActuals,
  type BudgetLine,
} from '../planning/budget-ledger';
import { statements } from './report-statements';
import { day, invalid, Money } from './report-validation';
import type { Visibility } from './report-archive';
import {
  overviewAttention,
  type ApprovalVisibility,
} from './overview-attention';
import { positions as cashPosition } from '../cash-bank/cash-bank-reports';

export interface OverviewFilter {
  from: string;
  to: string;
  branch?: string;
  currency?: string;
}
export async function financeOverview(
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  visibility: Visibility,
  q: OverviewFilter,
  permissions: string[],
  approvalGrants: ApprovalVisibility,
) {
  const from = day(q.from),
    to = day(q.to);
  if (from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000)
    invalid('Select an inclusive reporting period of up to one year.');
  const currency = q.currency || null;
  if (currency && b.context.currencyScales[currency] === undefined)
    invalid('Choose a book currency.');
  const fields = await documentDimensionFields(m, b.company_id, b.book_id);
  const branches = (
    fields.find((f) => f.code === 'BRANCH')?.options ?? []
  ).filter(
    (o) =>
      visibility?.dimension !== 'BRANCH' || visibility.values.includes(o.value),
  );
  if (q.branch && !branches.some((o) => o.value === q.branch))
    throw new ForbiddenException(
      'This branch is outside the reporting selection.',
    );
  const branch = q.branch
    ? [q.branch]
    : visibility?.dimension === 'BRANCH'
      ? visibility.values
      : null;
  const departments =
    visibility?.dimension === 'DEPARTMENT' ? visibility.values : null;
  const visible = (dims: Record<string, string> = {}) =>
    (!branch || branch.includes(dims.BRANCH)) &&
    (!departments || departments.includes(dims.DEPARTMENT));
  const bind = [b.book_id, from, to, branch, departments, currency];
  const glWhere = `j.book_id=$1 AND j.mode='LIVE' AND j.accounting_date BETWEEN $2 AND $3 AND ($4::text[] IS NULL OR l.dimensions->>'BRANCH'=ANY($4)) AND ($5::text[] IS NULL OR l.dimensions->>'DEPARTMENT'=ANY($5)) AND ($6::text IS NULL OR j.transaction_currency=$6)`;
  const [mapping] = await m.query(
    "SELECT id,payload FROM finance_fr_documents WHERE book_id=$1 AND kind='MAPPING' AND state='APPROVED' AND starts<=$2 ORDER BY starts DESC,version DESC LIMIT 1",
    [b.book_id, from],
  );
  const lines: FinancialLine[] = await m.query(
    `SELECT j.id journal,j.journal_no reference,j.accounting_date::text AS day,l.account_code account,l.functional_debit::text debit,l.functional_credit::text credit,l.dimensions,false opening FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE ${glWhere} ORDER BY j.accounting_date,j.sequence,l.line_key`,
    bind,
  );
  const accounts: FinancialAccount[] = mapping?.payload.accounts ?? [];
  const mappingReady =
    !!mapping &&
    lines.every((l) => accounts.some((acc) => acc.account === l.account));
  const profit = mappingReady
    ? statements(accounts, lines, []).tables.profit
    : null;
  const ar =
    b.book_role === 'PRIMARY'
      ? await m.query(
          `WITH balances AS (SELECT i.id,i.invoice_no,i.due_date,i.currency,sum(h.delta) balance FROM invoices i JOIN finance_ar_native_balance_changes h ON h.invoice_id=i.id
    WHERE i.company_id=$1 AND h.effective_on<=$2 AND ($3::text[] IS NULL OR coalesce(i.finance_dimensions->>'BRANCH',i.branch_id::text)=ANY($3))
    AND ($4::text[] IS NULL OR i.finance_dimensions->>'DEPARTMENT'=ANY($4)) AND ($5::text IS NULL OR i.currency=$5)
    GROUP BY i.id HAVING sum(h.delta)>0) SELECT id,invoice_no reference,due_date::text AS day,currency,balance::text amount,due_date<$2 AS overdue FROM balances ORDER BY due_date,invoice_no`,
          [b.company_id, to, branch, departments, currency],
        )
      : [];
  const ap = await m.query(
    `SELECT i.id,i.reference,i.party,i.currency,i.due_date::text AS day,sum(v.amount)::text amount,(i.due_date<$2 AND sum(v.amount)>0) AS overdue
    FROM finance_ap_movements v JOIN finance_ap_status d ON d.id=v.document_id JOIN finance_ap_records i ON i.id=v.item_id
    WHERE v.book_id=$1 AND d.posted_date<=$2 AND i.kind NOT IN ('ADVANCE','IMPREST') AND ($3::text[] IS NULL OR i.data#>>'{dimensions,BRANCH}'=ANY($3))
    AND ($4::text[] IS NULL OR i.data#>>'{dimensions,DEPARTMENT}'=ANY($4)) AND ($5::text IS NULL OR i.currency=$5) GROUP BY i.id HAVING sum(v.amount)<>0 ORDER BY i.due_date,i.reference`,
    [b.book_id, to, branch, departments, currency],
  );
  const assets = (await assetRegister(m, b.book_id, to))
    .filter(
      (x) =>
        visible(x.dimensions) &&
        (!currency || currency === b.context.functionalCurrency) &&
        x.status === 'ACTIVE',
    )
    .map((x) => ({
      reference: x.code,
      label: x.name,
      amount: net(x).toFixed(),
      currency: b.context.functionalCurrency,
    }));
  const cash = departments
    ? []
    : (await cashPosition({ m, b, a }, to)).filter(
        (x: { branch: string; currency: string }) =>
          (!branch || branch.includes(x.branch)) &&
          (!currency || currency === x.currency),
      );
  const cycle = await cycleAt(m, b.book_id, to);
  const budgetLines: BudgetLine[] = cycle
    ? await m.query(
        selectBudgetLines +
          ' WHERE cycle=$1 AND EXISTS(SELECT 1 FROM finance_plan_documents src WHERE src.id=finance_budget_lines.source AND src.day<=$2) ORDER BY label,id',
        [cycle.id, to],
      )
    : [];
  const budget =
    cycle && (!currency || currency === cycle.currency)
      ? [
          ...(await bookPositions(
            m,
            budgetLines.filter((l) => visible(l.dimensions)),
            [cycle],
            to,
            to,
          )),
          ...(
            await unbudgetedActuals(
              m,
              b.book_id,
              [cycle],
              visibility
                ? { key: visibility.dimension, values: visibility.values }
                : null,
              { from: to.slice(0, 7) + '-01', to },
            )
          ).filter((l) => visible(l.dimensions)),
        ]
      : [];
  const attention = await overviewAttention(
    m,
    b,
    a,
    permissions,
    branch,
    departments,
    approvalGrants,
  );
  const totals = (rows: { currency: string; amount: string }[]) =>
    Object.entries(
      rows.reduce<Record<string, string>>((t, r) => {
        t[r.currency] = new Money(t[r.currency] ?? 0).plus(r.amount).toFixed();
        return t;
      }, {}),
    ).map(([currency, amount]) => ({ currency, amount }));
  return {
    from,
    to,
    branch: q.branch ?? null,
    branches,
    currencies: Object.keys(b.context.currencyScales),
    functionalCurrency: b.context.functionalCurrency,
    budgetCurrency: cycle?.currency ?? b.context.functionalCurrency,
    scope: visibility?.dimension ?? 'COMPANY',
    bookRole: b.book_role,
    generatedAt: new Date().toISOString(),
    profit,
    lines,
    ar,
    ap,
    assets,
    cash,
    budget,
    arTotals: totals(ar),
    apTotals: totals(ap),
    assetTotals: totals(assets),
    attention,
  };
}
