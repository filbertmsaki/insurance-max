import type { MigrationInterface, QueryRunner } from 'typeorm';

export class SubmitAccountingBookSetupPackages1801900000000 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE finance_book_setup_packages (
        id uuid PRIMARY KEY DEFAULT public.finance_uuid_v4(),
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        company_id uuid NOT NULL REFERENCES companies(id),
        preparer_binding_id uuid NOT NULL REFERENCES finance_foundation_identity_bindings(id),
        reviewer_binding_id uuid NOT NULL REFERENCES finance_foundation_identity_bindings(id),
        input jsonb NOT NULL CHECK (jsonb_typeof(input)='object'),
        confirm_hash text NOT NULL CHECK (confirm_hash ~ '^[a-f0-9]{64}$'),
        submitted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        activation_id uuid UNIQUE REFERENCES finance_operating_setups(id),
        replaced_at timestamptz,
        CHECK (activation_id IS NULL OR replaced_at IS NULL),
        CHECK (preparer_binding_id<>reviewer_binding_id)
      );
      CREATE INDEX finance_book_setup_packages_latest
        ON finance_book_setup_packages(book_id,company_id,submitted_at DESC,id DESC);
      CREATE UNIQUE INDEX finance_book_setup_packages_pending
        ON finance_book_setup_packages(book_id) WHERE activation_id IS NULL AND replaced_at IS NULL;
      CREATE FUNCTION finance_guard_book_setup_package() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='UPDATE' AND OLD.activation_id IS NULL AND OLD.replaced_at IS NULL AND NEW.activation_id IS NOT NULL
          AND to_jsonb(OLD)-'activation_id'=to_jsonb(NEW)-'activation_id'
          AND EXISTS(SELECT 1 FROM finance_operating_setups a
            WHERE a.id=NEW.activation_id AND a.book_id=NEW.book_id AND a.company_id=NEW.company_id)
        THEN RETURN NEW; END IF;
        IF TG_OP='UPDATE' AND OLD.activation_id IS NULL AND OLD.replaced_at IS NULL AND NEW.replaced_at IS NOT NULL
          AND to_jsonb(OLD)-'replaced_at'=to_jsonb(NEW)-'replaced_at'
        THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'Retain the submitted accounting book package and its approval.';
      END $$;
      CREATE TRIGGER finance_book_setup_packages_preserve BEFORE UPDATE OR DELETE
        ON finance_book_setup_packages FOR EACH ROW EXECUTE FUNCTION finance_guard_book_setup_package();
      CREATE TRIGGER finance_book_setup_packages_preserve_all BEFORE TRUNCATE
        ON finance_book_setup_packages FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
    `);
  }

  async down(q: QueryRunner): Promise<void> {
    const [history] = await q.query(
      'SELECT EXISTS(SELECT 1 FROM finance_book_setup_packages) AS retained',
    );
    if (history.retained)
      throw new Error(
        'Preserve the submitted accounting book packages before reverting this migration.',
      );
    await q.query(`
      DROP TABLE finance_book_setup_packages;
      DROP FUNCTION finance_guard_book_setup_package();
    `);
  }
}
