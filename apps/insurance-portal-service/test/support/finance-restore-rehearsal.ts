import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { DataSource } from 'typeorm';
import { ReinsuranceBankEvidence1801100000000 } from '../../src/database/migrations/1801100000000-ReinsuranceBankEvidence';
import {
  readFinanceTestServer,
  withFinanceTestDatabase,
} from './finance-test-database';
import { isDisposableTestDatabase } from './test-database';

const execute = promisify(execFile);
const tables = [
  'finance_accounting_books',
  'finance_foundation_periods',
  'finance_foundation_journals',
  'finance_foundation_lines',
  'finance_foundation_journal_audits',
  'finance_operating_postings',
  'finance_journal_source_ownership',
  'finance_historical_journal_archive',
  'invoices',
  'receipts',
  'finance_ar_documents',
  'finance_ap_records',
  'finance_cb_entries',
  'finance_cycle_documents',
  'reinsurance_settlements',
] as const;

async function controls(db: DataSource) {
  const ledger = await db.query(
    "SELECT j.book_id,j.transaction_currency,count(DISTINCT j.id)::int journals,sum(l.functional_debit)::text debits,sum(l.functional_credit)::text credits FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE j.mode='LIVE' GROUP BY j.book_id,j.transaction_currency ORDER BY j.book_id,j.transaction_currency",
  );
  const records: Record<string, { count: number; digest: string }> = {};
  for (const table of tables) {
    const [summary] = await db.query(
      "SELECT count(*)::int count,md5(coalesce(string_agg(digest,'' ORDER BY digest),'')) digest FROM (SELECT md5(to_jsonb(t)::text) digest FROM " +
        table +
        ' t) rows',
    );
    records[table] = summary;
  }
  return { ledger, records };
}

/** Test the installed migration and a separate, disposable recovery destination. */
export async function rehearseFinanceRestore(source: DataSource) {
  const destination = process.env.FINANCE_TEST_RESTORE_DIR;
  if (!destination) return;
  const server = readFinanceTestServer(),
    bin = process.env.FINANCE_TEST_PG_BIN;
  const [{ name, port }] = await source.query(
    'SELECT current_database() name,inet_server_port() port',
  );
  if (!bin || !isDisposableTestDatabase(name) || port !== server.port)
    throw Error(
      'A disposable test database on this private server is required.',
    );
  const temp = await mkdtemp(join(tmpdir(), 'finance-recovery-'));
  const archive = join(temp, 'finance.dump');
  const run = (command: string, args: string[]) =>
    execute(
      join(bin, command + (process.platform === 'win32' ? '.exe' : '')),
      [
        '--host',
        server.host,
        '--port',
        String(server.port),
        '--username',
        server.user,
        '--no-password',
        ...args,
      ],
      {
        env: { ...process.env, PGPASSWORD: server.password },
        windowsHide: true,
        timeout: 180_000,
        maxBuffer: 2 * 1024 * 1024,
      },
    );
  try {
    const before = await controls(source);
    expect(before.ledger.length).toBeGreaterThan(0);
    expect(before.records.finance_cycle_documents.count).toBeGreaterThan(0);
    expect(before.records.invoices.count).toBeGreaterThan(0);
    expect(before.records.receipts.count).toBeGreaterThan(0);
    for (const line of before.ledger) expect(line.debits).toBe(line.credits);
    const started = Date.now();
    await run('pg_dump', [
      '--format=custom',
      '--no-owner',
      '--no-privileges',
      '--file',
      archive,
      '--dbname',
      name,
    ]);
    const dumped = Date.now();
    await withFinanceTestDatabase(
      async ({ dataSource: restored, database }) => {
        await run('pg_restore', [
          '--single-transaction',
          '--exit-on-error',
          '--no-owner',
          '--no-privileges',
          '--dbname',
          database,
          archive,
        ]);
        const restoredAt = Date.now(),
          after = await controls(restored);
        expect(after).toEqual(before);
        // The broker fixture has no bank allocations. A live allocation independently prevents downgrade.
        const [{ n }] = await restored.query(
          'SELECT count(*)::int n FROM reinsurance_settlements WHERE bank_statement_line_id IS NOT NULL',
        );
        expect(n).toBe(0);
        const migration = new ReinsuranceBankEvidence1801100000000();
        const runner = restored.createQueryRunner();
        try {
          await runner.startTransaction();
          await migration.down(runner);
          await migration.up(runner);
          await runner.commitTransaction();
        } catch (error) {
          if (runner.isTransactionActive) await runner.rollbackTransaction();
          throw error;
        } finally {
          await runner.release();
        }
        expect(await controls(restored)).toEqual(before);
        await writeFile(
          join(destination, 'rehearsal.json'),
          JSON.stringify(
            {
              fixture: 'populated broker test book',
              dumpMs: dumped - started,
              restoreMs: restoredAt - dumped,
              downgradeAndUpgradeVerified: true,
              before,
              after,
            },
            null,
            2,
          ),
        );
      },
      process.env,
      'empty',
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
