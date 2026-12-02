import { ForbiddenException } from '@nestjs/common';
import { companyRegulatoryAuthority } from '../../regulatory-compliance/services/company-regulatory-authority';
import { DateTime } from 'luxon';
import type { EntityManager } from 'typeorm';
import { FinancePermissions } from '../governance/finance-permissions/finance.permissions';
import { RegulatoryPermissions } from '../../regulatory-compliance/regulatory.permissions';
import { ASSURANCE_KINDS, type AssuranceKind } from '@insurance-max/contracts';
import {
  ownedEvidence,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import {
  bad,
  conflict,
  day,
  event,
  id,
  label,
  options,
} from './planning-controls';
import type { PlanDocument } from './budget-program';
import { financeConfigurationHash } from '../foundation/finance-configuration/finance-configuration.types';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';

export async function publishObligation(
  m: EntityManager,
  b: ActivePostingBook,
  d: PlanDocument,
  a: FoundationActor,
) {
  const v = d.body;
  await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    'regulatory/' + b.company_id,
  ]);
  if (b.book_role !== 'PRIMARY')
    conflict(
      'Configure company filing obligations on the primary accounting book.',
    );
  let authority: { id: string; active: boolean };
  if (!v.authorityCode || v.authorityCode === 'TIRA')
    authority = await companyRegulatoryAuthority(m, b.company_id);
  else {
    const [current] = await m.query(
      'SELECT id,active,authority_type,jurisdiction_code FROM regulatory_authority_profiles WHERE company_id=$1 AND authority_code=$2',
      [b.company_id, v.authorityCode],
    );
    if (
      current &&
      (current.authority_type !== v.authorityType ||
        current.jurisdiction_code !== v.jurisdiction)
    )
      conflict('Use the existing authority classification and jurisdiction.');
    authority =
      current ??
      (
        await m.query(
          "INSERT INTO regulatory_authority_profiles(company_id,authority_code,authority_name,authority_type,jurisdiction_code,submission_channel) VALUES($1,$2,$3,$4,$5,'MANUAL') RETURNING id,active",
          [
            b.company_id,
            v.authorityCode,
            v.authorityName,
            v.authorityType,
            v.jurisdiction,
          ],
        )
      )[0];
  }
  if (!authority.active)
    conflict('The company reporting authority is inactive.');
  const [old] = await m.query(
    `SELECT *,effective_from::text FROM regulatory_obligation_definitions WHERE company_id=$1 AND report_code=$2 ORDER BY version_number DESC LIMIT 1 FOR UPDATE`,
    [b.company_id, v.code],
  );
  const rule =
    v.dueMode === 'PERIOD_END_OFFSET'
      ? {
          type: 'PERIOD_END_OFFSET',
          offsetValue: v.offsetValue,
          offsetUnit: v.offsetUnit,
          nonWorkingDates: v.nonWorkingDates ?? [],
        }
      : {
          type: 'DAY_OF_MONTH_AFTER_PERIOD',
          day: v.dueDay,
          monthsAfterPeriod: v.monthsAfter,
          adjustForWeekend: true,
          weekendAdjustment: 'NEXT_WORKING_DAY',
          ...(v.nonWorkingDates?.length
            ? { nonWorkingDates: v.nonWorkingDates }
            : {}),
        };
  if (
    old &&
    old.authority_profile_id === authority.id &&
    old.frequency === v.frequency &&
    old.definition_snapshot?.periodStart === v.periodStart &&
    old.definition_snapshot?.periodEnd === v.periodEnd &&
    financeConfigurationHash(old.due_date_rule) ===
      financeConfigurationHash(rule)
  )
    return;
  if (old && old.effective_from >= d.day)
    conflict('Use a later effective date for the next obligation version.');
  if (old) {
    const [generated] = await m.query(
      'SELECT id FROM regulatory_obligation_instances WHERE definition_id=$1 AND period_start>=$2 LIMIT 1',
      [old.id, d.day],
    );
    if (generated)
      conflict(
        'The previous definition already issued obligations for these dates. Choose the next unissued period.',
      );
    await m.query(
      'UPDATE regulatory_obligation_definitions SET effective_to=$2::date-1 WHERE id=$1',
      [old.id, d.day],
    );
  }
  await m.query(
    `INSERT INTO regulatory_obligation_definitions(company_id,authority_profile_id,obligation_code,obligation_name,obligation_type,frequency,effective_from,
    due_date_rule,report_code,requires_approval,requires_submission_evidence,requires_reconciliation,active,version_number,definition_snapshot,definition_snapshot_hash,created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true,true,true,true,$10,$11,$12,$13)`,
    [
      b.company_id,
      authority.id,
      old?.obligation_code ?? v.code,
      d.title,
      old?.obligation_type ?? 'RETURN',
      v.frequency,
      d.day,
      rule,
      v.code,
      (old?.version_number ?? 0) + 1,
      v,
      financeConfigurationHash(v),
      a.sourceUserId,
    ],
  );
}
const parentKinds: Partial<Record<AssuranceKind, AssuranceKind[]>> = {
  CONTROL: ['RISK'],
  FINDING: [
    'INTERNAL_AUDIT',
    'EXTERNAL_AUDIT',
    'CONTROL',
    'EXCEPTION',
    'ANOMALY',
  ],
  ACTION: ['FINDING', 'EXCEPTION', 'ANOMALY', 'CONTROL'],
};
type MonitorActor = {
  subjectId: string | null;
  naturalPersonId: string | null;
  sourceUserId?: string | null;
};
type CaseScope = { branch_id: string | null; department_id: string | null };
async function validateCaseScope(
  m: EntityManager,
  b: ActivePostingBook,
  kind: string,
  parent: CaseScope | undefined,
  branch: string | null,
  department: string | null,
) {
  if (!branch && !department) return;
  if (
    kind === 'ACCESS_REVIEW' ||
    (parent?.branch_id && parent.branch_id !== branch) ||
    (parent?.department_id && parent.department_id !== department)
  )
    bad('Select a scope consistent with the parent case and case type.');
  const fields = await documentDimensionFields(m, b.company_id, b.book_id);
  for (const [code, value] of [
    ['BRANCH', branch],
    ['DEPARTMENT', department],
  ]) {
    if (
      value &&
      !fields
        .find((f) => f.code === code)
        ?.options?.some((o) => o.value === value)
    )
      bad('Select a branch or department approved for this book.');
  }
}

