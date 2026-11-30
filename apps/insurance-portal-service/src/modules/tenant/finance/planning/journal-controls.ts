import { ForbiddenException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import type { JournalCandidateLine } from '../accounting/journal-entries/finance-journal-candidate.types';
import {
  approvalRoles,
  assertCurrentVotes,
  conflict,
  decide,
  installed,
  matrix,
  Money,
  sum,
  type DecisionSubject,
} from './planning-controls';

export async function journalControls(
  m: EntityManager,
  book: string,
  candidate: string,
  a: FoundationActor,
  mode: 'REVIEW' | 'POST',
  reason: string,
) {
  if (!(await installed(m))) return { configured: false, remaining: 0 };
  const [enabled] = await m.query(
    "SELECT 1 FROM finance_plan_documents WHERE book_id=$1 AND kind='MATRIX' AND state='APPROVED' AND body->>'action'='GL_JOURNAL' LIMIT 1",
    [book],
  );
  if (!enabled) return { configured: false, remaining: 0 };
  const [c] = await m.query(
    'SELECT payload,maker_natural_person_id maker FROM finance_journal_candidates WHERE book_id=$1 AND id=$2',
    [book, candidate],
  );
  if (!c) conflict('Select an accounting candidate from this book.');
  const lines: JournalCandidateLine[] = c.payload.lines;
  const branches = [
    ...new Set(lines.map((l) => l.dimensions.BRANCH).filter(Boolean)),
  ];
  const targets =
    branches.length <= 1 ? [branches[0] ?? null] : [null, ...branches];
  let configured = false,
    remaining = 0;
  for (const branch of targets) {
    const rows =
      branch && branches.length > 1
        ? lines.filter((l) => l.dimensions.BRANCH === branch)
        : lines;
    const s: DecisionSubject = {
      book,
      source: candidate,
      maker: c.maker,
      action: 'GL_JOURNAL' + (targets.length > 1 && branch ? '_' + branch : ''),
      route: 'GL_JOURNAL',
      day: c.payload.accountingDate,
      currency: c.payload.currency,
      branch,
      amount: Money.max(
        sum(rows.map((l) => l.debit)),
        sum(rows.map((l) => l.credit)),
      ).toFixed(),
    };
    const rule = await matrix(m, s);
    if (
      !rule ||
      (targets.length > 1 &&
        branch &&
        !(
          await m.query(
            'SELECT branch FROM finance_plan_documents WHERE id=$1',
            [rule.id],
          )
        )[0].branch)
    )
      continue;
    configured = true;
    const required = approvalRoles(rule.body.bands, s.amount).length;
    const votes = await m.query(
      "SELECT person FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND action=$3 AND decision='APPROVED'",
      [book, candidate, s.action],
    );
    if (mode === 'POST') {
      await assertCurrentVotes(m, s);
      if (votes.length !== required)
        conflict('Complete the journal approval matrix before posting.');
      const [previous] = await m.query(
        `SELECT 1 FROM finance_approval_requests r JOIN finance_approval_decisions d ON d.request_id=r.id WHERE r.book_id=$1 AND r.candidate_id=$2 AND d.action='APPROVED_INACTIVE' AND $3 IN(d.actor_natural_person_id,d.represented_natural_person_id)
          UNION ALL SELECT 1 FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND decision='APPROVED' AND $3 IN(person,represented_person) LIMIT 1`,
        [book, candidate, a.naturalPersonId],
      );
      if (c.maker === a.naturalPersonId || previous)
        throw new ForbiddenException(
          'A separate authorized poster must post this journal.',
        );
    } else if (votes.length < required) {
      const res = await decide(m, s, a, true, reason);
      remaining += res.remaining;
    }
  }
  return { configured, remaining };
}
