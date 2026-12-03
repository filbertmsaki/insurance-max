import type { MigrationInterface, QueryRunner } from 'typeorm';

const appointment = (book: string, subject: string, person: string) =>
  `finance_book_allows_self_review(${book},${subject},${person})`;

function exactSelfReview(book: string, record: string, actor: string) {
  return `(${record}.maker_subject_id=${actor}.actor_subject_id AND ${record}.maker_natural_person_id=${actor}.actor_natural_person_id AND ${appointment(book, `${actor}.actor_subject_id`, `${actor}.actor_natural_person_id`)})`;
}

export class SingleUserFinanceBookReview1801500000000 implements MigrationInterface {
  name = 'SingleUserFinanceBookReview1801500000000';

  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE finance_book_self_review_appointments (
        book_id uuid PRIMARY KEY REFERENCES finance_accounting_books(id),
        binding_id uuid NOT NULL UNIQUE REFERENCES finance_foundation_identity_bindings(id) ON DELETE CASCADE,
        appointed_at timestamptz NOT NULL DEFAULT statement_timestamp()
      );
      CREATE FUNCTION finance_book_allows_self_review(book uuid, subject uuid, person uuid)
      RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT EXISTS (
          SELECT 1 FROM finance_book_self_review_appointments s
          JOIN finance_foundation_identity_bindings i ON i.id=s.binding_id AND i.book_id=s.book_id
          JOIN users u ON u.id::text=i.source_user_id::text
          JOIN company_users cu ON cu.user_id::text=i.source_user_id::text AND cu.company_id=i.source_company_id
          WHERE s.book_id=book AND i.subject_id=subject AND i.natural_person_id=person
            AND u.status='active' AND u.deleted_at IS NULL AND cu.status='active'
            AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp() AND i.valid_to>statement_timestamp()
            AND EXISTS (
              SELECT 1 FROM finance_foundation_authorities a
              WHERE a.tenant_id=i.tenant_id AND a.legal_entity_id=i.legal_entity_id AND a.book_id=i.book_id
                AND a.subject_id=i.subject_id AND a.natural_person_id=i.natural_person_id
                AND a.company_role='COMPANY_ADMIN' AND a.capability='RELEASE' AND a.revoked_at IS NULL
                AND a.valid_from<=statement_timestamp() AND a.valid_to>statement_timestamp()
            )
        )
      $$;
    `);

    for (const [functionName, record, comparison] of [
      [
        'finance_setup_event_guard',
        'v',
        '(v.maker_subject_id=NEW.actor_subject_id OR v.maker_natural_person_id=NEW.actor_natural_person_id)',
      ],
      [
        'finance_policy_check_event',
        'p',
        '(p.maker_subject_id=NEW.actor_subject_id OR p.maker_natural_person_id=NEW.actor_natural_person_id)',
      ],
      [
        'fn_fin_config_event_guard',
        'subject',
        'NEW.actor_subject_id = subject.maker_subject_id OR NEW.actor_natural_person_id = subject.maker_natural_person_id',
      ],
      [
        'finance_foundation_review_guard',
        'd',
        'NEW.actor_subject_id=d.maker_subject_id OR NEW.actor_natural_person_id=d.maker_natural_person_id',
      ],
      [
        'finance_foundation_deployment_guard',
        'r',
        'r.maker_natural_person_id=NEW.actor_natural_person_id',
      ],
    ]) {
      await this.replace(
        q,
        functionName,
        comparison,
        `((${comparison}) AND NOT ${exactSelfReview('NEW.book_id', record, 'NEW')})`,
      );
    }
    await this.replace(
      q,
      'finance_foundation_journal_commit',
      'c.maker_natural_person_id<>e.actor_natural_person_id',
      `(c.maker_natural_person_id<>e.actor_natural_person_id OR ${exactSelfReview('c.book_id', 'c', 'e')})`,
    );
    await this.replace(
      q,
      'finance_fin01_activation_guard',
      'v.maker_subject_id<>NEW.actor_id',
      `(v.maker_subject_id<>NEW.actor_id OR ${appointment('NEW.book_id', 'v.maker_subject_id', 'v.maker_natural_person_id')})`,
    );
    await this.replace(
      q,
      'finance_fin01_activation_guard',
      'a.natural_person_id<>d.maker_natural_person_id',
      `(a.natural_person_id<>d.maker_natural_person_id OR (a.subject_id=d.maker_subject_id AND a.natural_person_id=d.maker_natural_person_id AND ${appointment('NEW.book_id', 'a.subject_id', 'a.natural_person_id')}))`,
    );

    const approvalConflict =
      'd.actor_natural_person_id=NEW.maker_natural_person_id OR d.represented_natural_person_id=NEW.maker_natural_person_id OR d.actor_subject_id=NEW.maker_subject_id';
    await this.replace(
      q,
      'fn_fin_approval_commit',
      approvalConflict,
      `((${approvalConflict}) AND NOT (${exactSelfReview('NEW.book_id', 'NEW', 'd')} AND d.represented_natural_person_id=d.actor_natural_person_id))`,
    );

    // Keep the candidate's identity and state requirements. The deferred guard
    // checks the live appointment at validation, without rechecking historical
    // rows when an appointment expires or a database backup is restored.
    const [constraint] = await q.query(`
      SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint
      WHERE conrelid='finance_journal_candidates'::regclass AND contype='c'
        AND pg_get_constraintdef(oid) LIKE '%checker_subject_id <> maker_subject_id%'
    `);
    const separation =
      ' AND (checker_subject_id <> maker_subject_id) AND (checker_natural_person_id <> maker_natural_person_id)';
    if (!constraint?.definition.includes(separation))
      throw new Error('The journal candidate review constraint has changed.');
    await q.query(`
      ALTER TABLE finance_journal_candidates
        DROP CONSTRAINT "${constraint.conname}",
        ADD CONSTRAINT "${constraint.conname}" ${constraint.definition.replace(separation, '')}
    `);
    await this.replace(
      q,
      'fn_fin_candidate_commit',
      'IF NOT EXISTS (SELECT 1 FROM finance_journal_candidate_events e WHERE e.candidate_id = NEW.id',
      `IF NEW.state='VALIDATED_INACTIVE'
        AND (NEW.checker_subject_id=NEW.maker_subject_id OR NEW.checker_natural_person_id=NEW.maker_natural_person_id)
        AND NOT (NEW.checker_subject_id=NEW.maker_subject_id AND NEW.checker_natural_person_id=NEW.maker_natural_person_id
          AND ${appointment('NEW.book_id', 'NEW.checker_subject_id', 'NEW.checker_natural_person_id')})
        THEN RAISE EXCEPTION 'Journal validation requires an eligible reviewer'; END IF;
      IF NOT EXISTS (SELECT 1 FROM finance_journal_candidate_events e WHERE e.candidate_id = NEW.id`,
    );
  }

  async down(): Promise<void> {
    throw new Error(
      'Keep finance book review appointments and their audit history.',
    );
  }

  private async replace(
    q: QueryRunner,
    name: string,
    before: string,
    after: string,
  ) {
    const [{ definition }] = await q.query(
      'SELECT pg_get_functiondef($1::regprocedure) AS definition',
      [name + '()'],
    );
    if (definition.split(before).length !== 2)
      throw new Error(`The finance review guard ${name} has changed.`);
    await q.query(definition.replace(before, after));
  }
}
