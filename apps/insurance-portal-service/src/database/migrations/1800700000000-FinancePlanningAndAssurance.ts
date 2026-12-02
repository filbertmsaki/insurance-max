import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinancePlanningAndAssurance1800700000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      CREATE TABLE finance_plan_documents (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(),book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        kind text NOT NULL,title text NOT NULL,day date NOT NULL,currency text NOT NULL,amount numeric(38,12) NOT NULL DEFAULT 0,
        branch text,body jsonb NOT NULL,maker uuid NOT NULL,maker_user uuid NOT NULL,
        request_key uuid NOT NULL,digest text NOT NULL,state text NOT NULL DEFAULT 'DRAFT' CHECK(state IN ('DRAFT','PENDING','APPROVED','REJECTED','CANCELLED')),
        created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(book_id,request_key), UNIQUE(book_id,id));
      CREATE INDEX finance_plan_register ON finance_plan_documents(book_id,kind,state,day);
      CREATE TABLE finance_control_steps (
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id),source uuid NOT NULL,action text NOT NULL,
        stage integer NOT NULL,rule_id uuid,mandate_id uuid REFERENCES finance_approval_mandates(id),represented_person uuid,person uuid NOT NULL,actor uuid NOT NULL,role_code text NOT NULL,
        decision text NOT NULL,reason text NOT NULL,amount numeric(38,12) NOT NULL,currency text NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(book_id,source,action,stage),UNIQUE(book_id,source,action,person),
        FOREIGN KEY(book_id,rule_id) REFERENCES finance_plan_documents(book_id,id));
      CREATE TABLE finance_control_events (
        seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        source uuid NOT NULL,kind text NOT NULL,action text NOT NULL,previous text,next_state text,
        actor uuid,person uuid,role_code text,amount numeric(38,12),currency text,reason text NOT NULL,
        evidence jsonb,created_at timestamptz NOT NULL DEFAULT now());
      CREATE INDEX finance_control_history ON finance_control_events(book_id,source,seq);
      CREATE TABLE finance_budget_cycles (
        id uuid PRIMARY KEY REFERENCES finance_plan_documents(id),book_id uuid NOT NULL REFERENCES finance_accounting_books(id),
        starts date NOT NULL,ends date NOT NULL,currency text NOT NULL,warning int NOT NULL,critical int NOT NULL,
        control text NOT NULL CHECK(control IN ('MONITOR','ANNUAL','MONTHLY')),coverage text NOT NULL CHECK(coverage IN ('SELECTED','COMPANY')),
        UNIQUE(book_id,starts),UNIQUE(book_id,id),CHECK(warning>0 AND critical>warning AND critical<=100));
      CREATE TABLE finance_budget_lines (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(),book_id uuid NOT NULL,cycle uuid NOT NULL,source uuid NOT NULL,
        label text NOT NULL,category text NOT NULL CHECK(category IN ('CAPITAL','OPERATING','REVENUE')),
        account text NOT NULL,dimensions jsonb NOT NULL,original numeric(38,12)[] NOT NULL,allocation numeric(38,12)[] NOT NULL,
        revision int NOT NULL DEFAULT 1,UNIQUE(book_id,id),UNIQUE(cycle,account,dimensions),
        FOREIGN KEY(book_id,cycle) REFERENCES finance_budget_cycles(book_id,id),FOREIGN KEY(book_id,source) REFERENCES finance_plan_documents(book_id,id),
        CHECK(cardinality(original)=12 AND cardinality(allocation)=12 AND 0<=ALL(allocation)));
      CREATE INDEX finance_budget_account ON finance_budget_lines(book_id,account);
      CREATE TABLE finance_budget_reservations (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(),book_id uuid NOT NULL,line_id uuid NOT NULL,source uuid NOT NULL,
        item text NOT NULL,day date NOT NULL,quantity numeric(38,12) NOT NULL CHECK(quantity>0),
        remaining_qty numeric(38,12) NOT NULL CHECK(remaining_qty BETWEEN 0 AND quantity),
        amount numeric(38,12) NOT NULL CHECK(amount>=0),remaining numeric(38,12) NOT NULL CHECK(remaining BETWEEN 0 AND amount),
        currency text NOT NULL,scale int NOT NULL,rate numeric(38,12) NOT NULL CHECK(rate>0),request_id uuid,
        UNIQUE(book_id,line_id,source,item),FOREIGN KEY(book_id,line_id) REFERENCES finance_budget_lines(book_id,id));
      CREATE INDEX finance_budget_open ON finance_budget_reservations(line_id,day);
      CREATE TABLE finance_budget_settlements (
        journal uuid NOT NULL REFERENCES finance_foundation_journals(id),reservation uuid NOT NULL REFERENCES finance_budget_reservations(id),
        quantity numeric(38,12) NOT NULL,amount numeric(38,12) NOT NULL, PRIMARY KEY(journal,reservation));
      CREATE TABLE finance_budget_overrides (
        document uuid PRIMARY KEY REFERENCES finance_plan_documents(id),book_id uuid NOT NULL,source uuid NOT NULL,line_id uuid NOT NULL,
        amount numeric(38,12) NOT NULL CHECK(amount>0),used numeric(38,12) NOT NULL DEFAULT 0 CHECK(used>=0 AND used<=amount),
        UNIQUE(book_id,source,line_id),FOREIGN KEY(book_id,line_id) REFERENCES finance_budget_lines(book_id,id));
      CREATE VIEW finance_budget_actuals AS SELECT l.book_id,l.id line_id,j.id journal,j.journal_no,j.accounting_date AS day,
        (CASE WHEN l.category='REVENUE' THEN -1 ELSE 1 END)*sum(e.functional_debit-e.functional_credit) amount
        FROM finance_budget_lines l JOIN finance_budget_cycles c ON c.id=l.cycle JOIN finance_foundation_lines e ON e.book_id=l.book_id
        AND e.account_code=l.account AND e.dimensions @> l.dimensions JOIN finance_foundation_journals j ON j.id=e.journal_id
        AND j.mode='LIVE' AND j.accounting_date BETWEEN c.starts AND c.ends
        GROUP BY l.book_id,l.id,j.id,l.category;
      CREATE TABLE finance_assurance_cases (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(),book_id uuid NOT NULL REFERENCES finance_accounting_books(id),kind text NOT NULL,
        reference text NOT NULL,title text NOT NULL,owner_id uuid NOT NULL,auditor_user uuid,maker uuid,due date NOT NULL,
        state text NOT NULL DEFAULT 'OPEN',parent_id uuid,source_ref text NOT NULL,details text NOT NULL, resolution text,evidence jsonb,
        last_actor uuid,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(book_id,id),UNIQUE(book_id,kind,reference),
        FOREIGN KEY(book_id,parent_id) REFERENCES finance_assurance_cases(book_id,id));
      CREATE TABLE finance_assurance_schedules (
        book_id uuid NOT NULL REFERENCES finance_accounting_books(id),purpose text NOT NULL,document uuid NOT NULL REFERENCES finance_plan_documents(id),
        next_run date NOT NULL,last_run date,last_error text,PRIMARY KEY(book_id,purpose));
      CREATE TABLE finance_access_review_items (
        case_id uuid NOT NULL REFERENCES finance_assurance_cases(id),authority_id uuid NOT NULL,grant_kind text NOT NULL DEFAULT 'BOOK',membership uuid,
        subject_id uuid NOT NULL,person uuid NOT NULL,capability text NOT NULL,decision text,reason text,reviewer uuid,PRIMARY KEY(case_id,authority_id));
      CREATE TABLE finance_retention_archives (
        id uuid PRIMARY KEY DEFAULT finance_uuid_v4(),company_id uuid,resource text NOT NULL,record_id text NOT NULL,
        contents jsonb NOT NULL,related jsonb NOT NULL DEFAULT '{}',archived_at timestamptz NOT NULL DEFAULT now());
      CREATE UNIQUE INDEX finance_archived_version ON finance_retention_archives(company_id,resource,record_id,md5(contents::text),md5(related::text));
      CREATE UNIQUE INDEX finance_archived_global_version ON finance_retention_archives(resource,record_id,md5(contents::text),md5(related::text)) WHERE company_id IS NULL;
      CREATE FUNCTION finance_plan_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        RAISE EXCEPTION 'Finance control history is immutable'; END $$;
      CREATE TRIGGER finance_control_events_immutable BEFORE UPDATE OR DELETE ON finance_control_events FOR EACH ROW EXECUTE FUNCTION finance_plan_immutable();
      CREATE TRIGGER finance_control_steps_immutable BEFORE UPDATE OR DELETE ON finance_control_steps FOR EACH ROW EXECUTE FUNCTION finance_plan_immutable();
      CREATE TRIGGER finance_budget_settlements_immutable BEFORE UPDATE OR DELETE ON finance_budget_settlements FOR EACH ROW EXECUTE FUNCTION finance_plan_immutable();
      CREATE TRIGGER finance_retention_archive_immutable BEFORE UPDATE OR DELETE ON finance_retention_archives FOR EACH ROW EXECUTE FUNCTION finance_plan_immutable();
      CREATE FUNCTION finance_capture_document_state() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE doc jsonb:=to_jsonb(NEW); previous_state text; who uuid; person_id uuid; role_name text;
      BEGIN
        IF TG_OP='UPDATE' THEN previous_state:=OLD.state; IF previous_state=NEW.state THEN RETURN NEW; END IF; END IF;
        IF TG_OP='INSERT' OR NEW.state='CANCELLED' THEN
          who:=coalesce(doc->>'maker_id',doc->>'maker')::uuid;person_id:=(doc->>'maker_person')::uuid;role_name:='PREPARER';
        ELSIF NEW.state IN('APPROVED','REJECTED') THEN
          who:=coalesce(doc->>'reviewer_id',doc->>'reviewer')::uuid;person_id:=(doc->>'reviewer_person')::uuid;role_name:='REVIEWER';
        ELSE role_name:='POSTER'; END IF;
        INSERT INTO finance_control_events(book_id,source,kind,action,previous,next_state,actor,person,role_code,amount,currency,reason,evidence)
          VALUES(NEW.book_id,NEW.id,TG_ARGV[0]||NEW.kind,NEW.state,previous_state,NEW.state,who,person_id,role_name,(doc->>'amount')::numeric,doc->>'currency',
          coalesce(doc->>'review_reason',doc->>'reason',doc->>'reference',doc->>'name',NEW.kind),
          jsonb_strip_nulls(jsonb_build_object('reference',coalesce(doc->>'reference',doc->>'name'),'journal',doc->>'journal_id','hash',coalesce(doc->>'request_hash',doc->>'subject_hash'))));
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_trace_ar AFTER INSERT OR UPDATE OF state ON finance_ar_documents FOR EACH ROW EXECUTE FUNCTION finance_capture_document_state('AR_');
      CREATE TRIGGER finance_trace_fa AFTER INSERT OR UPDATE OF state ON finance_fa_documents FOR EACH ROW EXECUTE FUNCTION finance_capture_document_state('ASSET_');
      CREATE TRIGGER finance_trace_cb AFTER INSERT OR UPDATE OF state ON finance_cb_documents FOR EACH ROW EXECUTE FUNCTION finance_capture_document_state('CASH_');
      CREATE TRIGGER finance_trace_fr AFTER INSERT OR UPDATE OF state ON finance_fr_documents FOR EACH ROW EXECUTE FUNCTION finance_capture_document_state('REPORT_');
      CREATE FUNCTION finance_plan_freeze() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF TG_OP='DELETE' OR (OLD.state IN ('APPROVED','CANCELLED','REJECTED') AND NOT (OLD.kind='REQUEST' AND OLD.state='APPROVED' AND NEW.state='CANCELLED')) OR
          (OLD.state<>'DRAFT' AND (to_jsonb(OLD)-'state')<>(to_jsonb(NEW)-'state')) THEN
          RAISE EXCEPTION 'Submitted finance records retain their approved contents'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER finance_plan_frozen BEFORE UPDATE OR DELETE ON finance_plan_documents FOR EACH ROW EXECUTE FUNCTION finance_plan_freeze();
    `);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_plan_documents) OR EXISTS(SELECT 1 FROM finance_assurance_cases)
      OR EXISTS(SELECT 1 FROM finance_control_events) OR EXISTS(SELECT 1 FROM finance_retention_archives)
      THEN RAISE EXCEPTION 'Retain finance planning and audit history before rollback'; END IF; END $$;
      DROP TRIGGER finance_trace_ar ON finance_ar_documents;
      DROP TRIGGER finance_trace_fa ON finance_fa_documents;
      DROP TRIGGER finance_trace_cb ON finance_cb_documents;
      DROP TRIGGER finance_trace_fr ON finance_fr_documents;
      DROP FUNCTION finance_capture_document_state();
      DROP VIEW finance_budget_actuals;
      DROP TABLE finance_assurance_schedules,finance_access_review_items,finance_assurance_cases,finance_budget_overrides,finance_budget_settlements,
        finance_budget_reservations,finance_budget_lines,finance_budget_cycles,finance_control_events,finance_control_steps,finance_plan_documents,finance_retention_archives;
      DROP FUNCTION finance_plan_freeze(),finance_plan_immutable();`);
  }
}
