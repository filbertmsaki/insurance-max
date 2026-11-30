import { ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { PresentationRates } from '@insurance-max/contracts';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import type { GroupInput } from './report-consolidation';
import { Money } from './report-validation';

export async function periodRates(
  m: EntityManager,
  b: ActivePostingBook,
  from: string,
  to: string,
  source: string,
  target: string,
  historical?: PresentationRates,
): Promise<PresentationRates> {
  if (source === target)
    return {
      currency: target,
      openingRate: '1',
      closingRate: '1',
      averageRate: '1',
      equityRate: '1',
      rateEvidence: 'Same reporting currency',
    };
  const daily: { day: string; rate: string | null; sources: string[] }[] =
    await m.query(
      `WITH days AS (
    SELECT stamp::date "day" FROM generate_series($2::date,$3::date,'1 day'::interval) stamp)
    SELECT day::text, (CASE WHEN $4=$6 THEN 1 ELSE src.rate END / CASE WHEN $5=$6 THEN 1 ELSE dest.rate END)::text rate,
      array_remove(ARRAY[src.id::text,dest.id::text],NULL) sources FROM days
    LEFT JOIN LATERAL (SELECT (p.payload->>'rate')::numeric rate,p.id FROM finance_foundation_documents p JOIN finance_foundation_decisions e ON e.document_id=p.id AND e.state='REVIEWED'
      WHERE p.parent_id=$1 AND p.kind='EXCHANGE_RATE' AND p.payload->>'transactionCurrency'=$4 AND (p.payload->>'rateDate')::date<=day AND (p.payload->>'validTo')::date>day
        AND day-(p.payload->>'rateDate')::date<=$7 ORDER BY p.payload->>'rateDate' DESC,p.version DESC,p.id LIMIT 1) src ON true
    LEFT JOIN LATERAL (SELECT (p.payload->>'rate')::numeric rate,p.id FROM finance_foundation_documents p JOIN finance_foundation_decisions e ON e.document_id=p.id AND e.state='REVIEWED'
      WHERE p.parent_id=$1 AND p.kind='EXCHANGE_RATE' AND p.payload->>'transactionCurrency'=$5 AND (p.payload->>'rateDate')::date<=day AND (p.payload->>'validTo')::date>day
        AND day-(p.payload->>'rateDate')::date<=$7 ORDER BY p.payload->>'rateDate' DESC,p.version DESC,p.id LIMIT 1) dest ON true ORDER BY day`,
      [
        b.context_id,
        from,
        to,
        source,
        target,
        b.context.functionalCurrency,
        b.context.maxRateAgeDays,
      ],
    );
  if (!daily.length || daily.some((d) => !d.rate))
    throw new ConflictException(
      'Review dated exchange rates covering the period or approve period-specific schedule inputs.',
    );
  const average = daily
    .reduce((s, d) => s.plus(d.rate!), new Money(0))
    .div(daily.length)
    .toDecimalPlaces(12)
    .toFixed();
  return {
    currency: target,
    openingRate: new Money(daily[0].rate!).toDecimalPlaces(12).toFixed(),
    closingRate: new Money(daily[daily.length - 1].rate!)
      .toDecimalPlaces(12)
      .toFixed(),
    averageRate: average,
    equityRate:
      historical?.equityRate ??
      new Money(daily[0].rate!).toDecimalPlaces(12).toFixed(),
    historicalRates: historical?.historicalRates ?? {},
    rateEvidence:
      'FIN-01 reviewed daily rates, ' +
      source +
      ' to ' +
      target +
      ' from ' +
      from +
      ' through ' +
      to +
      '; ' +
      new Set(daily.flatMap((d) => d.sources)).size +
      ' approved quotes',
  };
}
export async function scheduledGroup(
  m: EntityManager,
  b: ActivePostingBook,
  name: string,
  currency: string,
  from: string,
  to: string,
): Promise<GroupInput> {
  const [prior] = await m.query(
    "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='GROUP' AND state='APPROVED' AND ends<$2 AND payload#>>'{input,name}'=$3 AND payload#>>'{pack,currency}'=$4 ORDER BY ends DESC,version DESC LIMIT 1",
    [b.book_id, from, name, currency],
  );
  if (!prior)
    throw new ConflictException(
      'Approve the first group perimeter or enter period-specific group inputs for this schedule.',
    );
  const template = prior.payload.input as GroupInput,
    members: GroupInput['members'] = [],
    ids = new Map<string, string>();
  if (template.adjustments?.length)
    throw new ConflictException(
      'Review period-specific consolidation adjustments in the schedule inputs.',
    );
  for (const member of template.members) {
    const [release] = await m.query(
      `SELECT fresh.id,old.payload#>>'{pack,currency}' currency FROM finance_fr_documents old
      JOIN LATERAL (SELECT p.id FROM finance_fr_documents p WHERE p.book_id=old.book_id AND p.kind='PACK' AND p.state='APPROVED' AND p.starts=$2 AND p.ends=$3 AND p.payload#>>'{pack,currency}'=old.payload#>>'{pack,currency}' ORDER BY p.version DESC LIMIT 1) fresh ON true
      WHERE old.id=$1 AND (old.book_id=$4 OR EXISTS(SELECT 1 FROM finance_fr_documents sh WHERE sh.book_id=old.book_id AND sh.kind='SHARE' AND sh.state='APPROVED' AND sh.payload->>'sourceReport'=fresh.id::text AND sh.payload->>'targetBook'=($4::uuid)::text))`,
      [member.reportId, from, to, b.book_id],
    );
    if (!release)
      throw new ConflictException(
        'Awaiting the approved period statement and sharing authorization for ' +
          member.label +
          '.',
      );
    ids.set(member.reportId, release.id);
    const rates = await periodRates(
      m,
      b,
      from,
      to,
      release.currency,
      currency,
      { ...member, currency },
    );
    members.push({ ...member, ...rates, reportId: release.id });
  }
  const [comparable] = await m.query(
    "SELECT id FROM finance_fr_documents WHERE book_id=$1 AND kind='GROUP' AND state='APPROVED' AND payload#>>'{input,name}'=$2 AND payload#>>'{pack,currency}'=$3 AND starts=($4::date-interval '1 year')::date AND ends=($5::date-interval '1 year')::date ORDER BY version DESC LIMIT 1",
    [b.book_id, name, currency, from, to],
  );
  return {
    name,
    members,
    notes: [],
    adjustments: [],
    ...(comparable ? { comparisonId: comparable.id } : {}),
    eliminations: template.eliminations.map((p) => ({
      ...p,
      leftReport: ids.get(p.leftReport)!,
      rightReport: ids.get(p.rightReport)!,
    })),
  };
}
