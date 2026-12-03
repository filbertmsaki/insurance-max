import type { EntityManager } from 'typeorm';

type ReviewIdentity = { subjectId: string; naturalPersonId: string };
type PreparedRecord = {
  maker_subject_id: string;
  maker_natural_person_id: string;
};

export async function canSelfReviewBook(
  manager: EntityManager,
  bookId: string,
  actor: ReviewIdentity,
): Promise<boolean> {
  const [schema] = await manager.query(
    "SELECT to_regprocedure('finance_book_allows_self_review(uuid,uuid,uuid)') IS NOT NULL AS installed",
  );
  if (!schema?.installed) return false;
  const [decision] = await manager.query(
    'SELECT finance_book_allows_self_review($1,$2,$3) AS allowed',
    [bookId, actor.subjectId, actor.naturalPersonId],
  );
  return decision?.allowed === true;
}

export async function hasBookReviewConflict(
  manager: EntityManager,
  bookId: string,
  actor: ReviewIdentity,
  record: PreparedRecord,
): Promise<boolean> {
  const sameSubject = actor.subjectId.toLowerCase() === record.maker_subject_id;
  const samePerson =
    actor.naturalPersonId.toLowerCase() === record.maker_natural_person_id;
  if (!sameSubject && !samePerson) return false;
  return !(
    sameSubject &&
    samePerson &&
    (await canSelfReviewBook(manager, bookId, actor))
  );
}
