import { FinanceLedgerPeriodAndBalances1799200000000 } from '../../src/database/migrations/1799200000000-FinanceLedgerPeriodAndBalances';
import { FinanceLedgerCompletion1799100000000 } from '../../src/database/migrations/1799100000000-FinanceLedgerCompletion';
import { FinanceGeneralLedgerWorkflows1799000000000 } from '../../src/database/migrations/1799000000000-FinanceGeneralLedgerWorkflows';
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

describe('FIN-01 first company through first live journals', () => {
  it(
    'activates a standard TZS manual book from a single confirmed package',
    () =>
      withNewCompany(
        async ({ db, company, call, checker, document, today, until }) => {
          const [branch] = await db.query(
            "SELECT id FROM branches WHERE company_id=$1 AND code='HQ' AND status='active' AND deleted_at IS NULL",
            [company],
          );
          const [category] = await db.query(
            "INSERT INTO insurance_categories(company_id,code,name) VALUES($1,'PROPERTY','Property') RETURNING id",
            [company],
          );
          const [product] = await db.query(
            "INSERT INTO insurance_products(company_id,category_id,product_code,product_name,lifecycle_status) VALUES($1,$2,'PROP','Property','ACTIVE') RETURNING id",
            [company, category.id],
          );
          const [version] = await db.query(
            "INSERT INTO insurance_product_versions(company_id,product_id,version_number,status,product_name,business_line,effective_from,effective_to,definition_hash) VALUES($1,$2,1,'PUBLISHED','Property','GENERAL',$3,$4,$5) RETURNING id",
            [company, product.id, today, until, document.hash],
          );
          await db.query(
            'UPDATE insurance_products SET current_version_id=$1 WHERE id=$2',
            [version.id, product.id],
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
          expect(options.available).toBe(true);
          const input = {
            yearEndMonth: 12,
            branchId: branch.id,
            legalDocuments: Object.fromEntries(
              options.legalPurposes.map((purpose: string) => [
                purpose,
                document.id,
              ]),
            ),
            approvalDocument: document.id,
            openingDocument: document.id,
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
          expect(preview.products).toEqual([
            { code: 'PROP', name: 'Property' },
          ]);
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
        },
        true,
        false,
        false,
        true,
      ),
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );

  it(
    'allows one appointed insurer administrator to release a book and approve premium journals',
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
          const [payment, paymentRetry] = await Promise.all([
            call(maker, 'payment-transactions/manual', paymentInput),
            call(maker, 'payment-transactions/manual', paymentInput),
          ]);
          expect(paymentRetry.id).toBe(payment.id);
          const receiptInput = {
            payment_transaction_id: payment.id,
            invoice_id: invoice,
            allocation_amount: 100,
            idempotency_key: 'first-receipt',
          };
          const receipts = await Promise.all([
            call(maker, 'receipts/post', receiptInput),
            call(maker, 'receipts/post', receiptInput),
          ]);
          expect(receipts[0].id).toBe(receipts[1].id);
          expect(receipts[0].accounting_status).toBe('AWAITING_APPROVAL');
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
