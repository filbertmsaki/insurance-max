import type { EntityManager } from 'typeorm';
import type { ActivePostingBook } from '../accounting/general-ledger/finance-book-request';
import { conflict, options } from './planning-controls';
import type { PlanDocument } from './budget-program';
export async function activateRetention(
  m: EntityManager,
  b: ActivePostingBook,
  d: PlanDocument,
  user: string,
) {
  const p = d.body;
  const resource = options(p.resource, [
    'documents',
    'regulatory_returns',
    'regulatory_return_submissions',
  ]);
  if (d.kind === 'HOLD') {
    await m.query('LOCK TABLE legal_holds IN SHARE ROW EXCLUSIVE MODE');
    const [target] = await m.query(
      'SELECT id FROM ' + resource + ' WHERE id=$1 AND company_id=$2 FOR SHARE',
      [p.record, b.company_id],
    );
    if (!target) conflict('Select a record owned by this company.');
    const code = 'FIN09-' + resource;
    if (p.operation === 'PLACE') {
      const [prior] = await m.query(
        'SELECT id FROM legal_holds WHERE company_id=$1 AND resource_type=$2 AND resource_id=$3 AND hold_code=$4 AND active',
        [b.company_id, resource, p.record, code],
      );
      if (prior) conflict('A finance hold already protects this record.');
      await m.query(
        'INSERT INTO legal_holds(company_id,hold_code,resource_type,resource_id,reason,created_by) VALUES($1,$2,$3,$4,$5,$6)',
        [b.company_id, code, resource, p.record, p.reason, user],
      );
    } else {
      const rows = await m.query(
        'UPDATE legal_holds SET active=false,released_by=$4,released_at=now() WHERE company_id=$1 AND resource_type=$2 AND resource_id=$3 AND hold_code=$5 AND active RETURNING id',
        [b.company_id, resource, p.record, user, code],
      );
      if (!rows[0]?.length)
        conflict('Select a record with an active finance hold.');
    }
  } else {
    const code = 'FIN09_' + resource.toUpperCase();
    await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
      'finance-retention/' + b.company_id + '/' + resource,
    ]);
    const [prior] = await m.query(
      'SELECT version_number FROM data_retention_policies WHERE company_id=$1 AND policy_code=$2 ORDER BY version_number DESC LIMIT 1 FOR UPDATE',
      [b.company_id, code],
    );
    await m.query(
      `INSERT INTO data_retention_policies(company_id,policy_code,policy_name,resource_type,version_number,status,action,retention_days,dry_run_default,archive_before_delete,rules,created_by,finance_effective_from,finance_timezone)
      VALUES($1,$2,$3,$4,$5,'SCHEDULED',$6,$7,true,$8,$9,$10,$11,$12)`,
      [
        b.company_id,
        code,
        d.title,
        resource,
        (prior?.version_number ?? 0) + 1,
        p.action,
        p.days,
        p.action === 'DELETE',
        { triggerColumn: p.trigger, basis: p.basis, approval: d.id },
        user,
        d.day,
        b.timezone,
      ],
    );
    await m.query('SELECT finance_refresh_retention($1)', [b.company_id]);
  }
}
