import type { AccountMapping, ReportTables } from '@insurance-max/contracts';

export type Choice = { value: string; label: string };
export type Version = {
  id: string;
  kind: string;
  name: string;
  version: number;
  state: string;
  starts: string | null;
  ends: string | null;
  subject_hash: string;
  reason: string | null;
  maker: string;
  reviewer: string | null;
};
export interface ReportingWorkspace {
  documents: Version[];
  available: {
    id: string;
    report: string;
    label: string;
    starts: string;
    ends: string;
    currency: string;
  }[];
  active: boolean;
  currency: string;
  presentationCurrencies?: string[];
  timezone: string;
  mappingDefaults?: { basis: string; effective: string };
  visibility: { dimension: string; values: string[] } | null;
  accounts: (AccountMapping & { name: string; type: string })[];
  dimensions: { code: string; label: string; options?: Choice[] }[];
  recipients: { id: string; email: string }[];
  schedules: {
    id: string;
    section: string;
    group_name?: string;
    source_kind?: string;
    auto_prepare?: boolean;
    currency?: string;
    preparation_error?: string;
    frequency: string;
    period_start: string;
    format: string;
    active: boolean;
  }[];
  deliveries: {
    id: string;
    schedule_id: string;
    period_start: string;
    status: string;
    recipient: string;
    last_error?: string;
  }[];
}
export type SaveResult = Pick<Version, 'id'> &
  Partial<Pick<Version, 'version' | 'state' | 'kind'>>;
export type Save = (path: string, input: unknown) => Promise<SaveResult | void>;
export type LoadVersion = <T>(
  id: string,
) => Promise<(Version & { payload: T }) | undefined>;
export const options = (arr: readonly string[]) =>
  arr.map((s) => ({ value: s, label: s.replaceAll('_', ' ') }));
export const versions = (arr: Version[]) =>
  arr.map((v) => ({
    value: v.id,
    label: v.name + ' · v' + v.version + ' · ' + v.state.toLowerCase(),
  }));
export function formatAmount(value: string) {
  const [whole, part] = value.split('.');
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (part ? '.' + part : '');
}
export function periodEnding(from: string, months: number) {
  if (!from || !months) return '';
  const start = new Date(from + 'T00:00:00Z');
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() + months);
  const firstNext = new Date(start);
  firstNext.setUTCMonth(firstNext.getUTCMonth() + 1);
  firstNext.setUTCDate(0);
  start.setUTCDate(Math.min(day, firstNext.getUTCDate()));
  start.setUTCDate(start.getUTCDate() - 1);
  return start.toISOString().slice(0, 10);
}
export interface ReportView {
  id: string;
  name: string;
  version: number;
  status: string;
  from: string;
  to: string;
  currency: string;
  basis: string;
  evidence?: string;
  identity?: import('@insurance-max/contracts').ReportBookIdentity;
  scopeLabel?: string;
  versionHash?: string;
  issues: string[];
  columns?: string[];
  tables: ReportTables;
  comparisonReason?: string;
  comparisonPeriod?: { from: string; to: string };
  positionComparisonPeriod?: { from: string; to: string };
}
