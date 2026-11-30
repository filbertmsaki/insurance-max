export const PLAN_KINDS = [
  'MATRIX',
  'SCHEDULE',
  'MANDATE',
  'OBLIGATION',
  'RETENTION',
  'HOLD',
  'TYPE',
  'CYCLE',
  'CONTROL',
  'TEMPLATE',
  'BUDGET',
  'TRANSFER',
  'REVISION',
  'REQUEST',
  'OVERRIDE',
  'FORECAST',
  'SCENARIO',
] as const;
export type PlanKind = (typeof PLAN_KINDS)[number];
export const ASSURANCE_KINDS = [
  'RISK',
  'CONTROL',
  'EXCEPTION',
  'INTERNAL_AUDIT',
  'EXTERNAL_AUDIT',
  'FINDING',
  'ACTION',
  'ACCESS_REVIEW',
  'ANOMALY',
] as const;
export type AssuranceKind = (typeof ASSURANCE_KINDS)[number];
export const BUDGET_CATEGORIES = ['CAPITAL', 'OPERATING', 'REVENUE'] as const;
export type BudgetCategory = (typeof BUDGET_CATEGORIES)[number];
export interface BudgetInputLine {
  label: string;
  account: string;
  category: BudgetCategory;
  dimensions: Record<string, string>;
  months: string[];
}
export interface ApprovalBand {
  maximum: string | null;
  roles: string[];
}
export const PLANNING_VIEWS = [
  ['types', 'Budget types'],
  ['calendar', 'Budget calendar'],
  ['templates', 'Budget templates'],
  ['preparation', 'Budget preparation'],
  ['department', 'Department budgets'],
  ['branch', 'Branch budgets'],
  ['product', 'Product budgets'],
  ['capital', 'Capital expenditure'],
  ['operating', 'Operating expenditure'],
  ['revenue', 'Revenue budgets'],
  ['consolidation', 'Company consolidation'],
  ['approvals', 'Budget approvals'],
  ['allocation', 'Budget allocations'],
  ['transfers', 'Budget transfers'],
  ['revisions', 'Budget revisions'],
  ['commitments', 'Budget commitments'],
  ['control', 'Budget control'],
  ['actuals', 'Budget versus actual'],
  ['forecasts', 'Rolling forecasts'],
  ['scenarios', 'Scenario planning'],
] as const;
export const ASSURANCE_VIEWS = [
  ['policies', 'Financial policies'],
  ['obligations', 'Regulatory requirements'],
  ['approvals', 'Approval workflows'],
  ['limits', 'Approval limits'],
  ['duties', 'Segregation of duties'],
  ['roles', 'Financial roles and permissions'],
  ['transactions', 'Transaction audit trail'],
  ['configuration', 'Configuration audit trail'],
  ['exceptions', 'Exception management'],
  ['risks', 'Financial risk controls'],
  ['internal', 'Internal audit'],
  ['external', 'External audit'],
  ['findings', 'Audit findings'],
  ['actions', 'Corrective actions'],
  ['returns', 'Regulatory reporting'],
  ['calendar', 'Compliance calendar'],
  ['anomalies', 'Anomaly monitoring'],
  ['retention', 'Document retention'],
  ['access', 'Financial access reviews'],
] as const;
