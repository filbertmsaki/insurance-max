export const FINANCIAL_REPORTS = [
  ['01', 'Trial balance', 'trial'],
  ['02', 'General ledger', 'ledger'],
  ['03', 'Statement of financial position', 'position'],
  ['04', 'Statement of profit or loss', 'profit'],
  ['05', 'Cash flow statement', 'cash'],
  ['06', 'Statement of changes in equity', 'equity'],
  ['07', 'Financial statement notes', 'notes'],
  ['08', 'Branch financial reports', 'branch'],
  ['09', 'Department financial reports', 'department'],
  ['10', 'Product profitability', 'product'],
  ['11', 'Cost centre reports', 'costCentre'],
  ['12', 'Accounts receivable reports', 'receivables'],
  ['13', 'Accounts payable reports', 'payables'],
  ['14', 'Fixed asset reports', 'assets'],
  ['15', 'Tax reports', 'tax'],
  ['16', 'Insurance financial reports', 'insurance'],
  ['17', 'Consolidated financial statements', 'group'],
  ['18', 'Comparative financial reports', 'comparative'],
  ['19', 'Custom report builder', 'custom'],
  ['20', 'Scheduled report distribution', 'schedules'],
] as const;

export const REPORT_CLASSES = {
  CASH: 'Cash and cash equivalents',
  ASSET: 'Other assets',
  LIABILITY: 'Liabilities',
  CONTRACT_ASSET: 'Insurance contract assets',
  CONTRACT_LIABILITY: 'Insurance contract liabilities',
  REINSURANCE_ASSET: 'Reinsurance contract assets held',
  REINSURANCE_LIABILITY: 'Reinsurance contract liabilities held',
  EQUITY: 'Share capital and other equity',
  RETAINED: 'Retained earnings',
  RESERVE: 'Reserves',
  OCI: 'Other comprehensive income',
  INSURANCE_REVENUE: 'Insurance revenue',
  INSURANCE_EXPENSE: 'Insurance service expenses',
  REINSURANCE: 'Net result from reinsurance contracts held',
  INVESTMENT: 'Investment income and expenses',
  INSURANCE_FINANCE: 'Net insurance finance income and expenses',
  OTHER_INCOME: 'Other operating income',
  OPERATING_EXPENSE: 'Other operating expenses',
  FINANCE: 'Other financing income and expenses',
  TAX_EXPENSE: 'Income tax expense',
  DISCONTINUED: 'Discontinued operations',
} as const;
export type ReportClass = keyof typeof REPORT_CLASSES;
export const FLOW_CLASSES = [
  'OPERATING',
  'INVESTING',
  'FINANCING',
  'EXCHANGE',
  'REVIEW',
] as const;
export type FlowClass = (typeof FLOW_CLASSES)[number];
export const TAX_CLASSES = [
  'NONE',
  'INPUT_VAT',
  'OUTPUT_VAT',
  'WITHHOLDING',
  'PREMIUM_LEVY',
  'INCOME_TAX',
  'OTHER_TAX',
] as const;
export const REPORT_DIMENSIONS = [
  'BRANCH',
  'DEPARTMENT',
  'PRODUCT',
  'COST_CENTRE',
] as const;
export type ReportDimension = (typeof REPORT_DIMENSIONS)[number];
export type ReportFrequency = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL';
export type FileFormat = 'PDF' | 'XLSX' | 'CSV';
export interface AccountMapping {
  account: string;
  intercompany?: boolean;
  supporting?: 'receivables' | 'payables' | 'assets';
  section: ReportClass;
  flow: FlowClass;
  tax: (typeof TAX_CLASSES)[number];
  category:
    | 'OPERATING'
    | 'INVESTING'
    | 'FINANCING'
    | 'INCOME_TAX'
    | 'DISCONTINUED'
    | '';
}
export interface ReportMapping {
  basis: string;
  effective: string;
  accounts: AccountMapping[];
  requiredNotes?: string[];
}
export interface ReportNote {
  title: string;
  text: string;
  accounts: string[];
  measure?: 'CLOSING' | 'MOVEMENT';
  sign?: 1 | -1;
}
export interface PresentationRates {
  currency: string;
  openingRate: string;
  closingRate: string;
  averageRate: string;
  equityRate: string;
  rateEvidence: string;
  historicalRates?: Record<string, string>;
  /** Units of source book currency per unit of the supporting schedule currency at period end. */
  supportingRates?: Record<string, string>;
}
export interface PeriodRequest {
  from: string;
  to: string;
  comparisonId?: string;
  positionComparisonId?: string;
  comparisonReason?: string;
  notes: ReportNote[];
  presentation?: PresentationRates;
  flows?: {
    journal: string;
    operating: string;
    investing: string;
    financing: string;
    exchange: string;
    reason: string;
  }[];
}
export interface FinancialLine {
  journal: string;
  reference: string;
  day: string;
  account: string;
  debit: string;
  credit: string;
  dimensions: Partial<Record<ReportDimension, string>>;
  sourceId?: string;
  originalJournal?: string;
  sourceType?: string;
  role?: string;
  opening: boolean;
}
export interface FinancialAccount extends AccountMapping {
  name: string;
  type: string;
}
export interface ReportRow {
  key: string;
  label: string;
  amount: string;
  debit?: string;
  credit?: string;
  dimensions?: Partial<Record<ReportDimension, string>>;
  journals?: string[];
  drillLines?: string[];
  reportingCurrency?: string;
  reportingAmount?: string;
  supportingRate?: string;
  opening?: string;
  periodOnly?: boolean;
  openingEvidence?: boolean;
  movement?: string;
  previous?: string;
  variance?: string;
  currency?: string;
  accounts?: string[];
  reference?: string;
  detail?: string;
}
export type ReportTables = Record<string, ReportRow[]>;
export interface ReportBookIdentity {
  legalEntityId: string;
  legalName: string;
  bookId: string;
  bookCode: string;
}
export type SupportingSection = 'receivables' | 'payables' | 'assets';
export interface SupportingFact {
  source?: string;
  section: SupportingSection;
  day: string;
  currency: string;
  party: string;
  label: string;
  item: string;
  reference: string;
  kind: string;
  amount: string;
  itemDelta?: string;
  supportingRate?: string;
  due?: string;
  opening?: boolean;
  advance?: boolean;
  dimensions: FinancialLine['dimensions'];
  journals: string[];
}
export interface ReportPack {
  identity?: ReportBookIdentity;
  from: string;
  to: string;
  currency: string;
  basis: string;
  mappingId: string;
  dimensionLabels?: Partial<Record<ReportDimension, Record<string, string>>>;
  evidence: string;
  accounts: FinancialAccount[];
  lines: FinancialLine[];
  tables: ReportTables;
  notes: ReportNote[];
  issues: string[];
  flows?: PeriodRequest['flows'];
  comparisonPeriod?: { from: string; to: string };
  positionComparisonPeriod?: { from: string; to: string };
  requiredNotes?: string[];
  supportingFacts?: SupportingFact[];
  supportingRates?: Record<string, string>;
  supportingScale?: number;
  translationSources?: Record<
    string,
    { functional?: string; translated: string }
  >;
  memberTranslations?: Record<
    string,
    Record<string, { functional?: string; translated: string }>
  >;
  comparisonId?: string;
  positionComparisonId?: string;
  comparisonReason?: string;
}
export interface ReportDefinitionRow {
  key: string;
  label: string;
  accounts: string[];
  terms: { row: string; weight: string }[];
  measure: 'NET' | 'DEBIT' | 'CREDIT' | 'CLOSING';
  sign: 1 | -1;
}
export interface CustomDefinition {
  name: string;
  rows: ReportDefinitionRow[];
  groupBy: ReportDimension | '';
  filters: Partial<Record<ReportDimension, string>>;
  columns: ('amount' | 'previous' | 'variance')[];
}
