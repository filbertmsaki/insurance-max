import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { FinancialAccount, FinancialLine } from '@insurance-max/contracts';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import { assetRegister } from '../assets/fixed-assets/fixed-asset-reports';
import { net } from '../assets/fixed-assets/fixed-asset.types';
import { datedBudget } from '../planning/budget-ledger';
import { statements } from './report-statements';
import { day, invalid, Money } from './report-validation';
import type { Visibility } from './report-archive';
import {
  overviewAttention,
  type ApprovalVisibility,
} from './overview-attention';
import { paymentSchedule } from '../payables/trade-payables/trade-payables-schedule';
import {
  forecast,
  positions as cashPosition,
} from '../cash-bank/cash-bank-reports';

export interface OverviewFilter {
  from: string;
  to: string;
  branch?: string;
  currency?: string;
  detail?: string;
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
  const detail = q.detail || '';
  if (
    detail &&
    !['receivables', 'payables', 'assets', 'treasury'].includes(detail)
  )
    invalid('Choose a dashboard report.');
  const include = (area: string) => !detail || detail === area;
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
  const [mapping] = detail
    ? []
    : await m.query(
        "SELECT id,payload FROM finance_fr_documents WHERE book_id=$1 AND kind='MAPPING' AND state='APPROVED' AND starts<=$2 ORDER BY starts DESC,version DESC LIMIT 1",
        [b.book_id, from],
      );
  const lines: FinancialLine[] = detail
    ? []
    : await m.query(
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
    include('receivables') && b.book_role === 'PRIMARY'
      ? await m.query(
          `WITH balances AS (SELECT i.id,i.customer_id,i.invoice_no,i.due_date,i.currency,sum(h.delta) balance FROM invoices i JOIN finance_ar_native_balance_changes h ON h.invoice_id=i.id
    WHERE i.company_id=$1 AND h.effective_on<=$2 AND ($3::text[] IS NULL OR coalesce(i.finance_dimensions->>'BRANCH',i.branch_id::text)=ANY($3))
    AND ($4::text[] IS NULL OR i.finance_dimensions->>'DEPARTMENT'=ANY($4)) AND ($5::text IS NULL OR i.currency=$5)
    GROUP BY i.id HAVING sum(h.delta)>0) SELECT balances.id,invoice_no reference,due_date::text AS day,currency,balance::text amount,due_date<$2 AS overdue,
      coalesce(c.display_name,c.company_name,c.customer_no) customer,($2::date-due_date) age FROM balances LEFT JOIN customers c ON c.id=balances.customer_id ORDER BY due_date,invoice_no`,
          [b.company_id, to, branch, departments, currency],
        )
      : [];
  const ap = !include('payables')
    ? []
    : await m.query(
        `SELECT i.id,i.reference,i.party,i.currency,i.due_date::text AS day,sum(v.amount)::text amount,(i.due_date<$2 AND sum(v.amount)>0) AS overdue
    FROM finance_ap_movements v JOIN finance_ap_status d ON d.id=v.document_id JOIN finance_ap_records i ON i.id=v.item_id
    WHERE v.book_id=$1 AND d.posted_date<=$2 AND i.kind NOT IN ('ADVANCE','IMPREST') AND ($3::text[] IS NULL OR i.data#>>'{dimensions,BRANCH}'=ANY($3))
    AND ($4::text[] IS NULL OR i.data#>>'{dimensions,DEPARTMENT}'=ANY($4)) AND ($5::text IS NULL OR i.currency=$5) GROUP BY i.id HAVING sum(v.amount)<>0 ORDER BY i.due_date,i.reference`,
        [b.book_id, to, branch, departments, currency],
      );
  const assets = !include('assets')
    ? []
    : (await assetRegister(m, b.book_id, to))
        .filter(
          (x) =>
            visible(x.dimensions) &&
            (!currency || currency === b.context.functionalCurrency) &&
            x.status === 'ACTIVE',
        )
        .map((x) => ({
          reference: x.code,
          location: x.location,
          category: x.category,
          cost: x.cost,
          accumulated: x.accumulated,
          impairment: x.impairment,
          label: x.name,
          amount: net(x).toFixed(),
          currency: b.context.functionalCurrency,
        }));
  const treasuryForecast =
    detail === 'treasury' && !departments && b.book_role === 'PRIMARY'
      ? await forecast(
          { m, b, a },
          from,
          to,
          branch ?? undefined,
          currency ?? undefined,
        )
      : undefined;
  const cash =
    !include('treasury') || departments
      ? []
      : (treasuryForecast?.accounts ??
        (await cashPosition(
          { m, b, a },
          to,
          branch ?? undefined,
          currency ?? undefined,
        )));
  const monthly = detail
    ? { cycle: undefined, budgets: [], unbudgetedActuals: [] }
    : await datedBudget(
        m,
        b.book_id,
        to,
        currency,
        q.branch,
        visibility
          ? { key: visibility.dimension, values: visibility.values }
          : null,
      );
  const budget = [...monthly.budgets, ...monthly.unbudgetedActuals];
  const attention = detail
    ? {
        approvals: [],
        alerts: [],
        companyQueuesAvailable: !visibility && !q.branch,
      }
    : await overviewAttention(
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
    ...(detail === 'payables'
      ? {
          schedule: await paymentSchedule(
            m,
            b.book_id,
            to,
            false,
            branch ?? undefined,
            currency ?? undefined,
            departments,
            b.timezone,
          ),
        }
      : {}),
    ...(treasuryForecast ? { forecast: treasuryForecast } : {}),
    branch: q.branch ?? null,
    branches,
    currencies: Object.keys(b.context.currencyScales),
    functionalCurrency: b.context.functionalCurrency,
    budgetCurrency: monthly.cycle?.currency ?? b.context.functionalCurrency,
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
