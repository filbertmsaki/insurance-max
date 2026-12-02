import type { EntityManager } from 'typeorm';
import type { ActivePostingBook } from '../../accounting/general-ledger/finance-book-request';
import { invalid } from './exchange-contract';

export type MonitorOptions = {
  search?: string;
  unresolved?: string;
  batchesPage?: string;
  eventsPage?: string;
  collectionsPage?: string;
  crnsPage?: string;
  historyPage?: string;
};

const pageSize = 100;
const lists = {
  batches: {
    rows: `SELECT id,state,error,attempts,updated_at,input->>'system' system,
      jsonb_path_query_array(input,'$.rows[*].externalKey') refs FROM finance_exchange_batches WHERE book_id=$1`,
    search: "concat_ws(' ',id,state,error,system,refs)",
    unresolved: "state='FAILED'",
    order: 'updated_at DESC,id',
    columns: 'id,state,error,attempts,updated_at,system',
  },
  events: {
    rows: `SELECT e.id,e.external_key,s.code system,r.code,r.revision,e.day::text,e.currency,e.total::text,e.candidate_id,j.id journal_id,j.journal_no,e.created_at,
      CASE WHEN r.effect='ARCHIVE' THEN 'ARCHIVED' WHEN rev.id IS NOT NULL THEN 'REVERSED' WHEN j.id IS NOT NULL THEN 'POSTED' WHEN a.state='REJECTED_INACTIVE' THEN 'REJECTED' WHEN a.expires_at<=now() THEN 'APPROVAL_EXPIRED' ELSE 'AWAITING_POSTING' END status
      FROM finance_exchange_events e JOIN finance_exchange_sources s ON s.id=e.source_id JOIN finance_exchange_rules r ON r.id=e.rule_id
      LEFT JOIN finance_foundation_journals j ON j.candidate_id=e.candidate_id AND j.mode='LIVE' AND j.kind='ORIGINAL'
      LEFT JOIN finance_foundation_journals rev ON rev.reversal_of=j.id AND rev.mode='LIVE'
      LEFT JOIN LATERAL (SELECT state,expires_at FROM finance_approval_requests WHERE candidate_id=e.candidate_id ORDER BY expires_at DESC,id DESC LIMIT 1)a ON true
      WHERE s.book_id=$1`,
    search:
      "concat_ws(' ',id,external_key,system,code,status,candidate_id,journal_no)",
    unresolved: "status IN ('APPROVAL_EXPIRED','AWAITING_POSTING','REJECTED')",
    order: 'created_at DESC,id',
    columns: '*',
  },
  collections: {
    rows: `SELECT e.id,e.provider_code,e.provider_event_id,e.status,e.processing_error,e.processed_at,e.payment_transaction_id
      FROM finance_provider_events e JOIN finance_exchange_collection_facts f ON f.event_id=e.id WHERE f.company_id=$1`,
    search:
      "concat_ws(' ',id,provider_code,provider_event_id,status,processing_error,payment_transaction_id)",
    unresolved: "status='UNRESOLVED' OR processing_error IS NOT NULL",
    order: 'processed_at DESC NULLS FIRST,id',
    columns: '*',
  },
  crns: {
    rows: `SELECT r.id,r.invoice_id,i.invoice_no,r.status,r.control_number,e.attempts,e.error,r.created_at FROM finance_exchange_crns e
      JOIN finance_exchange_channels c ON c.id=e.channel_id JOIN payment_references r ON r.id=e.reference_id JOIN invoices i ON i.id=r.invoice_id WHERE c.book_id=$1`,
    search:
      "concat_ws(' ',id,invoice_id,invoice_no,status,control_number,error)",
    unresolved: "error IS NOT NULL OR status='PENDING'",
    order: 'created_at DESC,id',
    columns: '*',
  },
  history: {
    rows: 'SELECT seq,record_id,action,reason,at FROM finance_exchange_audit WHERE book_id=$1',
    search: "concat_ws(' ',record_id,action,reason)",
    unresolved: 'false',
    order: 'seq DESC',
    columns: 'record_id,action,reason,at',
  },
};

export async function monitorHistory(
  m: EntityManager,
  book: ActivePostingBook,
  q: MonitorOptions,
) {
  const search = q.search ?? '';
  if (
    typeof search !== 'string' ||
    search.length > 150 ||
    ![undefined, 'false', 'true'].includes(q.unresolved)
  )
    invalid(
      'Choose a valid history filter and a search term of up to 150 characters.',
    );
  const rows = {} as Record<keyof typeof lists, Record<string, unknown>[]>;
  const more = {} as Record<keyof typeof lists, boolean>;
  for (const name of Object.keys(lists) as (keyof typeof lists)[]) {
    const page = q[`${name}Page`] ?? '1';
    if (!/^[1-9]\d{0,8}$/.test(page))
      invalid('Choose a positive history page.');
    const list = lists[name];
    const data =
      name === 'collections' && book.book_role !== 'PRIMARY'
        ? []
        : await m.query(
            `SELECT ${list.columns} FROM (${list.rows}) records
       WHERE ($2::text='' OR strpos(lower(${list.search}),lower($2))>0) AND (NOT $3::boolean OR (${list.unresolved}))
       ORDER BY ${list.order} LIMIT $4 OFFSET $5`,
            [
              name === 'collections' ? book.company_id : book.book_id,
              search.trim(),
              q.unresolved === 'true',
              pageSize + 1,
              (Number(page) - 1) * pageSize,
            ],
          );
    more[name] = data.length > pageSize;
    rows[name] = data.slice(0, pageSize);
  }
  return { ...rows, more };
}
