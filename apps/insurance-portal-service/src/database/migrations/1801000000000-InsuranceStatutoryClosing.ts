import type { MigrationInterface, QueryRunner } from 'typeorm';

export class InsuranceStatutoryClosing1801000000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE finance_cycle_documents (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        company_id uuid NOT NULL REFERENCES companies(id), kind text NOT NULL, reference text NOT NULL,
        day date NOT NULL, currency text NOT NULL, amount numeric(38,12) NOT NULL DEFAULT 0 CHECK(amount>=0),
        financial boolean NOT NULL, input jsonb NOT NULL, data jsonb NOT NULL, digest text NOT NULL, maker uuid NOT NULL, maker_user uuid NOT NULL,
        checker uuid, state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','APPROVED','AWAITING_GL','POSTED','REJECTED','WITHDRAWN')),
        candidate_id uuid UNIQUE REFERENCES finance_journal_candidates(id), journal_id uuid UNIQUE REFERENCES finance_foundation_journals(id),
        created_at timestamptz NOT NULL DEFAULT statement_timestamp(), decided_at timestamptz,
        UNIQUE(book_id,kind,reference), UNIQUE(book_id,id), CHECK(checker IS NULL OR checker<>maker)
      );
      CREATE INDEX finance_cycle_period ON finance_cycle_documents(book_id,kind,day,state);
      CREATE UNIQUE INDEX finance_cycle_source_once ON finance_cycle_documents(book_id,kind,(data->>'sourceKey'))
        WHERE data ? 'sourceKey' AND state NOT IN ('WITHDRAWN','REJECTED');
      CREATE TABLE finance_cycle_events (
        sequence bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        document_id uuid NOT NULL REFERENCES finance_cycle_documents(id), action text NOT NULL, actor uuid NOT NULL,
        details jsonb NOT NULL, recorded_at timestamptz NOT NULL DEFAULT statement_timestamp()
      );
      CREATE INDEX finance_cycle_event_document ON finance_cycle_events(document_id,sequence);
      CREATE TRIGGER finance_cycle_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_cycle_events
        FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE TABLE finance_statutory_rules (
        id uuid PRIMARY KEY REFERENCES finance_cycle_documents(id), company_id uuid NOT NULL REFERENCES companies(id),
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id), code text NOT NULL, kind text NOT NULL, starts date NOT NULL,
        ends date NOT NULL CHECK(ends>=starts), currency text NOT NULL, version integer NOT NULL, definition jsonb NOT NULL,
        UNIQUE(company_id,code,version)
      );
      CREATE INDEX finance_statutory_lookup ON finance_statutory_rules(company_id,kind,starts,ends);
      CREATE TRIGGER finance_statutory_versions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_statutory_rules
        FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      ALTER TABLE regulatory_levy_rules ADD COLUMN statutory_rule_id uuid UNIQUE REFERENCES finance_statutory_rules(id);
      CREATE FUNCTION finance_cycle_tax_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_TABLE_NAME='regulatory_levy_rules' THEN
          IF OLD.statutory_rule_id IS NOT NULL THEN RAISE EXCEPTION USING ERRCODE='P1101',MESSAGE='Retain the approved levy version and create a new effective rule.'; END IF;
        ELSIF EXISTS(SELECT 1 FROM finance_statutory_rules r WHERE r.company_id=OLD.company_id AND r.code=OLD.tax_code) THEN
          IF TG_OP='DELETE' OR (to_jsonb(NEW)-ARRAY['tax_name','is_default','updated_at']) IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['tax_name','is_default','updated_at']) THEN
            RAISE EXCEPTION USING ERRCODE='P1101',MESSAGE='Maintain the effective tax configuration in Tax and statutory management.';
          END IF;
        END IF;
        IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
      END $$;
      CREATE TRIGGER finance_cycle_preserve_levy BEFORE UPDATE OR DELETE ON regulatory_levy_rules FOR EACH ROW EXECUTE FUNCTION finance_cycle_tax_version_guard();
      CREATE TRIGGER finance_cycle_preserve_tax BEFORE UPDATE OR DELETE ON taxes FOR EACH ROW EXECUTE FUNCTION finance_cycle_tax_version_guard();
      ALTER TABLE receipts ALTER COLUMN payment_reference TYPE varchar(180);
      ALTER TABLE reinsurance_settlements ADD COLUMN finance_dimensions jsonb NOT NULL DEFAULT '{}'::jsonb, ADD COLUMN request_key uuid, ADD COLUMN request_hash text,
        ADD CONSTRAINT reinsurance_settlement_request_hash CHECK((request_key IS NULL AND request_hash IS NULL) OR (request_key IS NOT NULL AND request_hash IS NOT NULL AND request_hash ~ '^[0-9a-f]{64}$'));
      CREATE UNIQUE INDEX reinsurance_settlement_request ON reinsurance_settlements(company_id,request_key) WHERE request_key IS NOT NULL;
      ALTER TABLE reinsurance_settlements ADD COLUMN cash_direction text CHECK(cash_direction IN ('IN','OUT'));
      ALTER TABLE company_regulatory_profiles ALTER COLUMN levy_rate DROP NOT NULL, ALTER COLUMN levy_rate DROP DEFAULT;
      CREATE TABLE finance_close_decisions (
        id uuid PRIMARY KEY REFERENCES finance_cycle_documents(id), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        period_id uuid NOT NULL REFERENCES finance_foundation_periods(id), revision integer NOT NULL, target text NOT NULL CHECK(target IN ('OPEN','CLOSED')),
        evidence jsonb NOT NULL, evidence_hash text NOT NULL, UNIQUE(period_id,revision,target)
      );
      CREATE TRIGGER finance_close_decisions_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_close_decisions
        FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
      CREATE FUNCTION finance_cycle_manages_periods(target_book uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT EXISTS(SELECT 1 FROM finance_cycle_documents WHERE book_id=target_book AND kind='CALENDAR' AND state='APPROVED')
            OR EXISTS(SELECT 1 FROM finance_close_decisions WHERE book_id=target_book)
      $$;
      CREATE FUNCTION finance_close_decision_required() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.state<>OLD.state AND NEW.mode='LIVE' AND NEW.period_kind='REGULAR' AND finance_cycle_manages_periods(NEW.book_id) AND NOT EXISTS
          (SELECT 1 FROM finance_close_decisions d JOIN finance_cycle_documents approval ON approval.id=d.id AND approval.state='APPROVED' AND approval.checker<>approval.maker AND approval.book_id=d.book_id AND approval.kind=CASE d.target WHEN 'OPEN' THEN 'REOPEN' ELSE 'CLOSE' END WHERE d.period_id=OLD.id AND d.revision=OLD.revision AND d.target=NEW.state
            AND d.book_id=OLD.book_id AND d.id::text=current_setting('insurance_max.close_decision',true)) THEN
          RAISE EXCEPTION USING ERRCODE='P1201', MESSAGE='Use Financial Period Closing to approve the current reconciliation evidence or reopening request.';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_close_decision_guard BEFORE UPDATE OF state ON finance_foundation_periods FOR EACH ROW EXECUTE FUNCTION finance_close_decision_required();
      CREATE TABLE finance_fiscal_deliveries (
        id uuid PRIMARY KEY REFERENCES finance_cycle_documents(id), company_id uuid NOT NULL REFERENCES companies(id),
        mode text NOT NULL CHECK(mode IN ('SANDBOX','PROVIDER')), payload jsonb NOT NULL, digest text NOT NULL,
        state text NOT NULL CHECK(state IN ('QUEUED','ACCEPTED','FAILED')), attempts integer NOT NULL DEFAULT 0,
        verification_code text, acknowledgement jsonb, last_error text, last_attempt timestamptz, UNIQUE(company_id,mode,verification_code)
      );
      CREATE TABLE finance_cycle_suspense_applications (
        id uuid PRIMARY KEY REFERENCES finance_cycle_documents(id), receipt_id uuid UNIQUE NOT NULL REFERENCES receipts(id),
        invoice_id uuid NOT NULL REFERENCES invoices(id), origin_id uuid NOT NULL REFERENCES finance_cycle_documents(id)
      );
      CREATE FUNCTION finance_cycle_receipt_correction() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE receipt uuid;
      BEGIN
        IF TG_TABLE_NAME='receipts' THEN receipt:=OLD.id; ELSE receipt:=OLD.receipt_id; END IF;
        IF NEW.status='REVERSED' AND NEW.status<>OLD.status AND EXISTS(SELECT 1 FROM finance_cycle_suspense_applications x WHERE x.receipt_id=receipt)
          AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents d WHERE d.id::text=current_setting('finance.suspense_reversal',true)
            AND d.kind='SUSPENSE_UNAPPLY' AND d.state='AWAITING_GL' AND d.data->>'receipt'=receipt::text) THEN
          RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Reverse the identified deposit through Insurance Accounting.';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_cycle_receipt_reversal BEFORE UPDATE OF status ON receipts FOR EACH ROW EXECUTE FUNCTION finance_cycle_receipt_correction();
      CREATE TRIGGER finance_cycle_allocation_reversal BEFORE UPDATE OF status ON receipt_allocations FOR EACH ROW EXECUTE FUNCTION finance_cycle_receipt_correction();
      CREATE FUNCTION finance_cycle_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF TG_OP='DELETE' THEN RAISE EXCEPTION 'Finance documents retain their decision history'; END IF;
        IF TG_OP='INSERT' THEN
          IF NEW.state<>'PENDING' OR NEW.checker IS NOT NULL OR NOT EXISTS(SELECT 1 FROM finance_operating_setups s WHERE s.book_id=NEW.book_id AND s.company_id=NEW.company_id AND s.withdrawn_at IS NULL)
            THEN RAISE EXCEPTION 'Select an active book belonging to the company'; END IF;
          RETURN NEW;
        END IF;
        IF (to_jsonb(OLD)-ARRAY['state','checker','decided_at','candidate_id','journal_id','data']) IS DISTINCT FROM
           (to_jsonb(NEW)-ARRAY['state','checker','decided_at','candidate_id','journal_id','data'])
           OR (OLD.data-'filing') IS DISTINCT FROM (NEW.data-'filing')
           OR OLD.data ? 'filing' AND OLD.data IS DISTINCT FROM NEW.data
           OR OLD.data IS DISTINCT FROM NEW.data AND (OLD.kind<>'TAX_RETURN' OR OLD.state NOT IN ('APPROVED','POSTED')) THEN
          RAISE EXCEPTION 'Approved economic details are immutable';
        END IF;
        IF NEW.state<>OLD.state AND NOT (
          OLD.state='PENDING' AND NEW.state IN ('APPROVED','WITHDRAWN','REJECTED') OR
          OLD.state='APPROVED' AND NEW.state IN ('AWAITING_GL','WITHDRAWN') OR
          OLD.state='AWAITING_GL' AND NEW.state IN ('POSTED','WITHDRAWN')) THEN RAISE EXCEPTION 'Invalid finance document transition'; END IF;
        IF NEW.state IN ('APPROVED','AWAITING_GL','POSTED','REJECTED') AND NEW.checker IS NULL OR NEW.state='POSTED' AND NEW.journal_id IS NULL
          OR NEW.state='AWAITING_GL' AND NEW.candidate_id IS NULL THEN RAISE EXCEPTION 'Decision or journal evidence is missing'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_cycle_document_state BEFORE INSERT OR UPDATE OR DELETE ON finance_cycle_documents FOR EACH ROW EXECUTE FUNCTION finance_cycle_document_guard();

      CREATE FUNCTION finance_cycle_assert_open(target_book uuid, target_day date, source text, snap jsonb) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE areas text[]:=ARRAY['GL']; op text:=coalesce(snap->>'financeCycleKind','');
      BEGIN
        IF EXISTS(SELECT 1 FROM finance_foundation_periods p JOIN finance_close_decisions d ON d.period_id=p.id AND d.revision=p.revision-1 AND d.target='CLOSED'
          WHERE p.book_id=target_book AND p.state='CLOSED' AND p.mode='LIVE' AND p.period_kind='REGULAR' AND target_day>=p.starts_on AND target_day<p.ends_before)
          THEN RAISE EXCEPTION USING ERRCODE='P1201',MESSAGE='Reopen the certified financial period before changing its accounts.'; END IF;
        IF NOT EXISTS(SELECT 1 FROM finance_cycle_documents WHERE book_id=target_book AND kind='SUBLEDGER' AND state='APPROVED') THEN RETURN; END IF;
        IF snap ? 'cashDocumentId' OR source ~ 'RECEIPT|PAYMENT|SETTLEMENT|REFUND' OR op IN ('SUSPENSE_RECEIPT','PARTNER_SETTLE','REINSURANCE_NET','TAX_PAYMENT','INVESTMENT_BUY','INVESTMENT_INCOME','INVESTMENT_SELL') THEN areas:=array_append(areas,'CASH'); END IF;
        IF snap ? 'arDocumentId' OR source ~ 'INVOICE|RECEIPT|REFUND' OR op IN ('SUSPENSE_APPLY','SUSPENSE_UNAPPLY') THEN areas:=array_append(areas,'RECEIVABLES'); END IF;
        IF snap ? 'apDocumentId' OR source ~ 'COMMISSION|SUPPLIER' THEN areas:=array_append(areas,'PAYABLES'); END IF;
        IF snap ? 'assetDocumentId' THEN areas:=array_append(areas,'ASSETS'); END IF;
        IF source ~ 'CLAIM|REINSURANCE|IFRS17|COMMISSION' OR op IN ('SUSPENSE_RECEIPT','SUSPENSE_APPLY','SUSPENSE_UNAPPLY','PARTNER_SETTLE','COMMISSION_EARNED','CLAIM_LIABILITY','CLAIM_RECOVERABLE','REINSURANCE_PREMIUM','CEDED_RECOVERABLE','REINSURANCE_NET','ACQUISITION','ACQUISITION_RELEASE','INVESTMENT_BUY','INVESTMENT_VALUE','INVESTMENT_SELL','INVESTMENT_INCOME') THEN areas:=array_append(areas,'INSURANCE'); END IF;
        IF source ~ 'TAX|LEVY|STATUTORY' OR op LIKE 'TAX_%' THEN areas:=array_append(areas,'TAX'); END IF;
        IF EXISTS(SELECT 1 FROM finance_foundation_periods p JOIN finance_cycle_documents d ON d.book_id=p.book_id AND d.kind='SUBLEDGER' AND d.state='APPROVED' AND d.data->>'period'=p.id::text AND (d.data->>'revision')::int=p.revision
          WHERE p.book_id=target_book AND p.period_kind='REGULAR' AND p.mode='LIVE' AND target_day>=p.starts_on AND target_day<p.ends_before AND d.data->>'area'=ANY(areas) AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents u WHERE u.book_id=p.book_id AND u.kind='UNFREEZE' AND u.state='APPROVED' AND u.data->>'origin'=d.id::text))
          THEN RAISE EXCEPTION USING ERRCODE='P1201',MESSAGE='This subledger has been frozen for the period.'; END IF;
      END $$;
      CREATE FUNCTION finance_cycle_bank_source_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE line_key text; original finance_cycle_documents%ROWTYPE;
      BEGIN
        IF TG_TABLE_NAME='finance_cb_documents' THEN
          IF NEW.kind NOT IN ('FEE','INTEREST','EFT_SETTLE','EFT_LINK') OR NEW.state NOT IN ('PENDING','APPROVED','POSTED') THEN RETURN NEW; END IF;
          line_key:=lower(NEW.input->'fields'->>'line');
        ELSE line_key:=NEW.line_id::text; END IF;
        IF line_key IS NULL THEN RETURN NEW; END IF;
        SELECT * INTO original FROM finance_cycle_documents WHERE kind='SUSPENSE_RECEIPT' AND data->>'sourceKey'=line_key AND state NOT IN ('REJECTED','WITHDRAWN');
        IF FOUND THEN
          IF TG_TABLE_NAME='finance_cb_matches' THEN
            IF original.state='POSTED' AND EXISTS(SELECT 1 FROM finance_cb_entries e WHERE e.id=NEW.entry_id AND e.journal_id=original.journal_id) THEN RETURN NEW; END IF;
          END IF;
          RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='This bank line belongs to an unidentified receipt. Match its posted journal.';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_cycle_bank_source BEFORE INSERT OR UPDATE OF state ON finance_cb_documents FOR EACH ROW EXECUTE FUNCTION finance_cycle_bank_source_guard();
      CREATE TRIGGER finance_cycle_bank_match BEFORE INSERT ON finance_cb_matches FOR EACH ROW EXECUTE FUNCTION finance_cycle_bank_source_guard();
      CREATE FUNCTION finance_cycle_guard_posting() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE src text; snap jsonb;
      BEGIN
        IF TG_TABLE_NAME='finance_operating_postings' THEN
          PERFORM finance_cycle_assert_open(NEW.book_id,(NEW.snapshot->>'transactionDate')::date,NEW.source_type,NEW.snapshot);
        ELSIF NEW.mode='LIVE' THEN
          SELECT o.source_type,o.snapshot INTO src,snap FROM finance_operating_postings o WHERE o.candidate_id=NEW.candidate_id;
          IF NEW.reversal_of IS NOT NULL THEN
            SELECT coalesce(o.source_type,src),coalesce(o.snapshot,snap) INTO src,snap FROM finance_foundation_journals j LEFT JOIN finance_operating_postings o ON o.candidate_id=j.candidate_id WHERE j.id=NEW.reversal_of;
          END IF;
          PERFORM finance_cycle_assert_open(NEW.book_id,NEW.accounting_date,coalesce(src,''),coalesce(snap,'{}'::jsonb));
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_cycle_guard_candidate BEFORE INSERT ON finance_operating_postings FOR EACH ROW EXECUTE FUNCTION finance_cycle_guard_posting();
      CREATE TRIGGER finance_cycle_guard_journal BEFORE INSERT ON finance_foundation_journals FOR EACH ROW EXECUTE FUNCTION finance_cycle_guard_posting();

      CREATE TABLE finance_cycle_year_balances (
        close_id uuid NOT NULL REFERENCES finance_cycle_documents(id), book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        starts date NOT NULL, account_code text NOT NULL, balance numeric(38,12) NOT NULL, PRIMARY KEY(close_id,account_code)
      );
      CREATE INDEX finance_cycle_carry_date ON finance_cycle_year_balances(book_id,starts);
      CREATE TRIGGER finance_cycle_carry_history BEFORE UPDATE OR DELETE OR TRUNCATE ON finance_cycle_year_balances FOR EACH STATEMENT EXECUTE FUNCTION finance_foundation_immutable();
    `);
    await this.setReinsurancePaymentDirection(q, true);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_cycle_documents)
      OR EXISTS(SELECT 1 FROM reinsurance_settlements WHERE cash_direction IS NOT NULL OR request_key IS NOT NULL OR finance_dimensions<>'{}'::jsonb)
      OR EXISTS(SELECT 1 FROM receipts WHERE length(payment_reference)>100) THEN
      RAISE EXCEPTION 'Preserve insurance accounting, tax and period close records before rollback.'; END IF; END $$;
      DROP TRIGGER finance_cycle_receipt_reversal ON receipts; DROP TRIGGER finance_cycle_allocation_reversal ON receipt_allocations; DROP FUNCTION finance_cycle_receipt_correction();
      DROP TRIGGER finance_cycle_bank_source ON finance_cb_documents; DROP TRIGGER finance_cycle_bank_match ON finance_cb_matches; DROP FUNCTION finance_cycle_bank_source_guard();
      DROP TRIGGER finance_cycle_guard_journal ON finance_foundation_journals; DROP TRIGGER finance_cycle_guard_candidate ON finance_operating_postings;
      DROP FUNCTION finance_cycle_guard_posting(),finance_cycle_assert_open(uuid,date,text,jsonb);
      DROP TRIGGER finance_cycle_document_state ON finance_cycle_documents; DROP FUNCTION finance_cycle_document_guard();
      DROP TABLE finance_cycle_year_balances,finance_cycle_suspense_applications,finance_fiscal_deliveries;
      DROP TRIGGER finance_close_decision_guard ON finance_foundation_periods;
      DROP FUNCTION finance_close_decision_required(),finance_cycle_manages_periods(uuid); DROP TABLE finance_close_decisions;
      DROP TRIGGER finance_cycle_preserve_levy ON regulatory_levy_rules; DROP TRIGGER finance_cycle_preserve_tax ON taxes; DROP FUNCTION finance_cycle_tax_version_guard();
      ALTER TABLE regulatory_levy_rules DROP COLUMN statutory_rule_id;
      ALTER TABLE reinsurance_settlements DROP COLUMN cash_direction;
      ALTER TABLE receipts ALTER COLUMN payment_reference TYPE varchar(100);
      DO $$ BEGIN IF EXISTS(SELECT 1 FROM company_regulatory_profiles WHERE levy_rate IS NULL) THEN
        RAISE EXCEPTION 'Restore an authorized historical profile rate before rollback.'; END IF; END $$;
      ALTER TABLE company_regulatory_profiles ALTER COLUMN levy_rate SET NOT NULL;
      DROP TABLE finance_statutory_rules,finance_cycle_events,finance_cycle_documents;`);
    await this.setReinsurancePaymentDirection(q, false);
  }

  private async setReinsurancePaymentDirection(
    q: QueryRunner,
    upgrade: boolean,
  ) {
    const legacy =
      "TG_TABLE_NAME='reinsurance_settlements' AND row_data->>'settlement_type'='CLAIM_RECOVERY'";
    const explicit =
      "TG_TABLE_NAME='reinsurance_settlements' AND coalesce(row_data->>'cash_direction',CASE WHEN row_data->>'settlement_type'='CLAIM_RECOVERY' THEN 'IN' ELSE 'OUT' END)='IN'";
    const [installed] = await q.query(
      "SELECT pg_get_functiondef('finance_fin01_guard()'::regprocedure) definition",
    );
    const from = upgrade ? legacy : explicit;
    if (installed.definition.split(from).length !== 2)
      throw Error(
        'The installed FIN-01 payment direction guard differs from the expected version.',
      );
    await q.query(
      installed.definition.replace(from, () => (upgrade ? explicit : legacy)),
    );
  }
}
