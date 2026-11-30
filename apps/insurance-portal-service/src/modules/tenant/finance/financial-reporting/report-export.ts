import { reportPdf } from './report-pdf';
import { Workbook } from 'exceljs';
import {
  FINANCIAL_REPORTS,
  type FileFormat,
  type ReportBookIdentity,
  type ReportTables,
} from '@insurance-max/contracts';
import { invalid } from './report-validation';

export interface Printable {
  name: string;
  version: number;
  status: string;
  from: string;
  to: string;
  currency: string;
  basis: string;
  evidence?: string;
  identity?: ReportBookIdentity;
  scopeLabel?: string;
  versionHash?: string;
  columns?: string[];
  tables: ReportTables;
  comparisonReason?: string;
  comparisonPeriod?: { from: string; to: string };
  positionComparisonPeriod?: { from: string; to: string };
  issues?: string[];
}
export function printableTables(p: Printable) {
  return Object.entries(p.tables).map(([section, rows]) => {
    const name =
      FINANCIAL_REPORTS.find((r) => r[2] === section)?.[1] ?? section;
    const fields = [
      'label',
      'currency',
      'reportingAmount',
      'reportingCurrency',
      'opening',
      'debit',
      'credit',
      'movement',
      'amount',
      'previous',
      'variance',
      'accounts',
      'reference',
      'detail',
    ].filter(
      (k) =>
        (k === 'label' || rows.some((r) => r[k] !== undefined)) &&
        (!p.columns ||
          !['amount', 'previous', 'variance'].includes(k) ||
          p.columns.includes(k)),
    );
    const captions: Record<string, string> = {
      label: 'Description',
      currency: 'Currency',
      reportingAmount: 'Reporting amount',
      reportingCurrency: 'Reporting currency',
      amount: 'Amount',
      opening: 'Opening',
      debit: 'Debit',
      credit: 'Credit',
      movement: 'Movement',
      previous: 'Comparative',
      variance: 'Variance',
      accounts: 'Accounts',
      reference: 'Reference',
      detail: 'Detail',
    };
    return {
      name,
      fields,
      headers: fields.map((k) => captions[k]),
      rows: rows.map((r) =>
        fields.map((k) =>
          Array.isArray(r[k]) ? r[k].join(', ') : String(r[k] ?? ''),
        ),
      ),
    };
  });
}
export async function exportReport(p: Printable, format: FileFormat) {
  const sections = printableTables(p);
  const heading = [
    p.name,
    ...(p.identity
      ? [p.identity.legalName + ' · Book ' + p.identity.bookCode]
      : []),
    ...(p.scopeLabel ? ['Filtered selection · ' + p.scopeLabel] : []),
    p.status + ' · Version ' + p.version,
    p.from + ' — ' + p.to,
    ...(p.comparisonPeriod
      ? [
          'Comparative period ' +
            p.comparisonPeriod.from +
            ' — ' +
            p.comparisonPeriod.to,
        ]
      : []),
    ...(p.positionComparisonPeriod
      ? ['Comparative financial position at ' + p.positionComparisonPeriod.to]
      : []),
    p.currency + ' · ' + p.basis,
    ...(p.versionHash ? ['Statement version ' + p.versionHash] : []),
    ...(p.evidence ? ['Ledger evidence ' + p.evidence] : []),
    ...(p.comparisonReason
      ? ['Comparative basis · ' + p.comparisonReason]
      : []),
    ...(p.issues ?? []),
  ];
  const title = 'financial-report-' + p.from + '-' + p.to + '-v' + p.version;
  if (format === 'CSV') {
    const safe = (v: string) =>
      '"' +
      (!/^-?\d+(\.\d+)?$/.test(v) &&
      (/^\s*[=+@-]/.test(v) || /^[\t\r\n]/.test(v))
        ? "'"
        : '') +
      v.replaceAll('"', '""') +
      '"';
    const lines = [
      ...heading.map((s) => [s]),
      ...sections.flatMap((s) => [[s.name], s.headers, ...s.rows, []]),
    ];
    return {
      filename: title + '.csv',
      mime: 'text/csv; charset=utf-8',
      bytes: Buffer.from(
        '\ufeff' + lines.map((l) => l.map(safe).join(',')).join('\r\n'),
      ),
    };
  }
  if (format === 'XLSX') {
    const book = new Workbook();
    book.creator = 'Insurance Max';
    book.created = new Date(p.to + 'T00:00:00Z');
    book.modified = book.created;
    for (const s of sections) {
      const sheet = book.addWorksheet(s.name.slice(0, 31));
      heading.forEach((h) => sheet.addRow([h]));
      sheet.addRow([s.name]);
      sheet.addRow(s.headers).font = { bold: true };
      for (const r of s.rows)
        sheet.addRow(
          r.map((v, i) =>
            [
              'amount',
              'reportingAmount',
              'debit',
              'credit',
              'movement',
              'opening',
              'variance',
              'previous',
            ].includes(s.fields[i]) &&
            v !== '' &&
            v.replace(/[^\d]/g, '').length < 16
              ? Number(v)
              : v,
          ),
        );
      sheet.columns.forEach(
        (c, i) => (c.width = i === 0 ? 42 : s.fields[i] === 'detail' ? 74 : 23),
      );
      sheet.views = [{ state: 'frozen', ySplit: heading.length + 2 }];
    }
    return {
      filename: title + '.xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      bytes: Buffer.from(await book.xlsx.writeBuffer()),
    };
  }
  if (format !== 'PDF') invalid('Choose PDF, Excel or CSV.');
  return {
    filename: title + '.pdf',
    mime: 'application/pdf',
    bytes: await reportPdf(p, sections, heading),
  };
}
