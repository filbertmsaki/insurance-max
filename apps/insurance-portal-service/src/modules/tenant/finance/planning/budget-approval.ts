import type { EntityManager } from 'typeorm';
import type { BudgetInputLine } from '@insurance-max/contracts';
import type { PlanDocument } from './budget-program';
import {
  approvalRoles,
  matrix,
  Money,
  sum,
  type DecisionSubject,
} from './planning-controls';

export interface BudgetApprovalRoute {
  key: string;
  subject: DecisionSubject;
  remaining: number;
}
export async function budgetApprovalRoutes(
  m: EntityManager,
  doc: PlanDocument,
  company: DecisionSubject,
): Promise<BudgetApprovalRoute[]> {
  if (doc.kind !== 'BUDGET') return [];
  const totals = new Map<string, string>();
  for (const line of doc.body.lines as BudgetInputLine[]) {
    const key = line.dimensions.BRANCH ?? 'COMPANY';
    totals.set(
      key,
      new Money(totals.get(key) ?? 0).plus(sum(line.months)).toFixed(),
    );
  }
  if (totals.size < 2) return [];
  const votes: { action: string; count: number }[] = await m.query(
    "SELECT action,count(*)::int AS count FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND decision='APPROVED' GROUP BY action",
    [company.book, company.source],
  );
  const remaining = (s: DecisionSubject, required: number) =>
    Math.max(
      0,
      required - (votes.find((v) => v.action === s.action)?.count ?? 0),
    );
  const local: BudgetApprovalRoute[] = [];
  for (const [branch, amount] of [...totals].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    if (branch === 'COMPANY') continue;
    const s = {
      ...company,
      branch,
      amount,
      action: 'BUDGET@' + branch,
      route: 'BUDGET',
    };
    const rule = await matrix(m, s);
    if (rule?.branch === branch)
      local.push({
        key: branch,
        subject: s,
        remaining: remaining(s, approvalRoles(rule.body.bands, amount).length),
      });
  }
  if (!local.length) return [];
  const global = await matrix(m, company);
  if (
    global ||
    local.length < totals.size ||
    votes.some((v) => v.action === company.action)
  ) {
    local.unshift({
      key: 'COMPANY',
      subject: company,
      remaining: remaining(
        company,
        global ? approvalRoles(global.body.bands, company.amount).length : 1,
      ),
    });
  }
  return local;
}
