import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ReinsuranceBankEvidence1801100000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`
      ALTER TABLE reinsurance_settlements ADD bank_statement_line_id uuid REFERENCES finance_cb_statement_lines(id);
      CREATE INDEX reinsurance_paid_bank_line ON reinsurance_settlements(bank_statement_line_id) WHERE status='PAID';
      CREATE INDEX reinsurance_legacy_bank_reference ON reinsurance_settlements(company_id,settlement_account_code,currency,upper(btrim(payment_reference))) WHERE status='PAID' AND bank_statement_line_id IS NULL;
      CREATE FUNCTION finance_ri_live_allocations(target uuid)
      RETURNS TABLE(settlement_id uuid, amount numeric, journal_id uuid) LANGUAGE sql STABLE AS $$
        SELECT r.id,r.paid_amount,j.id FROM finance_cb_statement_lines l
        JOIN finance_cb_statements s ON s.id=l.statement_id JOIN finance_cb_accounts a ON a.id=s.account_id
        JOIN reinsurance_settlements r ON r.status='PAID' AND (r.bank_statement_line_id=l.id OR
          (r.bank_statement_line_id IS NULL AND EXISTS(SELECT 1 FROM finance_operating_setups cfg WHERE cfg.book_id=a.book_id AND cfg.company_id=r.company_id)
           AND r.settlement_account_code=a.account_code AND r.currency=a.currency
           AND upper(btrim(r.payment_reference))=upper(btrim(l.reference))
           AND (coalesce(r.cash_direction,CASE WHEN r.settlement_type='CLAIM_RECOVERY' THEN 'IN' ELSE 'OUT' END)='IN')=(l.amount>0)))
        LEFT JOIN finance_operating_postings op ON op.book_id=a.book_id AND op.source_type='REINSURANCE_SETTLEMENT' AND op.source_id=r.id
        LEFT JOIN finance_foundation_journals j ON j.candidate_id=op.candidate_id AND j.mode='LIVE'
        WHERE l.id=target AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE')
      $$;
      CREATE FUNCTION finance_ri_confirm_movement() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE book uuid; zone text; acct finance_cb_accounts%ROWTYPE; ids uuid[]; movement finance_cb_statement_lines%ROWTYPE; consumed numeric; incoming boolean;
      BEGIN
        IF TG_OP='DELETE' THEN
          IF OLD.status='PAID' THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Retain paid settlement evidence and correct it through the ledger.'; END IF;
          RETURN OLD;
        END IF;
        IF TG_OP='UPDATE' AND OLD.status='PAID' THEN
          IF ROW(NEW.status,NEW.company_id,NEW.currency,NEW.cash_direction,NEW.bank_statement_line_id,NEW.payment_reference,NEW.settlement_account_code,NEW.paid_amount,NEW.net_amount,NEW.deleted_at)
             IS DISTINCT FROM ROW(OLD.status,OLD.company_id,OLD.currency,OLD.cash_direction,OLD.bank_statement_line_id,OLD.payment_reference,OLD.settlement_account_code,OLD.paid_amount,OLD.net_amount,OLD.deleted_at)
          THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Reverse the posted settlement through the ledger to correct its bank allocation.'; END IF;
          RETURN NEW;
        END IF;
        IF NEW.status<>'PAID' THEN RETURN NEW; END IF;
        SELECT b.book_id,b.timezone INTO book,zone FROM finance_fin01_primary(NEW.company_id) b;
        SELECT * INTO acct FROM finance_cb_accounts WHERE book_id=book AND account_code=NEW.settlement_account_code AND currency=NEW.currency AND active;
        -- Companies can still operate physical cash under their approved FIN-01 method before cash-desk cutover.
        IF acct.id IS NULL AND NEW.payment_method='CASH' AND NEW.bank_statement_line_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM finance_cb_accounts a WHERE a.book_id=book AND a.account_code=NEW.settlement_account_code AND a.currency=NEW.currency)
          THEN RETURN NEW; END IF;
        IF acct.id IS NULL THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Register the approved settlement account in Cash and Bank before confirming cash.'; END IF;
        IF acct.kind='TILL' THEN
          IF NEW.payment_method='CASH' AND NEW.bank_statement_line_id IS NULL THEN RETURN NEW; END IF;
          RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Select a bank or wallet account for a bank settlement.';
        END IF;
        incoming:=coalesce(NEW.cash_direction,CASE WHEN NEW.settlement_type='CLAIM_RECOVERY' THEN 'IN' ELSE 'OUT' END)='IN';
        SELECT array_agg(l.id) INTO ids FROM finance_cb_statement_lines l JOIN finance_cb_statements s ON s.id=l.statement_id
          WHERE s.account_id=acct.id AND l.day<=(statement_timestamp() AT TIME ZONE zone)::date AND s.withdrawn_id IS NULL AND s.signoff_id IS NULL
          AND upper(btrim(l.reference))=upper(btrim(NEW.payment_reference)) AND (l.amount>0)=incoming
          AND (NEW.bank_statement_line_id IS NULL OR NEW.bank_statement_line_id=l.id);
        IF coalesce(cardinality(ids),0)<>1 THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Enter a reference from an open imported statement for this account, currency and direction. Select the statement line if the reference occurs more than once.'; END IF;
        SELECT l.* INTO movement FROM finance_cb_statement_lines l JOIN finance_cb_statements s ON s.id=l.statement_id
          WHERE l.id=ids[1] AND s.withdrawn_id IS NULL AND s.signoff_id IS NULL FOR UPDATE OF s,l;
        IF movement.id IS NULL OR EXISTS(SELECT 1 FROM finance_cb_ap_proofs WHERE line_id=movement.id AND released_id IS NULL)
          OR EXISTS(SELECT 1 FROM finance_cycle_documents WHERE kind='SUSPENSE_RECEIPT' AND data->>'sourceKey'=movement.id::text AND state NOT IN ('WITHDRAWN','REJECTED'))
          OR EXISTS(SELECT 1 FROM finance_cb_documents x WHERE x.kind IN ('FEE','INTEREST','EFT_SETTLE','EFT_LINK') AND x.state IN ('PENDING','APPROVED','POSTED') AND lower(x.input->'fields'->>'line')=movement.id::text AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=x.journal_id AND rev.mode='LIVE'))
          OR EXISTS(SELECT 1 FROM finance_cb_matches WHERE line_id=movement.id)
        THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Choose an open bank movement that is available for settlement.'; END IF;
        SELECT coalesce(sum(amount),0) INTO consumed FROM finance_ri_live_allocations(movement.id);
        IF NEW.paid_amount<>NEW.net_amount OR NEW.net_amount<=0 OR consumed+NEW.net_amount>abs(movement.amount) THEN
          RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='The settlement exceeds the remaining amount of this bank movement.';
        END IF;
        NEW.bank_statement_line_id:=movement.id;
        RETURN NEW;
      END $$;
      CREATE TRIGGER zz_finance_ri_confirm BEFORE INSERT OR UPDATE OR DELETE ON reinsurance_settlements FOR EACH ROW EXECUTE FUNCTION finance_ri_confirm_movement();
      CREATE FUNCTION finance_ri_reserved_line() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE target uuid;
      BEGIN
        IF TG_TABLE_NAME='finance_cb_statements' THEN
          IF NEW.withdrawn_id IS DISTINCT FROM OLD.withdrawn_id AND EXISTS(SELECT 1 FROM finance_cb_statement_lines l CROSS JOIN LATERAL finance_ri_live_allocations(l.id) a WHERE l.statement_id=OLD.id) THEN
            RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Reverse the reinsurance settlement before withdrawing its bank statement.'; END IF;
          RETURN NEW;
        ELSIF TG_TABLE_NAME='finance_cb_documents' THEN
          IF NEW.kind NOT IN ('FEE','INTEREST','EFT_SETTLE','EFT_LINK') OR NEW.state NOT IN ('PENDING','APPROVED','POSTED') THEN RETURN NEW; END IF;
          target:=(NEW.input->'fields'->>'line')::uuid;
        ELSIF TG_TABLE_NAME='finance_cycle_documents' THEN
          IF NEW.kind<>'SUSPENSE_RECEIPT' OR NEW.state IN ('REJECTED','WITHDRAWN') THEN RETURN NEW; END IF;
          target:=(NEW.data->>'sourceKey')::uuid;
        ELSE target:=NEW.line_id; END IF;
        IF target IS NULL THEN RETURN NEW; END IF;
        PERFORM 1 FROM finance_cb_statement_lines WHERE id=target FOR UPDATE;
        IF NOT EXISTS(SELECT 1 FROM finance_ri_live_allocations(target)) THEN RETURN NEW; END IF;
        IF TG_TABLE_NAME='finance_cb_matches' THEN
          IF EXISTS(SELECT 1 FROM finance_ri_live_allocations(target) a JOIN finance_cb_entries e ON e.journal_id=a.journal_id WHERE e.id=NEW.entry_id) THEN RETURN NEW; END IF;
        END IF;
        RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='This bank movement is allocated to reinsurance. Match the corresponding posted settlement entries.';
      END $$;
      CREATE TRIGGER finance_ri_bank_use BEFORE INSERT OR UPDATE OF state ON finance_cb_documents FOR EACH ROW EXECUTE FUNCTION finance_ri_reserved_line();
      CREATE TRIGGER finance_ri_cycle_use BEFORE INSERT OR UPDATE OF state ON finance_cycle_documents FOR EACH ROW EXECUTE FUNCTION finance_ri_reserved_line();
      CREATE TRIGGER finance_ri_ap_use BEFORE INSERT ON finance_cb_ap_proofs FOR EACH ROW EXECUTE FUNCTION finance_ri_reserved_line();
      CREATE TRIGGER finance_ri_match BEFORE INSERT ON finance_cb_matches FOR EACH ROW EXECUTE FUNCTION finance_ri_reserved_line();
      CREATE TRIGGER finance_ri_statement BEFORE UPDATE OF withdrawn_id ON finance_cb_statements FOR EACH ROW EXECUTE FUNCTION finance_ri_reserved_line();
      CREATE FUNCTION finance_ri_reversal_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE target uuid;
      BEGIN
        SELECT r.id INTO target FROM finance_foundation_journals j JOIN finance_operating_postings op ON op.candidate_id=j.candidate_id AND op.source_type='REINSURANCE_SETTLEMENT'
        JOIN reinsurance_settlements r ON r.id=op.source_id WHERE j.id=NEW.reversal_of FOR UPDATE OF r;
        IF target IS NOT NULL AND (EXISTS(SELECT 1 FROM finance_gl_recovery_cash WHERE settlement_id=target)
          OR EXISTS(SELECT 1 FROM finance_cb_matches mx JOIN finance_cb_entries e ON e.id=mx.entry_id WHERE e.journal_id=NEW.reversal_of))
          THEN RAISE EXCEPTION USING ERRCODE='P1001',MESSAGE='Resolve the recovery allocation or bank reconciliation before reversing this settlement.'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER finance_ri_reversal BEFORE INSERT ON finance_foundation_journals FOR EACH ROW WHEN (NEW.mode='LIVE' AND NEW.reversal_of IS NOT NULL) EXECUTE FUNCTION finance_ri_reversal_guard();`);
  }

  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM reinsurance_settlements WHERE bank_statement_line_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Bank settlement allocations exist. Retain their audit history.'; END IF; END $$;
      DROP TRIGGER finance_ri_reversal ON finance_foundation_journals; DROP FUNCTION finance_ri_reversal_guard();
      DROP TRIGGER finance_ri_statement ON finance_cb_statements; DROP TRIGGER finance_ri_match ON finance_cb_matches;
      DROP TRIGGER finance_ri_ap_use ON finance_cb_ap_proofs; DROP TRIGGER finance_ri_cycle_use ON finance_cycle_documents;
      DROP TRIGGER finance_ri_bank_use ON finance_cb_documents; DROP FUNCTION finance_ri_reserved_line();
      DROP TRIGGER zz_finance_ri_confirm ON reinsurance_settlements; DROP FUNCTION finance_ri_confirm_movement();
      DROP FUNCTION finance_ri_live_allocations(uuid); DROP INDEX reinsurance_legacy_bank_reference;
      ALTER TABLE reinsurance_settlements DROP COLUMN bank_statement_line_id;`);
  }
}
