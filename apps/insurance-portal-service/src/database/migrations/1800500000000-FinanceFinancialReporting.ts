import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceFinancialReporting1800500000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE finance_fr_documents (
        id uuid PRIMARY KEY DEFAULT public.finance_uuid_v4(),
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        kind text NOT NULL CHECK (kind IN ('MAPPING','PACK','TEMPLATE','SHARE','GROUP')),
        name text NOT NULL, version integer NOT NULL CHECK(version>0),
        starts date, ends date, payload jsonb NOT NULL, subject_hash text NOT NULL,
        maker uuid NOT NULL, state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','APPROVED','REJECTED')),
        reviewer uuid, reason text, reviewed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
        CHECK ((state='PENDING' AND reviewer IS NULL AND reviewed_at IS NULL) OR
               (state<>'PENDING' AND reviewer IS NOT NULL AND reviewer<>maker AND reviewed_at IS NOT NULL AND length(trim(reason))>0)),
        UNIQUE(book_id,kind,name,version)
      );
      CREATE INDEX finance_fr_periods ON finance_fr_documents(book_id,kind,starts,ends,version DESC);
      CREATE INDEX finance_fr_shares ON finance_fr_documents((payload->>'targetBook')) WHERE kind='SHARE' AND state='APPROVED';
      CREATE FUNCTION finance_fr_seal() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='UPDATE' AND OLD.state='PENDING' AND NEW.state IN ('APPROVED','REJECTED')
           AND (to_jsonb(NEW)-ARRAY['state','reviewer','reviewed_at','reason'])=(to_jsonb(OLD)-ARRAY['state','reviewer','reviewed_at','reason']) THEN RETURN NEW; END IF;
        RAISE EXCEPTION 'A reporting version is immutable. Prepare a new version.';
      END $$;
      CREATE TRIGGER finance_fr_seal BEFORE UPDATE OR DELETE ON finance_fr_documents FOR EACH ROW EXECUTE FUNCTION finance_fr_seal();
      CREATE TABLE finance_fr_schedules (
        id uuid PRIMARY KEY DEFAULT public.finance_uuid_v4(), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        company_id uuid NOT NULL REFERENCES companies(id), section text NOT NULL, format text NOT NULL CHECK(format IN ('CSV','XLSX','PDF')),
        frequency text NOT NULL CHECK(frequency IN ('MONTHLY','QUARTERLY','ANNUAL')), period_start date NOT NULL,
        maker_user uuid NOT NULL REFERENCES users(id),auto_prepare boolean NOT NULL DEFAULT false,prepared_period date,preparation_error text,preparation_retry_at timestamptz NOT NULL DEFAULT now(),
        source_kind text NOT NULL CHECK(source_kind IN ('PACK','GROUP')), group_name text, currency text NOT NULL, creation_hash text NOT NULL,
        CHECK((source_kind='PACK' AND group_name IS NULL) OR (source_kind='GROUP' AND length(trim(group_name))>0)),
        template_id uuid REFERENCES finance_fr_documents(id), recipients uuid[] NOT NULL CHECK(cardinality(recipients)>0),
        timezone text NOT NULL, active boolean NOT NULL DEFAULT true, maker uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX finance_fr_active_schedule ON finance_fr_schedules(book_id,creation_hash) WHERE active;
      CREATE TABLE finance_fr_deliveries (
        id uuid PRIMARY KEY DEFAULT public.finance_uuid_v4(), schedule_id uuid NOT NULL REFERENCES finance_fr_schedules(id),
        report_id uuid NOT NULL REFERENCES finance_fr_documents(id), recipient uuid NOT NULL, period_start date NOT NULL,
        status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','RETRY','SENDING','DELIVERED','UNCERTAIN','SKIPPED')), resolution text, resolved_by uuid, resolved_at timestamptz, attempts integer NOT NULL DEFAULT 0, retry_at timestamptz NOT NULL DEFAULT now(),
        delivered_at timestamptz, last_error text, UNIQUE(schedule_id,period_start,recipient)
      );
      CREATE INDEX finance_fr_due ON finance_fr_deliveries(retry_at) WHERE status IN ('PENDING','RETRY');
    `);
  }
  async down(q: QueryRunner) {
    await q.query(
      "DO $rollback$ BEGIN IF EXISTS(SELECT 1 FROM finance_fr_documents) OR EXISTS(SELECT 1 FROM finance_fr_schedules) THEN RAISE EXCEPTION 'Archive reporting history before removing the reporting schema.'; END IF; END $rollback$",
    );
    await q.query(
      'DROP TABLE finance_fr_deliveries, finance_fr_schedules, finance_fr_documents; DROP FUNCTION finance_fr_seal()',
    );
  }
}
