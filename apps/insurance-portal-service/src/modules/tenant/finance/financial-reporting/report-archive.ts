import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { ReportPack, CustomDefinition } from '@insurance-max/contracts';
import { FINANCIAL_REPORTS } from '@insurance-max/contracts';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import { customRows, statements, compare } from './report-statements';
import {
  supportingSections,
  supportingAmounts,
  supportingRows,
  ledgerSupport,
} from './report-supporting';
import { id, invalid } from './report-validation';

export type DocKind =
  | 'PACK'
  | 'GROUP'
  | 'MAPPING'
  | 'SHARE'
  | 'TEMPLATE'
  | 'SCHEDULE_INPUT';
export interface Version<T = any> {
  id: string;
  book_id: string;
  kind: DocKind;
  name: string;
  version: number;
  maker: string;
  reviewer: string | null;
  reason: string | null;
  starts: string | null;
  ends: string | null;
  state: 'PENDING' | 'APPROVED' | 'REJECTED';
  subject_hash: string;
  payload: T;
}
export type Visibility = {
  dimension: 'BRANCH' | 'DEPARTMENT';
  values: string[];
} | null;
export const meta =
  'id,book_id,kind,name,version,maker,reviewer,reason,starts::text,ends::text,state,subject_hash,created_at,reviewed_at';
