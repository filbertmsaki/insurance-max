import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceDashboardIntegrations1801200000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE finance_exchange_sources (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        code text NOT NULL, name text NOT NULL, channel text NOT NULL CHECK(channel IN ('IMPORT','SIGNED')),
        public_key text, state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','ACTIVE','SUSPENDED','REJECTED')),
        maker uuid NOT NULL, reviewer uuid, created_at timestamptz DEFAULT now() NOT NULL,
        UNIQUE(book_id,id), CHECK(maker IS DISTINCT FROM reviewer),
        CHECK((channel='SIGNED')=(public_key IS NOT NULL))
      );
      CREATE UNIQUE INDEX finance_exchange_source_code ON finance_exchange_sources(book_id,code) WHERE state<>'REJECTED';
      CREATE TABLE finance_exchange_rules (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), source_id uuid NOT NULL REFERENCES finance_exchange_sources(id),
        code text NOT NULL, revision integer NOT NULL, starts date NOT NULL, effect text NOT NULL CHECK(effect IN ('JOURNAL','ARCHIVE')),
        mapping jsonb NOT NULL, maker uuid NOT NULL, reviewer uuid,
        state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','ACTIVE','REJECTED')),
        UNIQUE(source_id,code,revision), UNIQUE(source_id,id), CHECK(maker IS DISTINCT FROM reviewer)
      );
      CREATE UNIQUE INDEX finance_exchange_rule_date ON finance_exchange_rules(source_id,code,starts) WHERE state<>'REJECTED';
      CREATE TABLE finance_exchange_events (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), source_id uuid NOT NULL REFERENCES finance_exchange_sources(id),
        external_key text NOT NULL, rule_id uuid NOT NULL, day date NOT NULL, currency text NOT NULL,
        total numeric(38,12) NOT NULL CHECK(total>0), digest text NOT NULL, payload jsonb NOT NULL,
        parent_id uuid REFERENCES finance_exchange_events(id), candidate_id uuid UNIQUE REFERENCES finance_journal_candidates(id),
        imported_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source_id,external_key),
        FOREIGN KEY(source_id,rule_id) REFERENCES finance_exchange_rules(source_id,id)
      );
      CREATE INDEX finance_exchange_event_period ON finance_exchange_events(source_id,day,currency);
      CREATE TABLE finance_exchange_channels (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), book_id uuid NOT NULL REFERENCES finance_accounting_books(id), company_id uuid NOT NULL REFERENCES companies(id),
        alias text NOT NULL, purpose text NOT NULL CHECK(purpose IN ('PAYMENT','CRN','FISCAL')), maker uuid NOT NULL,reviewer uuid,
        state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','ACTIVE','SUSPENDED','REJECTED')),CHECK(maker IS DISTINCT FROM reviewer)
      );
      CREATE UNIQUE INDEX finance_exchange_channel_active ON finance_exchange_channels(company_id,purpose) WHERE state='ACTIVE';
      CREATE UNIQUE INDEX finance_exchange_channel_registration ON finance_exchange_channels(book_id,alias,purpose) WHERE state<>'REJECTED';
      CREATE TABLE finance_exchange_collection_facts (
        event_id uuid PRIMARY KEY REFERENCES finance_provider_events(id), company_id uuid NOT NULL REFERENCES companies(id), facts jsonb NOT NULL);
      CREATE TRIGGER finance_exchange_collection_facts_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_exchange_collection_facts FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE TABLE finance_exchange_reference_channels (reference_id uuid PRIMARY KEY REFERENCES payment_references(id), channel_id uuid NOT NULL REFERENCES finance_exchange_channels(id));
      CREATE TABLE finance_exchange_crns(
        reference_id uuid PRIMARY KEY REFERENCES payment_references(id),channel_id uuid NOT NULL REFERENCES finance_exchange_channels(id),
        digest text,acknowledgement jsonb,attempts integer NOT NULL DEFAULT 0,error text);
      CREATE TABLE finance_exchange_batches (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        digest text NOT NULL, input jsonb NOT NULL, maker uuid NOT NULL, state text NOT NULL CHECK(state IN ('FAILED','COMPLETED')),
        error text, attempts integer NOT NULL DEFAULT 1, results jsonb NOT NULL DEFAULT '[]', updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(book_id,digest)
      );
      CREATE TABLE finance_exchange_expected (
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id), system text NOT NULL, external_key text NOT NULL,
        code text NOT NULL, day date NOT NULL, currency text NOT NULL, amount numeric(38,12) NOT NULL CHECK(amount>=0),
        evidence jsonb NOT NULL, imported_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(book_id,system,external_key)
      );
      CREATE TABLE finance_exchange_audit (
        seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        record_id uuid NOT NULL, action text NOT NULL, actor uuid NOT NULL, reason text NOT NULL, at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TRIGGER finance_exchange_audit_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_exchange_audit FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE TRIGGER finance_exchange_expected_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_exchange_expected FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE TRIGGER finance_exchange_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_exchange_events FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE VIEW finance_claim_recognition_intake AS
        SELECT d.id decision_id,c.company_id,c.id claim_id,c.claim_no,c.branch_id,c.currency_code currency,
          d.amount_admitted amount,d.approved_at,d.decision_type FROM claim_decisions d JOIN claims c ON c.id=d.claim_id AND c.company_id=d.company_id
          WHERE d.status='APPROVED' AND d.amount_admitted>0;
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`
      DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_exchange_channels) OR EXISTS(SELECT 1 FROM finance_exchange_batches) OR EXISTS(SELECT 1 FROM finance_exchange_sources) OR EXISTS(SELECT 1 FROM finance_exchange_expected)
        THEN RAISE EXCEPTION 'Preserve registered sources and control totals before rollback'; END IF; END $$;
      DROP VIEW finance_claim_recognition_intake;
      DROP TABLE finance_exchange_collection_facts,finance_exchange_reference_channels,finance_exchange_crns,finance_exchange_channels,finance_exchange_batches,finance_exchange_audit,finance_exchange_expected,finance_exchange_events,finance_exchange_rules,finance_exchange_sources;
    `);
  }
}