export async function assignCaseScope(
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  key: string,
  input: { branch?: string; department?: string; reason?: string },
) {
  const branch = input?.branch ? id(input.branch) : null;
  const department = input?.department ? id(input.department) : null;
  const reason = label(input?.reason, 'scope assignment reason', 1000);
  if (!branch && !department)
    bad('Select a branch or department for this case.');
  const [c] = await m.query(
    'SELECT *,due::text FROM finance_assurance_cases WHERE book_id=$1 AND id=$2 FOR UPDATE',
    [b.book_id, id(key)],
  );
  if (!c) bad('Select an existing case in this book.');
  if (c.branch_id === branch && c.department_id === department) return c;
  if (c.state === 'CLOSED' || c.branch_id || c.department_id)
    conflict('Select an active company-wide case to assign.');
  const [parent] = c.parent_id
    ? await m.query(
        'SELECT branch_id,department_id FROM finance_assurance_cases WHERE book_id=$1 AND id=$2',
        [b.book_id, c.parent_id],
      )
    : [];
  await validateCaseScope(m, b, c.kind, parent, branch, department);
  const [child] = await m.query(
    `SELECT id FROM finance_assurance_cases WHERE book_id=$1 AND parent_id=$2
    AND (($3::uuid IS NOT NULL AND branch_id IS DISTINCT FROM $3) OR ($4::uuid IS NOT NULL AND department_id IS DISTINCT FROM $4)) LIMIT 1`,
    [b.book_id, key, branch, department],
  );
  if (child)
    conflict('Assign compatible scopes to the linked child cases first.');
  const [assigned] = await m.query(
    'UPDATE finance_assurance_cases SET branch_id=$3, department_id=$4 WHERE book_id=$1 AND id=$2 RETURNING *,due::text',
    [b.book_id, key, branch, department],
  );
  await event(
    m,
    { book: b.book_id, source: key, action: c.kind },
    a,
    'ASSIGN_SCOPE',
    c.state,
    c.state,
    reason,
    'REVIEWER',
    { branch, department },
  );
  return assigned;
}
export async function openCase(
  m: EntityManager,
  b: ActivePostingBook,
  a: MonitorActor,
  input: any,
) {
  const kind = options(input?.kind, ASSURANCE_KINDS),
    reference = label(input.reference, 'case reference', 120),
    title = label(input.title, 'case title'),
    owner = id(input.owner),
    due = day(input.due),
    details = label(input.details, 'case details', 3000),
    source = label(input.source, 'source reference', 255);
  const auditor = kind === 'EXTERNAL_AUDIT' ? id(input.auditor) : null;
  const [parent] = input.parent
    ? await m.query(
        'SELECT kind,state,branch_id,department_id FROM finance_assurance_cases WHERE book_id=$1 AND id=$2 FOR SHARE',
        [b.book_id, id(input.parent)],
      )
    : [];
  const branch = input.branch ? id(input.branch) : (parent?.branch_id ?? null);
  const department = input.department
    ? id(input.department)
    : (parent?.department_id ?? null);
  if (auditor) {
    const [invited] = await m.query(
      "SELECT user_id FROM company_users WHERE company_id=$1 AND user_id=$2 AND status='active'",
      [b.company_id, auditor],
    );
    if (!invited || auditor === owner)
      bad('Select an independent active audit reader for this engagement.');
  }
  const [existing] = await m.query(
    'SELECT *,due::text FROM finance_assurance_cases WHERE book_id=$1 AND kind=$2 AND reference=$3',
    [b.book_id, kind, reference],
  );
  if (existing) {
    if (
      existing.title !== title ||
      existing.owner_id !== owner ||
      existing.due !== due ||
      existing.details !== details ||
      existing.source_ref !== source ||
      existing.auditor_user !== auditor ||
      existing.parent_id !== (input.parent ?? null)
    )
      conflict('This reference identifies another case.');
    if (
      existing.branch_id !== branch ||
      existing.department_id !== department
    ) {
      const [assigned] =
        !branch && !department
          ? await m.query(
              "SELECT 1 FROM finance_control_events WHERE book_id=$1 AND source=$2 AND action='ASSIGN_SCOPE' LIMIT 1",
              [b.book_id, existing.id],
            )
          : [];
      if (!assigned) conflict('This reference identifies another case scope.');
    }
    return existing;
  }
  await validateCaseScope(m, b, kind, parent, branch, department);
  const [member] = await m.query(
    "SELECT user_id FROM company_users WHERE company_id=$1 AND user_id=$2 AND status='active'",
    [b.company_id, owner],
  );
  if (!member) bad('Assign an active company member.');
  if (parentKinds[kind] || input.parent) {
    if (
      !parent ||
      parent.state === 'CLOSED' ||
      (parentKinds[kind] && !parentKinds[kind].includes(parent.kind))
    )
      bad('Choose an open parent engagement, risk or finding.');
  }
  const [c] = await m.query(
    `INSERT INTO finance_assurance_cases(book_id,kind,reference,title,owner_id,maker,due,parent_id,source_ref,details,auditor_user,branch_id,department_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *,due::text`,
    [
      b.book_id,
      kind,
      reference,
      title,
      owner,
      a.naturalPersonId,
      due,
      input.parent ?? null,
      source,
      details,
      auditor,
      branch,
      department,
    ],
  );
  if (kind === 'ACCESS_REVIEW') {
    await m.query(
      `INSERT INTO finance_access_review_items(case_id,authority_id,subject_id,person,capability)
      SELECT $1,id,subject_id,natural_person_id,capability FROM finance_foundation_authorities WHERE book_id=$2 AND revoked_at IS NULL
      AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())`,
      [c.id, b.book_id],
    );
    await m.query(
      `INSERT INTO finance_access_review_items(case_id,authority_id,grant_kind,subject_id,person,capability)
      SELECT $1,id,'MANDATE',subject_id,natural_person_id,role_code||' / '||currency||' '||max_amount::text FROM finance_approval_mandates
      WHERE book_id=$2 AND state='ENABLED' AND revoked_at IS NULL AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())`,
      [c.id, b.book_id],
    );
    await m.query(
      `INSERT INTO finance_access_review_items(case_id,authority_id,grant_kind,subject_id,person,capability)
      SELECT $1,id,'JOURNAL',subject_id,natural_person_id,permission FROM finance_journal_candidate_authorities
      WHERE book_id=$2 AND state='ENABLED' AND revoked_at IS NULL AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())`,
      [c.id, b.book_id],
    );
    const permissions = [
      ...Object.values(FinancePermissions),
      ...Object.values(RegulatoryPermissions),
    ];
    await m.query(
      `WITH grants AS (
      SELECT ca.id grant_id,cu.id membership,cu.user_id,'DIRECT' kind,p.name permission FROM company_users cu
        JOIN company_user_permissions ca ON ca.company_user_id=cu.id JOIN permissions p ON p.id=ca.permission_id
        WHERE cu.company_id=$2 AND cu.status='active' AND p.name=ANY($4::text[])
      UNION ALL SELECT ca.id,cu.id,cu.user_id,'ROLE',role.name FROM company_users cu JOIN company_user_roles ca ON ca.company_user_id=cu.id
        JOIN roles role ON role.id=ca.role_id WHERE cu.company_id=$2 AND cu.status='active' AND EXISTS
        (SELECT 1 FROM permission_role x JOIN permissions p ON p.id=x.permissions_id WHERE x.roles_id=role.id AND p.name=ANY($4::text[])))
      INSERT INTO finance_access_review_items(case_id,authority_id,grant_kind,membership,subject_id,person,capability)
        SELECT $1,g.grant_id,g.kind,g.membership,g.user_id,coalesce(i.natural_person_id,g.user_id),g.permission FROM grants g
        LEFT JOIN LATERAL (SELECT natural_person_id FROM finance_foundation_identity_bindings WHERE book_id=$3 AND source_user_id=g.user_id
        AND revoked_at IS NULL ORDER BY valid_from DESC LIMIT 1) i ON true`,
      [c.id, b.company_id, b.book_id, permissions],
    );
  }
  await event(
    m,
    { book: b.book_id, source: c.id, action: kind },
    a,
    'CREATE',
    null,
    'OPEN',
    details,
    a.subjectId ? 'PREPARER' : 'SCHEDULED_MONITOR',
  );
  return c;
}
export async function reviewAccess(
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  caseId: string,
  input: any,
) {
  const [c] = await m.query(
    "SELECT * FROM finance_assurance_cases WHERE id=$1 AND book_id=$2 AND kind='ACCESS_REVIEW' AND state='OPEN' FOR UPDATE",
    [id(caseId), b.book_id],
  );
  if (!c) conflict('Select an open access review.');
  const [grant] = await m.query(
    'SELECT * FROM finance_access_review_items WHERE case_id=$1 AND authority_id=$2 FOR UPDATE',
    [c.id, id(input.authority)],
  );
  if (!grant) bad('Select a mandate in the review population.');
  if (grant.person === a.naturalPersonId)
    throw new ForbiddenException(
      'An independent reviewer must certify this mandate.',
    );
  const decision = options(input.decision, ['RETAIN', 'REVOKE']),
    why = label(input.reason, 'access decision reason', 1200);
  if (grant.decision) {
    if (grant.decision === decision && grant.reviewer === a.naturalPersonId)
      return grant;
    conflict('A decision has already been recorded.');
  }
  if (decision === 'REVOKE') {
    if (grant.grant_kind === 'BOOK')
      await m.query(
        'UPDATE finance_foundation_authorities SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND book_id=$2',
        [grant.authority_id, b.book_id],
      );
    else if (grant.grant_kind === 'JOURNAL')
      await m.query(
        "UPDATE finance_journal_candidate_authorities SET state='REVOKED',revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND book_id=$2",
        [grant.authority_id, b.book_id],
      );
    else if (grant.grant_kind === 'MANDATE')
      await m.query(
        "UPDATE finance_approval_mandates SET state='REVOKED',revoked_at=coalesce(revoked_at,now()) WHERE id=$1 AND book_id=$2",
        [grant.authority_id, b.book_id],
      );
    else {
      const assignment =
        grant.grant_kind === 'ROLE'
          ? 'company_user_roles'
          : 'company_user_permissions';
      await m.query(
        'DELETE FROM ' +
          assignment +
          ' a USING company_users cu WHERE a.id=$1 AND a.company_user_id=$2 AND cu.id=a.company_user_id AND cu.company_id=$3',
        [grant.authority_id, grant.membership, b.company_id],
      );
      await m.query(
        'UPDATE company_users SET authorization_version=authorization_version+1,updated_at=now() WHERE id=$1 AND company_id=$2',
        [grant.membership, b.company_id],
      );
    }
  }
  await m.query(
    'UPDATE finance_access_review_items SET decision=$3,reason=$4,reviewer=$5 WHERE case_id=$1 AND authority_id=$2',
    [c.id, grant.authority_id, decision, why, a.naturalPersonId],
  );
  await event(
    m,
    { book: b.book_id, source: c.id, action: c.kind },
    a,
    decision,
    'OPEN',
    'OPEN',
    why,
    'BOOK_REVIEWER',
    { authority: grant.authority_id },
  );
  return { decision };
}
export async function caseStep(
  m: EntityManager,
  b: ActivePostingBook,
  a: FoundationActor,
  caseId: string,
  input: any,
  verify: boolean,
) {
  const [c] = await m.query(
    'SELECT * FROM finance_assurance_cases WHERE book_id=$1 AND id=$2 FOR UPDATE',
    [b.book_id, id(caseId)],
  );
  if (!c) bad('Select a case in this book.');
  const reason = label(input?.reason, 'case decision or retest result', 1600),
    next = verify ? (input.reopen ? 'OPEN' : 'CLOSED') : 'IN_REVIEW';
  if (c.state === next && c.last_actor === a.naturalPersonId) return c;
  if (verify) {
    if (c.state !== 'IN_REVIEW')
      conflict('Obtain the owner resolution before retesting.');
    if (
      c.last_actor === a.naturalPersonId ||
      c.owner_id === a.sourceUserId ||
      c.maker === a.naturalPersonId
    )
      throw new ForbiddenException(
        'An independent reviewer must retest the case.',
      );
  } else {
    if (c.state !== 'OPEN') conflict('Select an open case.');
    if (c.owner_id !== a.sourceUserId)
      throw new ForbiddenException(
        'The assigned owner must provide the resolution.',
      );
  }
  if (next !== 'OPEN') {
    const [child] = await m.query(
      "SELECT 1 FROM finance_assurance_cases WHERE parent_id=$1 AND state<>'CLOSED' LIMIT 1",
      [c.id],
    );
    if (child)
      conflict('Close the linked findings and corrective actions first.');
    const [pending] = await m.query(
      'SELECT 1 FROM finance_access_review_items WHERE case_id=$1 AND decision IS NULL LIMIT 1',
      [c.id],
    );
    if (pending) conflict('Record a decision for every mandate.');
    await ownedEvidence(m, b, input.evidence);
  }
  const [saved] = await m.query(
    `WITH updated AS (UPDATE finance_assurance_cases SET state=$2,resolution=$3,evidence=$4,last_actor=$5 WHERE id=$1 RETURNING *) SELECT * FROM updated`,
    [c.id, next, reason, input.evidence ?? null, a.naturalPersonId],
  );
  await event(
    m,
    { book: b.book_id, source: c.id, action: c.kind },
    a,
    verify ? 'RETEST' : 'RESOLVE',
    c.state,
    next,
    reason,
    verify ? 'BOOK_REVIEWER' : 'CASE_OWNER',
    input.evidence,
  );
  return saved;
}
export async function monitor(
  m: EntityManager,
  b: ActivePostingBook,
  a: MonitorActor,
  through: string,
  owner = a.sourceUserId,
  from?: string,
) {
  const end = day(through),
    due = DateTime.fromISO(end).plus({ days: 7 }).toISODate();
  let start = from ? day(from) : null;
  if (!start) {
    const [policy] = await m.query(
      "SELECT s.last_run::text,d.body FROM finance_assurance_schedules s JOIN finance_plan_documents d ON d.id=s.document WHERE s.book_id=$1 AND s.purpose='ANOMALY'",
      [b.book_id],
    );
    start =
      policy?.last_run && policy.last_run <= end
        ? policy.last_run
        : DateTime.fromISO(end)
            .minus({ days: Number(policy?.body.interval ?? 30) })
            .toISODate()!;
  }
  if (!start || start > end)
    bad('Choose a monitoring start on or before the through date.');
  const hits = await m.query(
    `SELECT p.id::text source,p.reference title,'Repeated supplier invoice amount' reason
    FROM finance_ap_records p WHERE p.book_id=$1 AND p.kind='BILL' AND p.state='APPROVED' AND p.doc_date<=$2 AND (p.doc_date BETWEEN $5 AND $2 OR (p.reviewed_at AT TIME ZONE $6)::date BETWEEN $5 AND $2)
    AND EXISTS(SELECT 1 FROM finance_ap_records other WHERE other.book_id=p.book_id AND other.party=p.party AND other.amount=p.amount AND other.currency=p.currency
      AND other.kind='BILL' AND other.state='APPROVED' AND other.id<>p.id AND other.doc_date BETWEEN p.doc_date-7 AND p.doc_date)
    UNION ALL SELECT o.document::text,d.title,'Budget override consumed' FROM finance_budget_overrides o JOIN finance_plan_documents d ON d.id=o.document
      WHERE o.book_id=$1 AND o.used>0 AND coalesce((o.last_used_at AT TIME ZONE $6)::date,d.day) BETWEEN $5 AND $2
    UNION ALL SELECT id::text,metric_code,'Financial analytics anomaly' FROM analytics_anomaly_findings
      WHERE company_id=$3 AND $4='PRIMARY' AND status='OPEN' AND metric_date BETWEEN $5 AND $2`,
    [b.book_id, end, b.company_id, b.book_role, start, b.timezone],
  );
  let created = 0;
  for (const h of hits) {
    const ref = 'MON-' + h.source;
    const [exists] = await m.query(
      "SELECT id FROM finance_assurance_cases WHERE book_id=$1 AND kind='ANOMALY' AND reference=$2",
      [b.book_id, ref],
    );
    if (exists) continue;
    await openCase(m, b, a, {
      kind: 'ANOMALY',
      reference: ref,
      title: h.reason + ' / ' + h.title,
      source: h.source,
      details: h.reason,
      owner,
      due,
    });
    created++;
  }
  return { created, matched: hits.length, from: start, through: end };
}
