import type { EntityManager } from 'typeorm';
import {
  REPORT_DIMENSIONS,
  type FinancialAccount,
  type FinancialLine,
  type ReportPack,
  type ReportRow,
  type SupportingFact,
  type SupportingSection,
} from '@insurance-max/contracts';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import { Money } from './report-validation';

const sections: SupportingSection[] = ['receivables', 'payables', 'assets'];
export function supportingEvidence(facts: SupportingFact[]) {
  const index = new Map<string, Set<string>>();
  for (const f of facts) {
    const keys: string[][] = [
      [f.section, f.currency],
      [f.section, f.currency, 'party', f.party],
      [f.section, f.currency, 'ledger', f.advance ? 'advance' : 'payable'],
    ];
    if (f.item) keys.push([f.section, f.currency, 'item', f.item]);
    if (f.source) {
      keys.push([f.section, f.currency, 'source', f.source]);
      keys.push([
        f.section,
        f.currency,
        'activity',
        f.source,
        f.party,
        f.kind,
        f.item,
      ]);
      keys.push([
        f.section,
        f.currency,
        'apActivity',
        f.source,
        f.party,
        f.advance ? 'advance' : 'payable',
      ]);
    }
    for (const fields of keys) {
      const key = JSON.stringify(fields),
        journals = index.get(key) ?? new Set<string>();
      for (const j of f.journals) journals.add(j);
      index.set(key, journals);
    }
  }
  return (...fields: string[]) =>
    [...(index.get(JSON.stringify(fields)) ?? [])].sort();
}
type NativeFact = Omit<SupportingFact, 'journals'> & {
  source: string;
  journal?: string;
  related?: string;
  receipt?: string;
  owner?: string;
  imported?: boolean;
};
export async function supportingFacts(
  m: EntityManager,
  b: ActivePostingBook,
  through: string,
  lines: FinancialLine[],
  opening: string,
): Promise<SupportingFact[]> {
  const sources = new Map<string, FinancialLine[]>(),
    journals = new Map<string, FinancialLine[]>();
  for (const line of lines) {
    const batch = journals.get(line.journal) ?? [];
    batch.push(line);
    journals.set(line.journal, batch);
    if (line.sourceId) {
      const all = sources.get(line.sourceId) ?? [];
      all.push(line);
      sources.set(line.sourceId, all);
    }
  }
  const ar: NativeFact[] = await m.query(
    `SELECT 'receivables' section,a.day::text,a.currency,a.customer_id::text party,coalesce(c.display_name,c.company_name,c.customer_no) label,
    a.invoice_id::text item,a.reference,a.kind,a.net::text amount,a.invoice_delta::text "itemDelta",i.due_date::text due,a.source::text source,
    coalesce(al.receipt_id,ar.receipt_id)::text receipt,ar.journal_id::text journal,coalesce(ar.book_id,oi.book_id)::text owner,
    a.kind IN ('OPENING_INVOICE','OPENING_VOID') imported,
    jsonb_strip_nulls(jsonb_build_object('BRANCH',coalesce(i.branch_id,r.branch_id))) || coalesce(r.finance_dimensions,'{}') || coalesce(i.finance_dimensions,'{}') || coalesce(ar.data->'dimensions','{}') dimensions
    FROM finance_ar_activity($1,$2) a JOIN customers c ON c.id=a.customer_id
    LEFT JOIN invoices i ON i.id=a.invoice_id LEFT JOIN receipt_allocations al ON al.id=a.source
    LEFT JOIN finance_ar_documents ar ON ar.id=a.source LEFT JOIN receipts r ON r.id=coalesce(al.receipt_id,ar.receipt_id,a.source)
    LEFT JOIN finance_ar_opening_items op ON op.invoice_id=a.invoice_id LEFT JOIN finance_ar_documents oi ON oi.id=op.import_id
    WHERE a.day<=$3 ORDER BY a.day,a.source,a.kind,a.invoice_id`,
    [b.company_id, b.timezone, through],
  );
  const ap: NativeFact[] = await m.query(
    `SELECT 'payables' section,d.posted_date::text AS "day",i.currency,i.party,i.party label,i.id::text item,d.reference,d.kind,v.amount::text amount,
    v.amount::text "itemDelta",i.due_date::text due,d.id::text source,d.book_id::text owner,d.journal_id::text journal,i.kind IN ('ADVANCE','IMPREST') advance,
    d.data->'details' ? 'openingImportId' imported, coalesce(i.data->'dimensions','{}') dimensions
    FROM finance_ap_movements v JOIN finance_ap_status d ON d.id=v.document_id JOIN finance_ap_records i ON i.id=v.item_id
    WHERE EXISTS(SELECT 1 FROM finance_operating_setups s WHERE s.book_id=d.book_id AND s.company_id=$1) AND d.posted_date<=$2 AND (d.book_id=$3 OR d.id=ANY($4::uuid[])) ORDER BY d.posted_date,d.sequence,i.id`,
    [b.company_id, through, b.book_id, [...sources.keys()]],
  );
  const assets: NativeFact[] = await m.query(
    `SELECT 'assets' section,d.effective_date::text AS "day",d.currency,d.code party,d.code item,coalesce(x.asset->>'name',d.code) label,
    d.reference,d.kind,d.id::text source,d.book_id::text owner,coalesce(d.journal_id,f.journal_id)::text journal,
    sum((coalesce((x.asset->>'cost')::numeric,0)-coalesce((x.asset->>'accumulated')::numeric,0)-coalesce((x.asset->>'impairment')::numeric,0))*x.sign)::text amount,
    coalesce(x.asset->'dimensions','{}') dimensions
    FROM finance_fa_documents d LEFT JOIN finance_fa_documents p ON p.id=d.prior_id
    LEFT JOIN LATERAL(SELECT s.journal_id FROM finance_fa_sources s WHERE s.document_id=d.id LIMIT 1) f ON true
    CROSS JOIN LATERAL (VALUES(d.plan->'asset',1),(p.plan->'asset',-1)) x(asset,sign)
    WHERE d.company_id=$1 AND d.state='POSTED' AND d.effective_date<=$2 AND jsonb_typeof(x.asset)='object'
    AND (d.book_id=$3 OR d.id=ANY($4::uuid[])) GROUP BY d.id,f.journal_id,coalesce(x.asset->>'name',d.code),coalesce(x.asset->'dimensions','{}') ORDER BY d.effective_date,d.sequence,coalesce(x.asset->'dimensions','{}')::text`,
    [b.company_id, through, b.book_id, [...sources.keys()]],
  );
  const facts: SupportingFact[] = [];
  for (const row of [...ar, ...ap, ...assets]) {
    const direct = sources.get(row.source) ?? [],
      reversed = row.kind.includes('REVERS') || row.kind === 'VOID';
    const selected = direct.filter((l) =>
      reversed
        ? l.originalJournal || /REVERS|VOID/.test(l.sourceType ?? '')
        : !l.originalJournal && !/REVERS|VOID/.test(l.sourceType ?? ''),
    );
    const evidence = selected.length
      ? selected
      : (row.journal && journals.get(row.journal)) ||
        (row.kind.includes('ALLOCATION')
          ? sources.get(row.receipt ?? '')
          : undefined) ||
        [];
    const linked = new Set(evidence.map((l) => l.journal));
    if (row.journal && journals.has(row.journal)) linked.add(row.journal);
    if (
      row.owner !== b.book_id &&
      !linked.size &&
      (row.owner || row.section !== 'receivables' || b.book_role !== 'PRIMARY')
    )
      continue;
    if (row.imported && row.owner === b.book_id && !linked.size)
      linked.add(opening);
    const dimensions: FinancialLine['dimensions'] = {};
    for (const key of REPORT_DIMENSIONS) {
      const values = new Set(evidence.map((l) => l.dimensions[key]));
      const first = evidence[0]?.dimensions[key];
      const val =
        row.dimensions?.[key] ?? (values.size === 1 ? first : undefined);
      if (val) dimensions[key] = val;
    }
    facts.push({
      source: row.source,
      section: row.section,
      day: row.day,
      currency: row.currency,
      party: row.party,
      label: row.label,
      item: row.item ?? '',
      reference: row.reference,
      kind: row.kind,
      amount: row.amount,
      itemDelta: row.itemDelta ?? row.amount,
      ...(row.due ? { due: row.due } : {}),
      opening: !!row.imported,
      advance: !!row.advance,
      dimensions,
      journals: [...linked].sort(),
    });
  }
  return facts;
}

