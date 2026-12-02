import type { MigrationInterface, QueryRunner } from 'typeorm';

export class ExplainPrimaryBookReadiness1801400000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`CREATE OR REPLACE FUNCTION finance_fin01_primary(company uuid) RETURNS finance_operating_setups LANGUAGE plpgsql AS $$
      DECLARE a finance_operating_setups; blocker text; detail text;
      BEGIN
        SELECT * INTO a FROM finance_operating_setups WHERE company_id=company AND book_role='PRIMARY' AND withdrawn_at IS NULL FOR SHARE;
        IF a.id IS NULL THEN
          RAISE EXCEPTION USING ERRCODE='P0101', MESSAGE='Set up, approve and activate a primary financial book for this company before continuing.';
        END IF;
        blocker := finance_fin01_blocker(a.id);
        IF blocker IS NOT NULL THEN
          detail := split_part(blocker, '|', 2);
          detail := replace(detail, ' in G04-07', ' in the finance setup');
          detail := replace(detail, ' in G04-08', ' in the finance setup');
          RAISE EXCEPTION USING ERRCODE='P0101', MESSAGE='The primary financial book is not ready. ' || detail;
        END IF;
        RETURN a;
      END $$`);
  }

  async down(q: QueryRunner) {
    await q.query(`CREATE OR REPLACE FUNCTION finance_fin01_primary(company uuid) RETURNS finance_operating_setups LANGUAGE plpgsql AS $$
      DECLARE a finance_operating_setups;
      BEGIN
        SELECT * INTO a FROM finance_operating_setups WHERE company_id=company AND book_role='PRIMARY' AND withdrawn_at IS NULL FOR SHARE;
        IF a.id IS NULL OR NOT finance_fin01_current(a.id) THEN RAISE EXCEPTION USING ERRCODE='P0101', MESSAGE='A current approved primary financial book and company profile are required.'; END IF;
        RETURN a;
      END $$`);
  }
}
