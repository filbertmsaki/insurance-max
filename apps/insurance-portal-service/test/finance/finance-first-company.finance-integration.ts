import { FinanceLedgerPeriodAndBalances1799200000000 } from '../../src/database/migrations/1799200000000-FinanceLedgerPeriodAndBalances';
import { FinanceLedgerCompletion1799100000000 } from '../../src/database/migrations/1799100000000-FinanceLedgerCompletion';
import { FinanceGeneralLedgerWorkflows1799000000000 } from '../../src/database/migrations/1799000000000-FinanceGeneralLedgerWorkflows';
import { PreserveJournalSourceOwnership1801600000000 } from '../../src/database/migrations/1801600000000-PreserveJournalSourceOwnership';
import {
  readNativeMovement,
  nativeComponents,
  reversalSources,
} from '../../src/modules/tenant/finance/accounting/general-ledger/finance-native-sources';
import { ReinsuranceRecoveryService } from '../../src/modules/tenant/reinsurance/services/reinsurance-recovery.service';
import { FinanceJournalService } from '../../src/modules/tenant/finance/accounting/journal-entries/finance-journal.service';
import { FinanceGlWorkflowsService } from '../../src/modules/tenant/finance/accounting/general-ledger/finance-gl-workflows.service';
import { exerciseGeneralLedger } from '../support/finance-general-ledger-workflow';
import { exerciseCashBank } from '../support/finance-cash-bank-workflow';
import {
  exerciseFinancialReporting,
  verifySubledgerStatements,
} from '../support/finance-financial-reporting-workflow';
import { exerciseCycles } from '../support/finance-cycles-workflow';
import { exercisePlanning } from '../support/finance-planning-workflow';
import { exerciseFixedAssets } from '../support/finance-fixed-assets-workflow';
import { exerciseCustomerAccounts } from '../support/finance-customer-accounts-workflow';
import { exerciseTradePayables } from '../support/finance-trade-payables-workflow';
import { exerciseRevaluationControls } from '../support/finance-revaluation-controls-workflow';
import { exerciseInsurerPremium } from '../support/finance-insurer-premium-workflow';
import { randomUUID } from 'node:crypto';
import { FINANCE_DOCUMENT_TYPES } from '@insurance-max/contracts';
import { withNewCompany } from '../support/finance-new-company-session';
import { rehearseFinanceRestore } from '../support/finance-restore-rehearsal';
import { approveTestBook } from '../support/finance-approved-book';
import type { DataSource } from 'typeorm';
import { inventory } from '../../../../scripts/finance-gl-inventory.cjs';

async function releasePreflight(db: DataSource, company: string) {
  const runner = db.createQueryRunner();
  try {
    return await inventory(
      {
        query: async (sql: string, parameters?: unknown[]) => ({
          rows: (await runner.query(sql, parameters, true)).records,
        }),
      },
      company,
      { requireFiscal: true },
    );
  } finally {
    await runner.release();
  }
}

