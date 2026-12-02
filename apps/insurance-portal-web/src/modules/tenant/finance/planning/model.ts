import type {
  ApprovalBand,
  BudgetInputLine,
  BudgetCategory,
  PlanKind,
} from '@insurance-max/contracts';
export type Choice = { value: string; label: string };
export type PlanRow = {
  id: string;
  kind: PlanKind;
  title: string;
  state: string;
  digest: string;
  day: string;
  currency: string;
  amount: string;
  maker: string;
  canReviewScope?: boolean;
  approvalRoutes?: { key: string; amount: string; remaining: number }[];
  branch?: string | null;
  body: Record<string, unknown> & {
    cycle?: string;
    template?: string;
    typeId?: string;
    action?: string;
    enabled?: boolean;
    scenario?: string;
    rates?: Record<string, string>;
    drivers?: Record<string, Record<string, string>>;
    months?: string[];
    accounts?: string[];
    lines?: BudgetInputLine[];
    bands?: ApprovalBand[];
  };
};
export type Budget = {
  id: string;
  label: string;
  account: string;
  dimensions: Record<string, string>;
  cycle: string;
  category: BudgetCategory;
  allocated: string;
  actual: string;
  committed: string;
  available: string;
  variance?: string;
  warning: string;
  utilization: string | null;
  allocation: string[];
  budget_type?: string | null;
  original: string[];
  periodOriginal?: string;
  revision: number;
};
export type BudgetPosition = Omit<Budget, 'allocation' | 'revision'> & {
  unbudgeted?: boolean;
};
export type AuditCase = {
  branch_id?: string | null;
  department_id?: string | null;
  id: string;
  kind: string;
  reference: string;
  title: string;
  owner_id: string;
  parent_id: string | null;
  source_ref: string;
  details: string;
  due: string;
  state: string;
  resolution: string | null;
  maker: string;
};
export interface Workspace {
  asOf?: string;
  approvalActions?: string[];
  currency: string;
  currencies: string[];
  actor: string;
  userId: string;
  visibility: unknown;
  documents: PlanRow[];
  accounts: { code: string; name: string; type: string }[];
  dimensions: { code: string; label: string; options?: Choice[] }[];
  cycles: {
    id: string;
    starts: string;
    ends: string;
    currency?: string;
    control: 'ANNUAL' | 'MONTHLY' | 'MONITOR';
  }[];
  budgets?: Budget[];
  unbudgetedActuals?: BudgetPosition[];
  commitments?: Record<string, string>[];
  cases?: AuditCase[];
  members?: { id: string; email: string }[];
  events?: {
    reference?: string | null;
    actor_name?: string | null;
    event_id: string;
    source: string;
    kind: string;
    action: string;
    created_at: string;
    previous: string | null;
    next_state: string | null;
    actor: string | null;
    role_code: string | null;
    amount: string | null;
    currency: string | null;
    reason: string;
  }[];
  mandates?: { role_code: string }[];
  access?: Record<string, string>[];
  evidence?: { id: string; documentId: string; hash: string; name: string }[];
  journals?: {
    id: string;
    subject_hash: string;
    reference: string;
    accounting_date: string;
    currency: string;
  }[];
  schedules?: Record<string, string>[];
  archives?: Record<string, string>[];
  obligations?: Record<string, string>[];
  holds?: Record<string, string>[];
  policies?: Record<string, string>[];
}
export type Save = (
  path: string,
  input: Record<string, unknown>,
) => Promise<boolean>;
export const choices = (v: readonly string[]) =>
  v.map((value) => ({
    value,
    label: value.replaceAll('_', ' ').toLowerCase(),
  }));
export const dateToday = () => {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
};
export const formKind: Record<string, PlanKind> = {
  types: 'TYPE',
  calendar: 'CYCLE',
  templates: 'TEMPLATE',
  preparation: 'BUDGET',
  department: 'BUDGET',
  branch: 'BUDGET',
  product: 'BUDGET',
  capital: 'BUDGET',
  operating: 'BUDGET',
  revenue: 'BUDGET',
  allocation: 'BUDGET',
  transfers: 'TRANSFER',
  revisions: 'REVISION',
  commitments: 'REQUEST',
  control: 'OVERRIDE',
  forecasts: 'FORECAST',
  scenarios: 'SCENARIO',
  anomalies: 'SCHEDULE',
  access: 'SCHEDULE',
  limits: 'MATRIX',
  roles: 'MANDATE',
  duties: 'MATRIX',
  obligations: 'OBLIGATION',
  retention: 'RETENTION',
};
export const caseKind: Record<string, string> = {
  exceptions: 'EXCEPTION',
  risks: 'RISK',
  internal: 'INTERNAL_AUDIT',
  external: 'EXTERNAL_AUDIT',
  findings: 'FINDING',
  actions: 'ACTION',
  anomalies: 'ANOMALY',
  access: 'ACCESS_REVIEW',
};
export const titleOf = (v: string) =>
  v
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/^./, (a) => a.toUpperCase());