export async function version<T = any>(
  m: EntityManager,
  book: string,
  doc: string,
  kinds?: DocKind[],
  approved = false,
): Promise<Version<T>> {
  const [v] = await m.query(
    'SELECT ' +
      meta +
      ',payload FROM finance_fr_documents WHERE book_id=$1 AND id=$2',
    [book, id(doc)],
  );
  if (
    !v ||
    (kinds && !kinds.includes(v.kind)) ||
    (approved && v.state !== 'APPROVED')
  )
    throw new NotFoundException('Reporting version unavailable in this book.');
  return v;
}
export async function storeVersion(
  m: EntityManager,
  book: string,
  person: string,
  kind: DocKind,
  name: string,
  payload: unknown,
  starts: string | null = null,
  ends: string | null = null,
): Promise<Version> {
  await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    book + '/' + kind + '/' + name,
  ]);
  const digest = hash({ book, kind, name, payload, starts, ends });
  const [last] = await m.query(
    'SELECT ' +
      meta +
      ' FROM finance_fr_documents WHERE book_id=$1 AND kind=$2 AND name=$3 ORDER BY version DESC LIMIT 1',
    [book, kind, name],
  );
  if (last?.subject_hash === digest && last?.state !== 'REJECTED') return last;
  const [v] = await m.query(
    'INSERT INTO finance_fr_documents(book_id,kind,name,version,maker,starts,ends,payload,subject_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9) RETURNING ' +
      meta,
    [
      book,
      kind,
      name,
      (last?.version ?? 0) + 1,
      person,
      starts,
      ends,
      JSON.stringify(payload),
      digest,
    ],
  );
  return v;
}
export function assertCompany(visibility: Visibility) {
  if (visibility)
    throw new ForbiddenException(
      'Company-wide financial reporting access is required.',
    );
}
export function periodComparable(
  a: { from: string; to: string },
  b: { from: string; to: string },
) {
  const duration = (p: typeof a) => {
    const start = new Date(p.from + 'T00:00:00Z'),
      next = new Date(p.to + 'T00:00:00Z');
    next.setUTCDate(next.getUTCDate() + 1);
    return start.getUTCDate() === 1 && next.getUTCDate() === 1
      ? 'months/' +
          ((next.getUTCFullYear() - start.getUTCFullYear()) * 12 +
            next.getUTCMonth() -
            start.getUTCMonth())
      : 'days/' + (next.getTime() - start.getTime()) / 86400000;
  };
  return duration(a) === duration(b);
}
export function assertPeriod(
  prior: Version<ReportPack>,
  from: string,
  currency: string,
) {
  if (prior.payload.to >= from || prior.payload.currency !== currency)
    invalid(
      'Choose an earlier approved comparative in the same reporting currency.',
    );
}
export function packOf(v: Version): ReportPack {
  return v.payload.pack;
}
export async function reportView(
  m: EntityManager,
  v: Version,
  section: string,
  scope: Visibility,
  templateId?: string,
  dimension?: string,
  value?: string,
) {
  if (!FINANCIAL_REPORTS.some((r) => r[2] === section) && section !== 'all')
    invalid('Select a reporting section.');
  if (scope && (v.state !== 'APPROVED' || v.kind !== 'PACK'))
    throw new ForbiddenException('Select an approved entity report.');
  const pack = packOf(v);
  const prior = pack.comparisonId
    ? packOf(await version(m, v.book_id, pack.comparisonId, [v.kind], true))
    : undefined;
  const positionPrior = pack.positionComparisonId
    ? pack.positionComparisonId === pack.comparisonId
      ? prior
      : packOf(
          await version(
            m,
            v.book_id,
            pack.positionComparisonId,
            [v.kind],
            true,
          ),
        )
    : undefined;
  const filter = (p: ReportPack) => ({
    ...p,
    lines: p.lines.filter(
      (l) =>
        (!scope ||
          scope.values.includes(l.dimensions[scope.dimension] ?? '')) &&
        (!dimension || (l.dimensions[dimension] ?? 'Unassigned') === value),
    ),
  });
  const narrowed = !!scope || !!dimension;
  if (
    dimension &&
    !['BRANCH', 'DEPARTMENT', 'PRODUCT', 'COST_CENTRE'].includes(dimension)
  )
    invalid('Choose a report dimension.');
  let tables = pack.tables;
  let viewIssues = pack.issues;
  if (narrowed) {
    const allowed = [
      'trial',
      'ledger',
      'profit',
      'position',
      'equity',
      'cash',
      'comparative',
      'branch',
      'department',
      'product',
      'costCentre',
      'insurance',
      'tax',
      'custom',
      'receivables',
      'payables',
      'assets',
    ];
    if (!allowed.includes(section))
      throw new ForbiddenException(
        'Select ledger activity or a management report for this dimension.',
      );
    const slice = (p: ReportPack) => {
      const sliced = filter(p).lines,
        visible = new Set(sliced),
        incomplete = new Set(
          p.lines.filter((l) => !visible.has(l)).map((l) => l.journal),
        );
      const result = statements(
        p.accounts,
        sliced,
        [],
        (p.flows ?? []).filter((f) => !incomplete.has(f.journal)),
        p.dimensionLabels,
      );
      if (sliced.some((l) => incomplete.has(l.journal)))
        result.issues.push(
          'The selected dimensions contain only part of a journal. Use the whole-book statement for reconciliation.',
        );
      if (
        p.lines.some(
          (l) =>
            l.opening &&
            l.reference === 'Certified opening' &&
            ((scope && !l.dimensions[scope.dimension]) ||
              (dimension && !l.dimensions[dimension])),
        )
      )
        result.issues.push(
          'The opening certificate includes balances without an allocation to the selected dimension.',
        );
      const visibleFacts = (p.supportingFacts ?? []).filter(
        (f) =>
          (!scope ||
            scope.values.includes(f.dimensions[scope.dimension] ?? '')) &&
          (!dimension || (f.dimensions[dimension] ?? 'Unassigned') === value),
      );
      for (const sec of supportingSections.filter((s) => s === section)) {
        const supporting = supportingRows(sec, visibleFacts, p.from, p.to);
        supporting.push(...ledgerSupport(sec, p.accounts, sliced, p.currency));
        result.tables[sec] = supportingAmounts(
          supporting,
          p.currency,
          p.supportingRates ?? {},
          p.supportingScale ?? 2,
          result.issues,
        );
        if (!p.supportingFacts)
          result.issues.push(
            'Generate a new statement version to include attributed supporting documents for this selection.',
          );
      }
      if (p === pack) viewIssues = [...new Set(result.issues)];
      else if (
        section !== 'ledger' &&
        (section === 'comparative' ||
          (section === 'position'
            ? p === (positionPrior ?? prior)
            : p === prior))
      ) {
        for (const issue of new Set(result.issues)) {
          const warning =
            'Comparative period ' + p.from + ' to ' + p.to + ' · ' + issue;
          if (!viewIssues.includes(warning)) viewIssues.push(warning);
        }
      }
      return result.tables;
    };
    tables = slice(pack);
    compare(
      tables,
      prior && slice(prior),
      positionPrior && slice(positionPrior),
    );
  }
  if (
    !narrowed &&
    (section === 'ledger' || section === 'all') &&
    tables.ledger?.some((r) => !r.drillLines?.length)
  ) {
    tables = {
      ...tables,
      ledger: statements(
        pack.accounts,
        pack.lines,
        [],
        [],
        pack.dimensionLabels,
      ).tables.ledger,
    };
  }
  let columns: string[] | undefined;
  if (section === 'custom') {
    const def = await version<CustomDefinition>(
      m,
      v.book_id,
      id(templateId),
      ['TEMPLATE'],
      true,
    );
    columns = def.payload.columns;
    tables = {
      ...tables,
      custom: customRows(def.payload, filter(pack), prior && filter(prior)),
    };
  }
  if (!tables[section] && section !== 'all')
    invalid('This section is unavailable for the selected report.');
  const data =
    section === 'all'
      ? tables
      : section === 'group'
        ? Object.fromEntries(
            ['position', 'profit', 'cash', 'equity', 'notes', 'group'].map(
              (k) => [k, tables[k]],
            ),
          )
        : { [section]: tables[section] };
  const labels = (d: string, values: string[]) =>
    d.toLowerCase().replace('_', ' ') +
    ' ' +
    values.map((s) => pack.dimensionLabels?.[d]?.[s] ?? s).join(', ');
  const scopeLabel = [
    ...(scope ? [labels(scope.dimension, scope.values)] : []),
    ...(dimension && value ? [labels(dimension, [value])] : []),
  ].join(' · ');
  return {
    id: v.id,
    identity: pack.identity,
    scopeLabel,
    versionHash: narrowed ? undefined : v.subject_hash,
    name: v.name,
    version: v.version,
    status: narrowed
      ? viewIssues.length
        ? 'UNRECONCILED EXTRACT'
        : 'MANAGEMENT EXTRACT'
      : v.state,
    comparisonPeriod:
      pack.comparisonPeriod ?? (prior && { from: prior.from, to: prior.to }),
    positionComparisonPeriod:
      pack.positionComparisonPeriod ??
      (positionPrior && { from: positionPrior.from, to: positionPrior.to }),
    from: pack.from,
    to: pack.to,
    basis: pack.basis,
    currency: pack.currency,
    evidence: narrowed ? undefined : pack.evidence,
    issues: viewIssues,
    comparisonReason: narrowed ? undefined : pack.comparisonReason,
    columns,
    tables: data,
  };
}