describe('FIN-01 first company through first live journals', () => {
  it.each(['with attachments', 'without attachments'])(
    'submits one accounting book package %s and records independent approval',
    (mode) =>
      withNewCompany(
        async ({
          db,
          company,
          call,
          checker,
          maker,
          document,
          today,
          until,
        }) => {
          const [branch] = await db.query(
            "SELECT id FROM branches WHERE company_id=$1 AND code='HQ'",
            [company],
          );
          const book = await call(checker, 'setup/onboarding', {
            bookCode: 'PRIMARY',
            businessProfile: 'GENERAL_INSURER',
            preparerUserId: maker,
            authorityReference: 'Company appointment',
            validUntil: until,
            approvalRole: 'INSURANCE_ADMIN',
            limits: { TZS: '25000000.5000' },
          });
          const scope = {
            legalEntityId: book.legalEntityId,
            bookId: book.bookId,
          };
          const path = 'setup/standard';
          const query = new URLSearchParams(scope).toString();
          expect(await call(maker, 'setup?' + query)).toMatchObject({
            viewerIdentity: {
              hasSetupPreparerAppointment: true,
              hasSetupReviewerAppointment: false,
            },
          });
          expect(await call(checker, 'setup?' + query)).toMatchObject({
            viewerIdentity: {
              hasSetupPreparerAppointment: false,
              hasSetupReviewerAppointment: true,
            },
          });
          expect(
            await call(
              checker,
              'setup/versions',
              {
                scope,
                input: {
                  step: 'G04-01',
                  version: 1,
                  effectiveFrom: today,
                  effectiveTo: until,
                  answers: {},
                  dependencies: [],
                  evidence: [],
                },
                submitReason: 'Submit company details.',
              },
              403,
            ),
          ).toMatchObject({
            error: { code: 'FINANCE_PREPARER_APPOINTMENT_REQUIRED' },
          });
          const options = await call(maker, path + '?' + query);
          expect(options).toMatchObject({
            available: true,
            canPrepare: true,
            canReview: false,
            authorization: { maximum: '25000000.5' },
          });
          const input = {
            yearEndMonth: options.defaultYearEndMonth ?? 12,
            cutoverDate: today,
            branchId: branch.id,
            ...(mode === 'with attachments' && {
              legalDocuments: Object.fromEntries(
                options.legalPurposes.map((purpose: string) => [
                  purpose,
                  document.id,
                ]),
              ),
              approvalDocument: document.id,
              openingDocument: document.id,
            }),
            opening: {
              mode: 'ZERO',
              reason: 'Confirmed empty opening in the rehearsal.',
            },
          };
          const preview = await call(maker, path + '/check', { scope, input });
          expect(preview.issues).toEqual([]);
          const candidate = { scope, input, confirmHash: preview.confirmHash };
          const sent = await call(maker, path + '/packages', candidate);
          expect(await call(maker, path + '/packages', candidate)).toEqual(
            sent,
          );
          expect(await call(checker, path + '?' + query)).toMatchObject({
            canPrepare: false,
            canReview: true,
            submitted: { ...sent, input },
          });
          const replaced = {
            ...input,
            opening:
              mode === 'with attachments'
                ? {
                    mode: 'ZERO',
                    reason: 'Reviewed zero balances at the confirmed cutover.',
                  }
                : {
                    mode: 'BALANCES',
                    balances: options.accounts.map(
                      ({ code }: { code: string }) => ({
                        accountCode: code,
                        signedBalance:
                          code === '1100'
                            ? '100'
                            : code === '3100'
                              ? '-100'
                              : '0',
                      }),
                    ),
                  },
          };
          const replacementPreview = await call(maker, path + '/check', {
            scope,
            input: replaced,
          });
          const replacement = await call(maker, path + '/packages', {
            scope,
            input: replaced,
            confirmHash: replacementPreview.confirmHash,
          });
          await call(
            checker,
            path + '/packages/' + sent.id + '/approve',
            { scope, confirmHash: sent.confirmHash },
            409,
          );
          const decision = path + '/packages/' + replacement.id + '/approve';
          await call(
            maker,
            decision,
            { scope, confirmHash: replacement.confirmHash },
            403,
          );
          await call(
            checker,
            decision,
            { scope, confirmHash: 'a'.repeat(64) },
            409,
          );
          const active = await call(checker, decision, {
            scope,
            confirmHash: replacement.confirmHash,
          });
          expect(active).toMatchObject({
            startsOn: today,
            deployment: 'MANUAL',
          });
          expect(
            await call(checker, decision, {
              scope,
              confirmHash: replacement.confirmHash,
            }),
          ).toMatchObject({ id: active.id });
          expect(
            await db.query(
              `SELECT DISTINCT d.maker_subject_id,d2.actor_subject_id
        FROM finance_foundation_documents d JOIN finance_foundation_decisions d2 ON d2.document_id=d.id
        WHERE d.book_id=$1`,
              [book.bookId],
            ),
          ).toEqual([{ maker_subject_id: maker, actor_subject_id: checker }]);
        },
        true,
      ),
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );

  it(
    'activates a standard TZS manual book without attachments from a single confirmed package',
    () =>
      withNewCompany(
        async ({
          db,
          company,
          call,
          branchRead,
          checker,
          document,
          today,
          until,
        }) => {
          expect(await releasePreflight(db, company)).toMatchObject({
            status: 'BLOCKED',
            bookId: null,
            blockers: ['Approve and activate a primary operating book.'],
          });
          const [branch] = await db.query(
            "SELECT id FROM branches WHERE company_id=$1 AND code='HQ' AND status='active' AND deleted_at IS NULL",
            [company],
          );
          await db.query(
            `INSERT INTO company_regulatory_profiles(company_id,financial_year_start_month,levy_rate)
             VALUES($1,7,0) ON CONFLICT(company_id) DO UPDATE SET financial_year_start_month=7`,
            [company],
          );
          const book = await call(checker, 'setup/onboarding', {
            bookCode: 'PRIMARY',
            businessProfile: 'GENERAL_INSURER',
            preparerUserId: checker,
            singleUserReview: true,
            authorityReference: 'Company appointment',
            validUntil: until,
            approvalRole: 'INSURANCE_ADMIN',
            limits: { TZS: '25000000' },
          });
          const scope = {
            legalEntityId: book.legalEntityId,
            bookId: book.bookId,
          };
          const query = new URLSearchParams(scope).toString();
          const options = await call(checker, 'setup/standard?' + query);
          expect(options).toMatchObject({
            available: true,
            defaultYearEndMonth: 6,
          });
          const input = {
            yearEndMonth: options.defaultYearEndMonth,
            branchId: branch.id,
            opening: {
              mode: 'ZERO',
              reason:
                'The new company has zero opening balances in this fixture.',
            },
          };
          const preview = await call(checker, 'setup/standard/check', {
            scope,
            input,
          });
          expect(preview.issues).toEqual([]);
          expect(preview.products).toEqual([]);
          await db.query(
            'UPDATE company_regulatory_profiles SET financial_year_start_month=8 WHERE company_id=$1',
            [company],
          );
          await call(
            checker,
            'setup/standard/activate',
            { scope, input, confirmHash: preview.confirmHash },
            409,
          );
          await db.query(
            'UPDATE company_regulatory_profiles SET financial_year_start_month=7 WHERE company_id=$1',
            [company],
          );
          await call(
            checker,
            'setup/standard/activate',
            { scope, input, confirmHash: 'a'.repeat(64) },
            409,
          );
          const [{ count }] = await db.query(
            'SELECT count(*)::int AS count FROM finance_setup_versions WHERE book_id=$1',
            [book.bookId],
          );
          expect(count).toBe(0);
          const [category] = await db.query(
            "INSERT INTO insurance_categories(company_id,code,name) VALUES($1,'PROPERTY','Property') RETURNING id",
            [company],
          );
          await db.query(
            "INSERT INTO insurance_products(company_id,category_id,product_code,product_name,lifecycle_status) VALUES($1,$2,'PROP','Property','ACTIVE')",
            [company, category.id],
          );
          const active = await call(checker, 'setup/standard/activate', {
            scope,
            input,
            confirmHash: preview.confirmHash,
          });
          expect(active).toMatchObject({
            deployment: 'MANUAL',
            startsOn: today,
          });
          expect(
            await call(checker, 'setup/standard/activate', {
              scope,
              input,
              confirmHash: preview.confirmHash,
            }),
          ).toMatchObject({ id: active.id });
          expect(
            (await call(checker, 'setup/standard?' + query)).standardActive,
          ).toMatchObject({ id: active.id });
          const { readiness } = await call(checker, 'foundation/gl?' + query);
          expect(readiness.blockers).toEqual([]);
          expect(readiness.deployment.action).toBe('ENABLE');
          expect(readiness.deployment.evidence).toMatchObject({
            setupReview: { id: expect.any(String), hash: expect.any(String) },
          });
          expect(readiness.manualOnly).toBe(true);
          expect(readiness.missingNative).toContain('INVOICE');
          expect(
            (await call(checker, 'setup?' + query)).operating.readiness,
          ).toMatchObject({
            journals: { state: 'READY' },
            invoicing: { state: 'ACTION_REQUIRED' },
          });
          expect(await call(checker, 'manual-invoice/options')).toMatchObject({
            ready: false,
            message: expect.stringContaining('invoice posting rules'),
          });
          const reason = 'Approved manual voucher acceptance';
          const voucher = await call(checker, 'foundation/gl/vouchers', {
            scope,
            reason,
            input: {
              reference: 'STANDARD-VOUCHER-1',
              date: today,
              currency: 'TZS',
              description: reason,
              evidence: document,
              lines: [
                {
                  role: 'CASH',
                  debit: '100',
                  credit: '0',
                  dimensions: { BRANCH: branch.id, COST_CENTRE: 'FINANCE' },
                },
                {
                  role: 'SHARE_CAPITAL',
                  debit: '0',
                  credit: '100',
                  dimensions: { BRANCH: branch.id, COST_CENTRE: 'FINANCE' },
                },
              ],
            },
          });
          expect(voucher.id).toBeDefined();
          const posted = await call(
            checker,
            `foundation/operating-postings/${voucher.id}/approve`,
            {
              scope,
              reason,
              subjectHash: voucher.hash,
            },
          );
          expect(posted.journalId).toBeDefined();
          const [{ mode }] = await db.query(
            'SELECT mode FROM finance_foundation_journals WHERE id=$1 AND book_id=$2',
            [posted.journalId, book.bookId],
          );
          expect(mode).toBe('LIVE');
          const reader = db.createQueryRunner();
          try {
            const { inventory } = jest.requireActual(
              '../../../../scripts/finance-gl-inventory.cjs',
            );
            const report = await inventory(
              {
                query: async (sql: string, params?: unknown[]) => ({
                  rows: await reader.query(sql, params),
                }),
              },
              company,
            );
            expect(report.companies).toEqual([
              expect.objectContaining({
                id: company,
                historicalJournalTotals: [],
                reviewedOpening: expect.objectContaining({
                  date: today,
                  currency: 'TZS',
                }),
                ledgerControlTotals: expect.arrayContaining([
                  expect.objectContaining({
                    currency: 'TZS',
                    branch: branch.id,
                    journals: '1',
                    debit: '100.000000000000',
                    credit: '0.000000000000',
                  }),
                  expect.objectContaining({
                    currency: 'TZS',
                    branch: branch.id,
                    journals: '1',
                    debit: '0.000000000000',
                    credit: '100.000000000000',
                  }),
                ]),
              }),
            ]);
          } finally {
            await reader.release();
          }
          const [source] = await db.query(
            'SELECT source_type,source_id,source_event_id FROM finance_operating_postings WHERE book_id=$1 AND candidate_id=$2',
            [book.bookId, voucher.id],
          );
          await expect(
            db.query(
              `INSERT INTO finance_journal_entries(company_id,journal_no,journal_date,source_type,source_id,source_event_id,description,currency_code,entry_hash)
             VALUES($1,'DUPLICATE',$2,$3,$4,$5,'Duplicate posting','TZS',$6)`,
              [
                company,
                today,
                source.source_type,
                source.source_id,
                source.source_event_id,
                'a'.repeat(64),
              ],
            ),
          ).rejects.toMatchObject({
            code: '23505',
            constraint: 'finance_journal_source_ownership_pkey',
          });
          await expect(
            db.query(
              `INSERT INTO finance_journal_entries(company_id,journal_no,journal_date,source_type,source_id,source_event_id,description,currency_code,entry_hash)
               VALUES($1,'OUTDATED-WRITER',$2,'INVOICE',$3,$4,'Entry attempted through the previous writer','TZS',$5)`,
              [company, today, randomUUID(), randomUUID(), 'a'.repeat(64)],
            ),
          ).rejects.toMatchObject({ code: '23514' });
          const historical = await db.transaction(async (m) => {
            // Simulate a journal already present before the current posting period.
            await m.query(
              'ALTER TABLE finance_journal_entries DISABLE TRIGGER fin01_operating_guard',
            );
            const [entry] = await m.query(
              `INSERT INTO finance_journal_entries(company_id,journal_no,journal_date,source_type,source_id,source_event_id,description,currency_code,entry_hash)
               VALUES($1,'HISTORICAL',$2::date-1,'INVOICE',$3,$4,'Historical journal kept for audit','TZS',$5) RETURNING id`,
              [company, today, randomUUID(), randomUUID(), 'b'.repeat(64)],
            );
            const accounts = await m.query(
              `INSERT INTO finance_accounts(company_id,account_code,account_name,account_type)
               VALUES($1,'OLD-BANK','Historical bank','ASSET'),($1,'OLD-EQUITY','Historical equity','EQUITY') RETURNING id`,
              [company],
            );
            await m.query(
              `INSERT INTO finance_journal_lines(journal_entry_id,account_id,debit,credit,dimensions)
               VALUES($1,$2,'20.1250','0',$4),($1,$3,'0','20.1250',$4)`,
              [entry.id, accounts[0].id, accounts[1].id, { BRANCH: branch.id }],
            );
            await m.query('SET CONSTRAINTS ALL IMMEDIATE');
            await m.query(
              'ALTER TABLE finance_journal_entries ENABLE TRIGGER fin01_operating_guard',
            );
            return entry.id;
          });
          const archivePath = 'setup/operating/historical-journals';
          const archive = await call(checker, archivePath + '?' + query);
          expect(archive).toMatchObject({
            remaining: 1,
            archived: 0,
            requiresReview: 0,
            opening: { date: today },
          });
          const request = {
            scope,
            openingId: archive.opening.id,
            openingHash: archive.opening.hash,
            reason:
              'Preserve the historical journal with the reviewed opening balance.',
          };
          await call(
            checker,
            archivePath,
            { ...request, openingHash: 'f'.repeat(64) },
            409,
          );
          expect(await call(checker, archivePath, request)).toEqual({
            archivedThisBatch: 1,
            remaining: 0,
          });
          expect(await call(checker, archivePath, request)).toEqual({
            archivedThisBatch: 0,
            remaining: 0,
          });
          const [saved] = await db.query(
            'SELECT original_id,book_id,opening_id,journal FROM finance_historical_journal_archive WHERE original_id=$1',
            [historical],
          );
          expect(saved).toMatchObject({
            original_id: historical,
            book_id: book.bookId,
            opening_id: archive.opening.id,
            journal: {
              id: historical,
              lines: expect.arrayContaining([
                expect.objectContaining({ debit: '20.1250', credit: '0.0000' }),
                expect.objectContaining({ debit: '0.0000', credit: '20.1250' }),
              ]),
            },
          });
          const journalPath = 'journals/' + historical;
          const outsideBranch = randomUUID();
          expect(await branchRead(branch.id, journalPath)).toMatchObject({
            id: historical,
          });
          await branchRead(outsideBranch, journalPath, 404);
          expect(await branchRead(branch.id, 'journals?page=1')).toMatchObject({
            data: [expect.objectContaining({ id: historical })],
            meta: { totalItems: 1 },
          });
          expect(
            await branchRead(outsideBranch, 'journals?page=1'),
          ).toMatchObject({
            data: [],
            meta: { totalItems: 0 },
          });
          await branchRead(branch.id, 'reconciliation-batches?page=1', 403);
          expect(await releasePreflight(db, company)).toMatchObject({
            status: 'BLOCKED',
            bookId: book.bookId,
            fiscal: { accepted: 0, failed: 0 },
            blockers: expect.arrayContaining([
              'Approve the operating release for automated insurance, receivables and cash posting.',
              'Record a verified fiscal provider acknowledgement for this book after opening.',
            ]),
          });
          const [balance] = await db.query(
            "SELECT count(*)::int AS journals FROM finance_foundation_journals WHERE book_id=$1 AND mode='LIVE'",
            [book.bookId],
          );
          expect(balance.journals).toBe(1);
          await db.transaction(async (m) => {
            const migration = new PreserveJournalSourceOwnership1801600000000();
            await migration.down(m.queryRunner!);
            await migration.up(m.queryRunner!);
            expect(
              await m.query(
                `SELECT writer,historical_journal_id,candidate_id,posted_journal_id
               FROM finance_journal_source_trace WHERE company_id=$1 ORDER BY writer`,
                [company],
              ),
            ).toEqual([
              {
                writer: 'HISTORICAL',
                historical_journal_id: historical,
                candidate_id: null,
                posted_journal_id: null,
              },
              {
                writer: 'LEDGER',
                historical_journal_id: null,
                candidate_id: voucher.id,
                posted_journal_id: posted.journalId,
              },
            ]);
          });
        },
        true,
        false,
        false,
        true,
      ),
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );

  it(
    'completes insurer setup without attachments and posts approved premium cash',
    () =>
      withNewCompany(
        async (session) => {
          const { db, company, call, checker, customer, document } = session;
          const [members] = await db.query(
            "SELECT count(*)::int AS count FROM company_users WHERE company_id=$1 AND status='active'",
            [company],
          );
          expect(members.count).toBe(1);
          expect(await call(checker, 'setup/onboarding/members')).toMatchObject(
            {
              administratorId: checker,
              members: [],
            },
          );
          const book = await approveTestBook(session, {
            profile: 'INSURER',
            singleUserReview: true,
            usePremiumPostingTemplate: true,
            useGuidedPremiumContext: true,
            withoutAttachments: true,
          });
          expect(
            (await call(checker, 'setup?' + book.query)).viewerIdentity,
          ).toMatchObject({ singleUserReview: true });
          const { readiness } = await call(
            checker,
            'foundation/gl?' + book.query,
          );
          expect(readiness.blockers).toEqual([]);
          await book.post(checker, 'foundation/gl/deployments', {
            input: {
              action: 'ENABLE',
              releaseId: readiness.releaseId,
              previousSequence: null,
              evidence: document,
              excludedSources: Object.fromEntries(
                readiness.missingNative.map((source: string) => [
                  source,
                  'Outside the approved premium accounting test.',
                ]),
              ),
            },
          });
          expect(
            (await call(checker, 'setup?' + book.query)).operating.readiness,
          ).toMatchObject({
            premiumBilling: { state: 'READY' },
            collections: { state: 'READY' },
            collectionFunding: { state: 'ACTION_REQUIRED' },
          });
          await exerciseInsurerPremium({
            ...session,
            ...book,
            singleUserReview: true,
            feeInput: { ...book.feeInput, payment_term_code: 'DUE_NOW' },
            issue: {
              finance_dimensions: {
                COST_CENTRE: 'HQ',
                BRANCH: book.branches[0].id,
              },
            },
            paymentInput: {
              customer_id: customer,
              provider_code: 'MANUAL',
              payment_method: 'CASH',
              currency_code: 'TZS',
              amount: 100,
              payer_name: 'Customer One',
            },
            receiptInput: { allocation_amount: 100 },
          });
          expect(await releasePreflight(db, company)).toMatchObject({
            status: 'BLOCKED',
            bookId: book.scope.bookId,
            fiscal: { accepted: 0, failed: 0 },
            measurement: { posted: expect.any(Number) },
            blockers: expect.arrayContaining([
              'Record a verified fiscal provider acknowledgement for this book after opening.',
            ]),
          });
        },
        true,
        false,
        false,
        true,
      ),
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );

  it(
    'activates the guided premium ledger and posts its first approved collection',
    () =>
      withNewCompany(
        async (session) => {
          const { call, checker, customer, document, db } = session;
          const book = await approveTestBook(session, {
            profile: 'INSURER',
            singleUserReview: true,
            usePremiumPostingTemplate: true,
            useGuidedPremiumContext: true,
          });
          const { readiness } = await call(
            checker,
            'foundation/gl?' + book.query,
          );
          expect(readiness.blockers).toEqual([]);
          await book.post(checker, 'foundation/gl/deployments', {
            input: {
              action: 'ENABLE',
              releaseId: readiness.releaseId,
              previousSequence: null,
              evidence: document,
              excludedSources: Object.fromEntries(
                readiness.missingNative.map((source: string) => [
                  source,
                  'Outside the reviewed first premium billing and collection release.',
                ]),
              ),
            },
          });
          expect(await call(checker, 'setup?' + book.query)).toMatchObject({
            suggestedSetupPeriod: {
              effectiveFrom: session.today,
              effectiveTo: session.until,
            },
            operating: {
              readiness: {
                premiumBilling: { state: 'READY' },
                collections: { state: 'READY' },
                collectionFunding: {
                  state: 'ACTION_REQUIRED',
                  action: 'CASH_ACCOUNTS',
                },
                measurement: { state: 'ACTION_REQUIRED' },
              },
            },
          });
          const invoice = await call(checker, 'invoices', {
            ...book.feeInput,
            invoice_type: 'PREMIUM',
            payment_term_code: 'DUE_NOW',
            items: [
              {
                item_type: 'PREMIUM',
                item_name: 'Insured cover',
                quantity: 1,
                unit_amount: 100,
                total_amount: 100,
              },
            ],
          });
          expect(
            await call(checker, 'invoices/' + invoice.id + '/issue', {
              expected_state_version: invoice.state_version,
              idempotency_key: randomUUID(),
              finance_dimensions: {
                COST_CENTRE: 'HQ',
                BRANCH: book.branches[0].id,
              },
            }),
          ).toMatchObject({ accounting_status: 'MEMORANDUM_RECORDED' });
          const input = {
            customer_id: customer,
            provider_code: 'MANUAL',
            payment_method: 'CASH',
            currency_code: 'TZS',
            amount: 100,
            payer_name: 'Customer One',
            payment_reference: 'GUIDED-COLLECTION',
            idempotency_key: randomUUID(),
          };
          const collect = () =>
            call(checker, 'invoices/' + invoice.id + '/payments/manual', input);
          const [receipt, retry] = await Promise.all([collect(), collect()]);
          expect(retry.id).toBe(receipt.id);
          const pending = (
            await call(checker, 'foundation/operating-postings?' + book.query)
          ).find(
            (item: { candidateId: string }) =>
              item.candidateId === receipt.journal_candidate_id,
          );
          expect(
            pending.lines.map((line: { role: string }) => line.role),
          ).toEqual(['CASH', 'LRC']);
          const approved = await book.post(
            checker,
            'foundation/operating-postings/' + pending.candidateId + '/approve',
            {
              subjectHash: pending.hash,
            },
          );
          expect(
            await db.query(
              'SELECT count(*)::int AS count FROM finance_foundation_journals WHERE id=$1',
              [approved.journalId],
            ),
          ).toEqual([{ count: 1 }]);
        },
        true,
        false,
        false,
        true,
      ),
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );

  const cases = ['BROKER', 'INSURER'].flatMap((profile) => [
    {
      profile,
      assetsOnly: false,
      scenario:
        profile +
        ' prepares and independently approves the primary book, issues the first invoice, records its receipt and posts each exactly once',
    },
    {
      profile,
      assetsOnly: true,
      scenario:
        'FIN-05 ' +
        profile +
        ' operates the asset register and posts balanced lifecycle journals exactly once',
    },
  ]);
  it.each([
    ...cases,
    {
      profile: 'INSURER',
      assetsOnly: false,
      scenario:
        'FIN-10/11/12 insurance accounting, statutory documents and period controls',
    },
    {
      profile: 'BROKER',
      assetsOnly: false,
      scenario:
        'FIN-10/11/12 statutory book period freeze, close and independent reopening',
    },
    {
      profile: 'INSURER',
      assetsOnly: false,
      scenario:
        'FIN-08/09 budgets, spending controls and assurance across a live book',
    },
    {
      profile: 'BROKER',
      assetsOnly: false,
      scenario:
        'FIN-12 validates accrual recognition, amortization and FX before period close',
    },
    {
      profile: 'INSURER',
      assetsOnly: false,
      scenario:
        'FIN-07 generates, approves and distributes exact posted financial statements',
    },
    {
      profile: 'BROKER',
      assetsOnly: false,
      scenario:
        'FIN-03/04 reconciles foreign supplier and customer balances through revaluation and reversal',
    },
    {
      profile: 'BROKER',
      assetsOnly: false,
      scenario:
        'FIN-06 operates the cash desk, bank statements, payment channels and treasury',
    },
  ])(
    '$scenario',
    async ({ profile, assetsOnly, scenario }) => {
      const planningOnly = scenario.startsWith('FIN-08/09');
      const cyclesOnly = scenario.startsWith('FIN-10/11/12');
      const reportingOnly =
        scenario.startsWith('FIN-07') || planningOnly || cyclesOnly;
      const cashOnly = scenario.startsWith('FIN-06');
      const revaluationControls = scenario.startsWith('FIN-03/04');
      const insurer = profile === 'INSURER';
      await withNewCompany(
        async (session) => {
          const {
            db,
            app,
            call,
            branchRead,
            branchPost,
            reinsurance,
            reinsuranceRead,
            company,
            customer,
            maker,
            checker,
            deputy,
            poster,
            today,
            until,
            document,
          } = session;
          const {
            monthStart,
            since,
            scope,
            query,
            post,
            feeInput,
            tomorrow,
            branches,
            itDepartment,
            contextPin,
            opening,
          } = await approveTestBook(session, {
            profile,
            assetsOnly,
            cashOnly,
            cyclesOnly,
            planningOnly,
            reportingOnly,
          });
          const fields = await call(maker, 'document-dimensions/invoice');
          expect(
            fields.find((f: { code: string }) => f.code === 'COST_CENTRE')
              ?.options,
          ).toContainEqual({ value: 'HQ', label: 'Head office' });
          const reversal = await db.query(
            "SELECT finance_fin01_number((finance_fin01_primary($1)).id,'FINANCIAL_REVERSAL') reference",
            [company],
          );
          expect(reversal[0].reference).toMatch(
            new RegExp(
              '^[A-Z0-9]+-D' +
                FINANCE_DOCUMENT_TYPES.indexOf('FINANCIAL_REVERSAL') +
                today.slice(0, 4) +
                '-0001$',
            ),
          );
          const manualOptions = await call(maker, 'manual-invoice/options');
          expect(manualOptions).toMatchObject({
            ready: true,
            currency: 'TZS',
            scales: { TZS: expect.any(Number) },
          });
          expect(manualOptions.terms.length).toBeGreaterThan(0);
          expect(
            await call(maker, 'manual-invoice/customers?search=C1'),
          ).toEqual([{ id: customer, code: 'C1', label: 'Customer One' }]);
          expect(
            await call(maker, 'manual-invoice/customers?search=%25%25'),
          ).toEqual([]);
          const draft = await call(maker, 'invoices', feeInput);
          await expect(
            db.query('UPDATE invoices SET gross_amount=99.999 WHERE id=$1', [
              draft.id,
            ]),
          ).rejects.toMatchObject({ code: 'P0101' });
          const invoice = draft.id;
          const issue = {
            expected_state_version: draft.state_version,
            idempotency_key: 'first-invoice',
            finance_dimensions: { COST_CENTRE: 'HQ', BRANCH: branches[0].id },
          };
          await call(
            maker,
            'invoices/' + invoice + '/issue',
            { ...issue, finance_dimensions: { COST_CENTRE: 'UNAPPROVED' } },
            409,
          );
          expect(
            (
              await db.query('SELECT status FROM invoices WHERE id=$1', [
                invoice,
              ])
            )[0].status,
          ).toBe('DRAFT');
          const creditHeld = await call(
            maker,
            'invoices/' + invoice + '/issue',
            issue,
            409,
          );
          expect(JSON.stringify(creditHeld)).toMatch(
            /approve an effective receivables policy/i,
          );
          const initialArPolicy = await post(maker, 'customer-accounts', {
            input: {
              kind: 'POLICY',
              reference: 'Credit cutover policy',
              date: since,
              currency: 'TZS',
              requestKey: 'first-credit-policy',
              evidence: document,
              requireProfile: false,
              roles: {
                ar: 'AR',
                income: 'FEES',
                advance: 'ACCRUED',
                tax: 'TRADE_AP',
                bank: 'CRDB',
                allowance: 'PREPAID',
                expense: 'INTERNET',
                premiumCash: 'LRC',
              },
              lossRates: ['2', '5', '10', '25', '50'],
              reminderDays: [],
            },
          });
          await post(
            checker,
            'customer-accounts/' + initialArPolicy.id + '/approve',
            { reason: 'Approved credit migration rules' },
          );
          const [issued, issuedAgain] = await Promise.all([
            call(maker, 'invoices/' + invoice + '/issue', issue),
            call(maker, 'invoices/' + invoice + '/issue', issue),
          ]);
          expect(issuedAgain.journal_candidate_id).toBe(
            issued.journal_candidate_id,
          );
          expect(issued.status).toBe('ISSUED');
          expect(issued.accounting_status).toBe('AWAITING_APPROVAL');
          await call(
            maker,
            'invoices/' + invoice + '/issue',
            { ...issue, notes: 'Different instruction' },
            409,
          );
          expect(
            (await call(maker, 'invoices/' + invoice + '/issue', issue)).id,
          ).toBe(invoice);
          const paymentInput = {
            invoice_id: invoice,
            customer_id: customer,
            provider_code: 'MANUAL',
            payment_reference: 'FIRSTCOLLECTION',
            payment_method: 'CASH',
            currency_code: 'TZS',
            amount: 100,
            payer_name: 'Customer One',
            idempotency_key: 'first-payment',
          };
          const { invoice_id, ...paymentDetails } = paymentInput;
          await branchPost(
            branches[1].id,
            'invoices/' + invoice_id + '/payments/manual',
            paymentDetails,
            404,
            maker,
          );
          await branchPost(
            branches[1].id,
            'payment-transactions/manual',
            paymentInput,
            404,
            maker,
          );
          const [payment, paymentRetry] = await Promise.all([
            branchPost(
              branches[0].id,
              'payment-transactions/manual',
              paymentInput,
              undefined,
              maker,
            ),
            call(maker, 'payment-transactions/manual', paymentInput),
          ]);
          expect(paymentRetry.id).toBe(payment.id);
          const receiptInput = {
            payment_transaction_id: payment.id,
            invoice_id: invoice,
            allocation_amount: 100,
            idempotency_key: 'first-receipt',
          };
          await branchPost(
            branches[1].id,
            'receipts/post',
            receiptInput,
            404,
            maker,
          );
          const receipts = await Promise.all([
            branchPost(
              branches[0].id,
              'receipts/post',
              receiptInput,
              undefined,
              maker,
            ),
            call(maker, 'receipts/post', receiptInput),
          ]);
          expect(receipts[0].id).toBe(receipts[1].id);
          expect(receipts[0].accounting_status).toBe('AWAITING_APPROVAL');
          for (const [route, id] of [
            ['invoices', invoice],
            ['payment-transactions', payment.id],
            ['receipts', receipts[0].id],
          ]) {
            expect(
              await branchRead(branches[0].id, route + '/' + id),
            ).toMatchObject({ id });
            await branchRead(branches[1].id, route + '/' + id, 404);
            expect(
              await branchRead(branches[0].id, route + '?page=1'),
            ).toMatchObject({
              data: [expect.objectContaining({ id })],
              meta: { totalItems: 1 },
            });
            expect(
              await branchRead(branches[1].id, route + '?page=1'),
            ).toMatchObject({
              data: [],
              meta: { totalItems: 0 },
            });
          }
          expect(
            await db.query(
              'SELECT 1 FROM receipt_allocations WHERE receipt_id=$1 AND invoice_id=$2',
              [receipts[0].id, invoice],
            ),
          ).toHaveLength(1);
          const [settled] = await db.query(
            'SELECT balance_amount FROM invoices WHERE id=$1',
            [invoice],
          );
          expect(Number(settled.balance_amount)).toBe(0);
          const pending = await call(
            checker,
            'foundation/operating-postings?' + query,
          );
          expect(pending).toHaveLength(2);
          expect(
            pending.every((p: { lines: unknown[] }) => p.lines.length === 2),
          ).toBe(true);
          for (const p of pending) {
            const path =
                'foundation/operating-postings/' + p.candidateId + '/approve',
              input = { subjectHash: p.hash };
            await post(maker, path, input, 403);
            const firstVote = await post(deputy, path, input);
            expect(firstVote.remainingApprovals).toBe(1);
            expect((await post(deputy, path, input)).remainingApprovals).toBe(
              1,
            );
            const results = await Promise.all([
              post(checker, path, input),
              post(checker, path, input),
            ]);
            expect(results[0].journalId).toBe(results[1].journalId);
            await post(maker, path, input, 403);
          }
          const journals = await db.query(
            `SELECT p.source_type,j.financial_effects,count(l.line_key)::int lines,sum(l.transaction_debit)::float dr,sum(l.transaction_credit)::float cr
   FROM finance_operating_postings p JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.mode='LIVE' JOIN finance_foundation_lines l ON l.journal_id=j.id
   WHERE p.company_id=$1 GROUP BY p.source_type,j.id ORDER BY p.source_type`,
            [company],
          );
          const [counts] = await db.query(
            `SELECT (SELECT count(*)::int FROM invoices WHERE company_id=$1) AS invoices,
          (SELECT count(*)::int FROM receipts WHERE company_id=$1) AS receipts,(SELECT count(*)::int FROM payment_transactions WHERE company_id=$1) AS payments,
          (SELECT count(*)::int FROM finance_foundation_journals WHERE book_id=$2 AND mode='LIVE') AS live`,
            [company, scope.bookId],
          );
          expect(counts).toEqual({
            invoices: 1,
            receipts: 1,
            payments: 1,
            live: 2,
          });
          expect(journals).toEqual(
            ['INVOICE', 'RECEIPT'].map((source_type) => ({
              source_type,
              financial_effects: 1,
              lines: 2,
              dr: 100,
              cr: 100,
            })),
          );
          const postedLines = await db.query(
            `SELECT p.source_type, l.account_code, l.transaction_debit::float AS debit,
            l.transaction_credit::float AS credit, l.dimensions->>'COST_CENTRE' AS cost_centre
           FROM finance_operating_postings p
           JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.mode='LIVE'
           JOIN finance_foundation_lines l ON l.journal_id=j.id
           WHERE p.company_id=$1 ORDER BY p.source_type,l.account_code`,
            [company],
          );
          expect(postedLines).toEqual([
            {
              source_type: 'INVOICE',
              account_code: '1200',
              debit: 100,
              credit: 0,
              cost_centre: 'HQ',
            },
            {
              source_type: 'INVOICE',
              account_code: '4100',
              debit: 0,
              credit: 100,
              cost_centre: 'HQ',
            },
            {
              source_type: 'RECEIPT',
              account_code: '1100',
              debit: 100,
              credit: 0,
              cost_centre: 'HQ',
            },
            {
              source_type: 'RECEIPT',
              account_code: '1200',
              debit: 0,
              credit: 100,
              cost_centre: 'HQ',
            },
          ]);
          expect(
            await db.query(
              'SELECT 1 FROM finance_journal_entries WHERE company_id=$1',
              [company],
            ),
          ).toHaveLength(0);
          expect(
            (await call(maker, 'invoices/' + invoice + '/issue', issue))
              .accounting_status,
          ).toBe('POSTED');
          expect(
            (await call(maker, 'receipts/post', receiptInput))
              .accounting_status,
          ).toBe('POSTED');
          expect(
            await call(checker, 'foundation/operating-postings?' + query),
          ).toEqual([]);
          for (const type of [
            ...nativeComponents.map((c) => c.kind),
            ...Object.keys(reversalSources),
          ]) {
            await expect(
              readNativeMovement(db.manager, company, 'Africa/Dar_es_Salaam', {
                sourceType: type,
                sourceId: randomUUID(),
                sourceEventId: 'recovery-receipt:' + randomUUID(),
                description: 'Validate deployed source schema',
                currencyCode: 'TZS',
                lines: [],
              }),
            ).rejects.toThrow('matching effective source record');
          }
          if (assetsOnly || cashOnly || revaluationControls || reportingOnly) {
            const readiness = (await call(checker, 'foundation/gl?' + query))
              .readiness;
            expect(readiness.blockers).toEqual([]);
            await post(checker, 'foundation/gl/deployments', {
              input: {
                action: 'ENABLE',
                releaseId: readiness.releaseId,
                previousSequence: null,
                evidence: document,
                excludedSources: Object.fromEntries(
                  readiness.missingNative.map((k: string) => [
                    k,
                    "Outside this acceptance company's approved products.",
                  ]),
                ),
              },
            });
            if (cyclesOnly) {
              await exerciseCycles({
                reinsurance,
                reinsuranceRead,
                counterpartyReader: session.counterpartyReader,
                otherBranch: branches[1].id,
                post,
                call,
                db,
                company,
                scope,
                query,
                maker,
                checker,
                deputy,
                today,
                document,
                branch: branches[0].id,
                department: itDepartment.id,
                invoice,
                insurer,
                contextHash: contextPin.contextHash,
                feeInput,
              });
              if (insurer) {
                expect(await releasePreflight(db, company)).toMatchObject({
                  fiscal: { accepted: 0, failed: 0 },
                  blockers: expect.arrayContaining([
                    'Record a verified fiscal provider acknowledgement for this book after opening.',
                  ]),
                });
              }
              if (!insurer) await rehearseFinanceRestore(db);
              return;
            }
            if (planningOnly) {
              await exercisePlanning({
                browserJourney: session.browserJourney,
                auditor: session.auditor,
                otherBranch: branches[1].id,
                branchRead,
                branchPost,
                post,
                call,
                db,
                app,
                company,
                scope,
                query,
                maker,
                checker,
                deputy,
                poster,
                today,
                document,
                branch: branches[0].id,
                department: itDepartment.id,
              });
              return;
            }
            if (reportingOnly) {
              await exerciseFinancialReporting({
                contextPin,
                department: itDepartment.id,
                app,
                db,
                post,
                call,
                branchRead,
                maker,
                checker,
                deputy,
                scope,
                query,
                today,
                since,
                monthStart,
                tomorrow,
                document,
                branches,
                company,
              });
              expect(await releasePreflight(db, company)).toMatchObject({
                statementMapping: {
                  id: expect.any(String),
                  hash: expect.any(String),
                },
              });
              return;
            }
            if (revaluationControls) {
              await exerciseRevaluationControls({
                call,
                post,
                maker,
                checker,
                deputy,
                db,
                query,
                today,
                tomorrow,
                until,
                document,
                contextPin,
                feeInput,
                branches,
              });
              return;
            }
            if (cashOnly) {
              await exerciseCashBank({
                browserJourney: session.browserJourney,
                call,
                post,
                maker,
                checker,
                deputy,
                query,
                today,
                document,
                branch: branches[0].id,
                otherBranch: branches[1].id,
                db,
                company,
                bookId: scope.bookId,
                feeInput,
                customer,
                contextPin,
                until,
              });
              return;
            }
            await exerciseFixedAssets({
              call,
              post,
              maker,
              checker,
              deputy,
              scope,
              company,
              today,
              since,
              document,
              db,
              branch: branches[0].id,
              otherBranch: branches[1].id,
              department: itDepartment.id,
              insurer,
            });
            await verifySubledgerStatements(
              { db, call, post, maker, checker, query, since, today },
              'assets',
            );
            return;
          }
          const formalClose = scenario.startsWith('FIN-12 validates');
          await exerciseGeneralLedger({
            formalClose,
            since,
            monthStart,
            netOpening: insurer ? 150000 : 0,
            runDue: () => app.get(FinanceGlWorkflowsService).runDue(),
            post,
            call,
            query,
            maker,
            checker,
            deputy,
            today,
            until,
            document,
            branches,
            scope,
            contextPin,
            db,
            journal: app.get(FinanceJournalService),
            cededRecoveries: app.get(ReinsuranceRecoveryService),
            company,
            feeInput,
            paymentInput,
            receiptInput,
            invoiceId: invoice,
            receiptId: receipts[0].id,
            openingId: opening.id,
            openingHash: opening.subjectHash,
          });
          if (formalClose) return;
          await exerciseTradePayables({
            openingOnly: insurer,
            call,
            post,
            maker,
            checker,
            deputy,
            company,
            scope,
            today,
            document,
            db,
            branch: branches[0].id,
            department: itDepartment.id,
          });
          await exerciseCustomerAccounts({
            call,
            post,
            maker,
            checker,
            deputy,
            company,
            scope,
            today,
            document,
            db,
            branch: branches[0].id,
            department: itDepartment.id,
            insurer,
          });
          if (insurer)
            await exerciseInsurerPremium({
              document,
              call,
              post,
              maker,
              checker,
              deputy,
              company,
              scope,
              contextPin,
              today,
              feeInput,
              issue,
              query,
              db,
              paymentInput,
              receiptInput,
            });
          await verifySubledgerStatements(
            { db, call, post, maker, checker, query, since, today },
            'payables',
          );
          const [profileBefore] = await db.query(
            'SELECT address FROM companies WHERE id=$1',
            [company],
          );
          await session.updateProfile({
            address: { ...profileBefore.address, street: '2 Insurance Road' },
          });
          try {
            await expect(
              db.query('SELECT finance_fin01_primary($1)', [company]),
            ).rejects.toMatchObject({ code: 'P0101' });
            await call(maker, 'invoices', feeInput, 409);
          } finally {
            await session.updateProfile({ address: profileBefore.address });
          }
          const [liveBook] = await db.query(
            'SELECT book_id FROM finance_fin01_primary($1)',
            [company],
          );
          expect(liveBook.book_id).toBe(scope.bookId);
          const reader = db.createQueryRunner();
          try {
            const { inventory } = jest.requireActual(
              '../../../../scripts/finance-gl-inventory.cjs',
            );
            const report = await inventory({
              query: async (sql: string, params?: unknown[]) => ({
                rows: await reader.query(sql, params),
              }),
            });
            expect(
              report.companies.find((c: { id: string }) => c.id === company),
            ).toMatchObject({
              required: [],
              missingNativeRules: [],
              missingVoucherRules: [],
              deployment: 'ENABLE',
              closeCalendars: expect.arrayContaining([
                expect.objectContaining({ book_id: scope.bookId }),
              ]),
              accounting: { overlaps: 0 },
            });
            await expect(
              new FinanceLedgerPeriodAndBalances1799200000000().down(reader),
            ).rejects.toThrow(
              'Preserve adjustment, schedule and balance history',
            );
            await expect(
              new FinanceLedgerCompletion1799100000000().down(reader),
            ).rejects.toThrow('Preserve FIN-02 corrections');
            await expect(
              new FinanceGeneralLedgerWorkflows1799000000000().down(reader),
            ).rejects.toThrow('Preserve recorded FIN-02 history');
          } finally {
            await reader.release();
          }
        },
        insurer,
        planningOnly,
        cyclesOnly && insurer,
      );
    },
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );
});