export function supportingRows(
  section: SupportingSection,
  facts: SupportingFact[],
  from: string,
  to: string,
): ReportRow[] {
  const rows: ReportRow[] = [],
    groups = new Map<string, SupportingFact[]>();
  for (const f of facts)
    if (f.section === section && f.day <= to) {
      const key = f.currency + '/' + f.party + (f.advance ? '/advance' : '');
      const group = groups.get(key) ?? [];
      group.push(f);
      groups.set(key, group);
    }
  for (const [key, group] of groups) {
    const first = group[0];
    let open = new Money(0),
      movement = new Money(0);
    const items = new Map<
      string,
      { due?: string; n: InstanceType<typeof Money>; journals: Set<string> }
    >();
    const links = new Set<string>();
    for (const f of group) {
      f.journals.forEach((j) => links.add(j));
      if (f.day < from || (f.opening && f.day === from))
        open = open.plus(f.amount);
      else {
        movement = movement.plus(f.amount);
        rows.push({
          key: 'activity/' + key + '/' + rows.length,
          label: f.reference,
          currency: f.currency,
          amount: f.amount,
          journals: f.journals,
          dimensions: f.dimensions,
          reference: f.reference,
          detail: f.day + ' · ' + f.kind,
          ...(f.supportingRate ? { supportingRate: f.supportingRate } : {}),
        });
      }
      if (f.item) {
        const item = items.get(f.item) ?? {
          due: f.due,
          n: new Money(0),
          journals: new Set<string>(),
        };
        item.n = item.n.plus(f.itemDelta ?? f.amount);
        for (const journal of f.journals) item.journals.add(journal);
        items.set(f.item, item);
      }
    }
    rows.push({
      key: 'balance/' + key,
      label: first.label + (first.advance ? ' · Advances' : ''),
      currency: first.currency,
      opening: open.toFixed(),
      movement: movement.toFixed(),
      amount: open.plus(movement).toFixed(),
      journals: [...links],
      ...(first.supportingRate ? { supportingRate: first.supportingRate } : {}),
    });
    if (section === 'assets' || first.advance) continue;
    const aging = new Map<
      string,
      { sum: InstanceType<typeof Money>; journals: Set<string> }
    >();
    for (const { due, n, journals } of items.values()) {
      if (n.isZero()) continue;
      const days = due ? (Date.parse(to) - Date.parse(due)) / 86400000 : NaN;
      const bucket = n.lt(0)
        ? 'Credit'
        : !due
          ? 'Undated'
          : days <= 0
            ? 'Current'
            : days <= 30
              ? '1–30'
              : days <= 60
                ? '31–60'
                : days <= 90
                  ? '61–90'
                  : 'Over 90';
      const entry = aging.get(bucket) ?? {
        sum: new Money(0),
        journals: new Set<string>(),
      };
      entry.sum = entry.sum.plus(n);
      for (const j of journals) entry.journals.add(j);
      aging.set(bucket, entry);
    }
    for (const [bucket, entry] of aging)
      rows.push({
        key: 'aging/' + key + '/' + bucket,
        label: first.label + ' · ' + bucket,
        amount: entry.sum.toFixed(),
        currency: first.currency,
        journals: [...entry.journals],
        ...(first.supportingRate
          ? { supportingRate: first.supportingRate }
          : {}),
      });
  }
  return rows;
}

