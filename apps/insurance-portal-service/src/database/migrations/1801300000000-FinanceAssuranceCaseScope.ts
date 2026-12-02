import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FinanceAssuranceCaseScope1801300000000 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(`ALTER TABLE finance_assurance_cases
      ADD COLUMN branch_id uuid REFERENCES branches(id),
      ADD COLUMN department_id uuid REFERENCES departments(id);
      CREATE INDEX finance_assurance_case_branch ON finance_assurance_cases(book_id,branch_id) WHERE branch_id IS NOT NULL;
      CREATE INDEX finance_assurance_case_department ON finance_assurance_cases(book_id,department_id) WHERE department_id IS NOT NULL;`);
  }
  async down(q: QueryRunner) {
    await q.query(`DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_assurance_cases WHERE branch_id IS NOT NULL OR department_id IS NOT NULL)
      THEN RAISE EXCEPTION 'Preserve assigned case scopes before rollback'; END IF; END $$;
      ALTER TABLE finance_assurance_cases DROP COLUMN branch_id,DROP COLUMN department_id;`);
  }
}
