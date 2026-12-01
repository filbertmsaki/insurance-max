import type { EntityManager } from 'typeorm';
import type { ReportRow } from '@insurance-max/contracts';
import { Money } from './report-validation';

/** Filing and settlement evidence known by the end of the report, in each return's original currency. */
export async function filedTaxRows(
  m: EntityManager,
  book: string,
  from: string,
  to: string,
): Promise<ReportRow[]> {
  const filings: {
    id: string;
    reference: string;
    currency: string;
    starts: string;
    ends: string;
    acknowledgement: string;
    assessed: string;
    paid: string;
    credit: string;
    superseded: boolean;
    journals: string[];
  }[] = await m.query(
    `WITH filed AS (
       SELECT d.*,coalesce(d.data->>'root',d.id::text) root FROM finance_cycle_documents d
       WHERE d.book_id=$1 AND d.kind='TAX_RETURN' AND (d.state='POSTED' OR d.state='APPROVED' AND NOT d.financial)
         AND d.data->'filing'->>'day'<=$3 AND d.data->>'end' BETWEEN $2 AND $3
     )
     SELECT d.id,d.reference,d.currency,d.data->>'from' starts,d.data->>'end' ends,
       d.data->'filing'->>'reference' acknowledgement,d.amount::text assessed,coalesce(d.data->>'credit','0') credit,
       coalesce(pay.amount,0)::text paid,EXISTS(SELECT 1 FROM filed newer WHERE newer.data->>'supersedes'=d.id::text) superseded,
       array_remove(ARRAY[d.journal_id] || coalesce(pay.journals,'{}'::uuid[]),NULL) journals
     FROM filed d LEFT JOIN LATERAL (
       SELECT sum(p.amount) amount,array_agg(j.id ORDER BY j.accounting_date,j.id) journals
       FROM finance_cycle_documents p JOIN finance_foundation_journals j ON j.id=p.journal_id AND j.book_id=p.book_id AND j.mode='LIVE'
       WHERE p.book_id=d.book_id AND p.kind='TAX_PAYMENT' AND p.state='POSTED' AND p.currency=d.currency
         AND p.data->>'root'=d.root AND j.accounting_date<=$3::date AND NOT EXISTS(
           SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE' AND rev.accounting_date<=$3::date)
     ) pay ON true ORDER BY d.data->>'end',d.root,d.created_at,d.id`,
    [book, from, to],
  );
  return filings.flatMap((f) => {
    const key = 'filing/' + f.id + '/',
      detail = [
        f.reference,
        f.acknowledgement,
        f.starts + ' to ' + f.ends,
      ].join(' - ');
    const evidence = { currency: f.currency, detail, journals: f.journals };
    const amounts: [string, string, string][] = [
      [
        'assessed',
        f.superseded ? 'Superseded filed liability' : 'Filed liability',
        f.assessed,
      ],
    ];
    if (!f.superseded) {
      const remaining = new Money(f.assessed).minus(f.paid);
      amounts.push(
        ['paid', 'Posted payments', f.paid],
        [
          'due',
          'Outstanding statutory liability',
          Money.max(remaining, 0).toFixed(),
        ],
        [
          'credit',
          'Refundable tax credit',
          new Money(f.credit).plus(Money.max(remaining.neg(), 0)).toFixed(),
        ],
      );
    }
    return amounts.map(([type, label, amount]) => ({
      ...evidence,
      key: key + type,
      label: label + ' - ' + f.reference,
      amount,
    }));
  });
}