export function ledgerSupport(
  section: SupportingSection,
  accounts: FinancialAccount[],
  lines: FinancialLine[],
  currency: string,
): ReportRow[] {
  return accounts
    .filter((a) => a.supporting === section)
    .flatMap((a) => {
      const legs = lines.filter((l) => l.account === a.account),
        sign = section === 'payables' ? -1 : 1;
      if (!legs.length) return [];
      let opening = new Money(0),
        movement = new Money(0);
      const entries: ReportRow[] = [];
      for (const l of legs) {
        const n = new Money(l.debit).minus(l.credit).times(sign);
        if (l.opening) opening = opening.plus(n);
        else {
          movement = movement.plus(n);
          entries.push({
            key: 'ledger/activity/' + a.account + '/' + entries.length,
            label: l.reference,
            reference: l.journal,
            amount: n.toFixed(),
            currency,
            accounts: [a.account],
            journals: [l.journal],
            dimensions: l.dimensions,
            detail: l.day + ' · Book ledger',
          });
        }
      }
      return [
        {
          key: 'ledger/balance/' + a.account,
          label: 'Ledger control · ' + a.name,
          amount: opening.plus(movement).toFixed(),
          opening: opening.toFixed(),
          movement: movement.toFixed(),
          currency,
          accounts: [a.account],
        },
        ...entries,
      ];
    });
}

export function supportingAmounts(
  rows: ReportRow[],
  currency: string,
  rates: Record<string, string>,
  scale: number,
  issues: string[],
) {
  return rows.map((row) => {
    const source = row.currency ?? currency,
      rate = source === currency ? '1' : (row.supportingRate ?? rates[source]);
    if (!rate && !new Money(row.amount).isZero()) {
      const issue =
        'Supply the approved closing exchange rate for ' +
        source +
        ' to ' +
        currency +
        ' for the supporting schedules.';
      if (!issues.includes(issue)) issues.push(issue);
      return { ...row, currency: source, reportingCurrency: currency };
    }
    return {
      ...row,
      currency: source,
      reportingCurrency: currency,
      reportingAmount: new Money(row.amount)
        .times(rate ?? 0)
        .toDecimalPlaces(scale)
        .toFixed(),
    };
  });
}
export const supportingSections = sections;
