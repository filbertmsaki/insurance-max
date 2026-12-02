import {
  exerciseDashboardCutoff,
  exerciseSignedCollections,
} from '../support/finance-dashboard-cutoff-and-collections';
import { withNewCompany } from '../support/finance-new-company-session';
import { approveTestBook } from '../support/finance-approved-book';
import {
  exerciseIntegrationRegressions,
  exerciseNativeBookCutoff,
} from '../support/finance-dashboard-integration-regressions';

describe('FIN-13 and FIN-14 portal workflows', () => {
  it(
    'approves mappings, records payroll once, reconciles missing and posted events, archives legacy history and scopes reports',
    async () => {
      await withNewCompany(async (s) => {
        const { call, maker, checker, deputy, document, today, db } = s;
        const book = await approveTestBook(s, {
          profile: 'BROKER',
          reportingOnly: true,
          includePriorMonth: true,
        });
        const { scope, post, query, branches } = book;
        const { readiness: ready } = await call(
          checker,
          'foundation/gl?' + query,
        );
        await post(checker, 'foundation/gl/deployments', {
          input: {
            action: 'ENABLE',
            releaseId: ready.releaseId,
            previousSequence: null,
            evidence: document,
            excludedSources: Object.fromEntries(
              ready.missingNative.map((v: string) => [
                v,
                'Outside this payroll test',
              ]),
            ),
          },
        });
        const submit = (
          user: string,
          path: string,
          input: unknown,
          status?: number,
        ) => post(user, 'integrations/' + path, { input }, status);
        const source = await submit(maker, 'sources', {
          code: 'HRMS',
          name: 'Payroll import',
          channel: 'IMPORT',
        });
        await submit(
          maker,
          'sources/' + source.id + '/decision',
          { action: 'APPROVE', reason: 'Independent review' },
          403,
        );
        await submit(checker, 'sources/' + source.id + '/decision', {
          action: 'APPROVE',
          reason: 'Reviewed source',
        });
        const rule = async (
          code: string,
          mapping: unknown[],
          effect = 'JOURNAL',
          starts = today,
        ) => {
          const r = await submit(maker, 'rules', {
            system: 'HRMS',
            code,
            starts,
            effect,
            mapping,
          });
          await submit(checker, 'rules/' + r.id + '/decision', {
            action: 'APPROVE',
            reason: 'Reviewed accounting effects',
          });
        };
        await rule(
          'PAYROLL_APPROVED',
          [
            { field: 'GROSS', role: 'INTERNET', side: 'DEBIT' },
            { field: 'NET', role: 'ACCRUED', side: 'CREDIT' },
            { field: 'TAX', role: 'TRADE_AP', side: 'CREDIT' },
          ],
          'JOURNAL',
          book.since,
        );
        await rule('PAYROLL_PAID', [
          { field: 'NET', role: 'ACCRUED', side: 'DEBIT' },
          { field: 'NET', role: 'CRDB', side: 'CREDIT' },
        ]);
        const row = {
          externalKey: 'RUN-1',
          code: 'PAYROLL_APPROVED',
          day: today,
          currency: 'TZS',
          description: 'Approved local payroll',
          amounts: { GROSS: '100', NET: '90', TAX: '10' },
          dimensions: { BRANCH: branches[0].id, COST_CENTRE: 'HQ' },
        };
        const batch = { system: 'HRMS', rows: [row], evidence: document };
        await submit(maker, 'expectations', {
          system: 'HRMS',
          rows: [{ ...row, amount: '100' }],
          evidence: document,
        });
        const recon = (system = 'HRMS', from = today, to = today) =>
          call(
            checker,
            'integrations/reconciliation?' +
              query +
              '&from=' +
              from +
              '&to=' +
              to +
              '&system=' +
              system +
              '&currency=TZS',
          );
        expect((await recon()).rows[0].status).toBe('MISSING');
        const [first, again] = await Promise.all([
          submit(maker, 'events', batch),
          submit(maker, 'events', batch),
        ]);
        expect(first).toMatchObject({
          state: 'COMPLETED',
          results: again.results,
        });
        expect((await recon()).rows[0].status).toBe('AWAITING_POSTING');
        const approve = async (key: string) => {
          const [r] = await db.query(
            'SELECT c.id,c.subject_hash hash FROM finance_exchange_events e JOIN finance_journal_candidates c ON c.id=e.candidate_id WHERE e.external_key=$1',
            [key],
          );
          const path = 'foundation/operating-postings/' + r.id + '/approve';
          await post(deputy, path, { subjectHash: r.hash });
          await post(checker, path, { subjectHash: r.hash });
        };
        await approve('RUN-1');
        expect((await recon()).exceptions).toBe(0);
        const conflict = await submit(maker, 'events', {
          ...batch,
          rows: [{ ...row, description: 'Changed source data' }],
        });
        expect(conflict).toMatchObject({ state: 'FAILED' });
        await submit(
          maker,
          'batches/' + conflict.id + '/replay',
          { reason: 'Reviewed the failed batch' },
          403,
        );
        expect(
          (
            await submit(checker, 'batches/' + conflict.id + '/replay', {
              reason: 'Retried conflicting source data',
            })
          ).state,
        ).toBe('FAILED');
        const pay = {
          ...row,
          externalKey: 'PAY-1',
          parentKey: 'RUN-1',
          code: 'PAYROLL_PAID',
          amounts: { NET: '90' },
        };
        expect(
          (await submit(maker, 'events', { ...batch, rows: [pay] })).state,
        ).toBe('COMPLETED');
        await approve('PAY-1');
        expect(
          (
            await submit(maker, 'events', {
              ...batch,
              rows: [{ ...pay, externalKey: 'PAY-2' }],
            })
          ).state,
        ).toBe('FAILED');
        await rule('OPEN_HISTORY', [], 'ARCHIVE', '2010-01-01');
        const h = {
          ...row,
          externalKey: 'OLD-1',
          day: '2018-03-01',
          code: 'OPEN_HISTORY',
          amounts: { TOTAL: '36' },
        };
        await submit(maker, 'expectations', {
          system: 'HRMS',
          rows: [{ ...h, amount: '36' }],
          evidence: document,
        });
        expect(
          (await submit(maker, 'events', { ...batch, rows: [h] })).state,
        ).toBe('COMPLETED');
        expect((await recon('HRMS', h.day, h.day)).rows[0].status).toBe(
          'ARCHIVED',
        );
        await submit(checker, 'sources/' + source.id + '/decision', {
          action: 'SUSPEND',
          reason: 'Paused new admission',
        });
        expect(
          (
            await submit(maker, 'events', {
              ...batch,
              rows: [{ ...row, externalKey: 'RUN-2' }],
            })
          ).state,
        ).toBe('FAILED');
        const dashboard =
          'financial-reporting/dashboard?' +
          query +
          '&from=' +
          today +
          '&to=' +
          today;
        const overview = await call(checker, dashboard);
        expect(
          overview.lines.some((l: { reference: string }) => l.reference),
        ).toBe(true);
        expect(
          overview.attention.alerts.some(
            (x: { kind: string }) => x.kind === 'Failed import',
          ),
        ).toBe(true);
        expect(
          (await s.branchRead(branches[0].id, dashboard)).attention
            .companyQueuesAvailable,
        ).toBe(false);
        await s.branchRead(
          branches[0].id,
          dashboard + '&branch=' + branches[1].id,
          403,
        );
        await recon('NATIVE');
        const cutoff = await exerciseDashboardCutoff(s, {
          post,
          query,
          branches,
        });
        await exerciseSignedCollections(s, { post, query, branches });
        const review = await exerciseIntegrationRegressions(
          s,
          book,
          source.id,
          conflict.id,
        );
        await exerciseNativeBookCutoff(
          s,
          book,
          cutoff.premiumId,
          cutoff.to,
          cutoff.after,
        );
        await s.browserJourney('finance-overview', [maker, checker], {
          ...cutoff,
          ...review,
          bookId: scope.bookId,
        });
      });
    },
    Number(process.env.FINANCE_TEST_ACCEPTANCE_TIMEOUT_MS ?? 720000),
  );
});
