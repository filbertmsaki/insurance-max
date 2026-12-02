import {
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthenticatedUser as User } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { DataAccessScopeService } from '../../../../shared/authorization/data-access-scope.service';
import {
  FinanceLedgerFoundationService,
  type FoundationActor,
} from '../../accounting/general-ledger/finance-ledger-foundation.service';
import {
  FinanceGlVoucherService,
  workflowBook,
} from '../../accounting/general-ledger/finance-gl-voucher.service';
import {
  bookChart,
  ownedEvidence,
  usesInsuranceMeasurement,
  type ActivePostingBook,
} from '../../accounting/general-ledger/finance-book-request';
import type { Evidence } from '../../accounting/general-ledger/finance-gl-program';
import { FinancePermissions as P } from '../../governance/finance-permissions/finance.permissions';
import type { FinanceBookSelection as Scope } from '../../foundation/finance-configuration/finance-scope.service';
import { financeConfigurationHash as hash } from '../../foundation/finance-configuration/finance-configuration.types';
import { Money, id } from '../../financial-reporting/report-validation';
import {
  amount,
  code,
  conflict,
  date,
  eventLines,
  invalid,
  label,
  nativeEventCodes,
  publicKey,
  rowDigest,
  ruleLines,
  verifyBatch,
  type EventBatch,
  type Expectation,
  type RuleLine,
} from './exchange-contract';
import { documentDimensionFields } from '../../foundation/finance-setup/finance-operating-dimensions';
import { ProviderWebhookService } from '../payment-providers/provider-webhook.service';
import { connector } from '../payment-providers/signed-collection-gateway';
import { reconcileExchange, claimIntake } from './exchange-reconciliation';
import { monitorHistory, type MonitorOptions } from './exchange-monitor';

type Ctx = { m: EntityManager; a: FoundationActor; b: ActivePostingBook };
const permissions = {
  READ: P.FOUNDATION_READ,
  PREPARE: P.FOUNDATION_PREPARE,
  REVIEW: P.FOUNDATION_REVIEW,
};
async function audit(c: Ctx, key: string, action: string, reason: string) {
  await c.m.query(
    'INSERT INTO finance_exchange_audit(book_id,record_id,action,actor,reason) VALUES($1,$2,$3,$4,$5)',
    [c.b.book_id, key, action, c.a.naturalPersonId, label(reason, 1000)],
  );
}
@Injectable()
export class ExchangeService {
  constructor(
    private readonly db: DataSource,
    private readonly ledger: FinanceLedgerFoundationService,
    private readonly access: DataAccessScopeService,
    private readonly vouchers: FinanceGlVoucherService,
    private readonly webhooks: ProviderWebhookService,
  ) {}
  private run<T>(
    u: User,
    s: Scope,
    cap: keyof typeof permissions,
    fn: (c: Ctx) => Promise<T>,
  ) {
    if (
      !s ||
      u?.scope !== 'company' ||
      !u.companyId ||
      u.userType === 'CUSTOMER'
    )
      throw new ForbiddenException('Select a company book.');
    const grant = this.access.resolve(u, permissions[cap]);
    if (grant.quotationPolicyDataScope !== 'COMPANY' || grant.ownRecordsOnly)
      throw new ForbiddenException(
        'Company-wide integration authority is required.',
      );
    return this.db.transaction(
      cap === 'READ' ? 'REPEATABLE READ' : 'READ COMMITTED',
      async (m) => {
        const a = await this.ledger.resolveIdentity(u, s, m);
        return this.ledger.withWorkflowAuthority(
          a,
          s,
          cap,
          'Finance integration ' + cap.toLowerCase(),
          async () =>
            fn({ m, a, b: await workflowBook(m, a, s, cap === 'READ') }),
          m,
        );
      },
    );
  }
  workspace(u: User, s: Scope & MonitorOptions) {
    return this.run(u, s, 'READ', async ({ m, b }) => ({
      dimensions: await documentDimensionFields(m, b.company_id, b.book_id),
      channels: (
        await m.query(
          'SELECT id,alias,purpose,state FROM finance_exchange_channels WHERE book_id=$1 ORDER BY purpose,alias',
          [b.book_id],
        )
      ).map((ch: { alias: string; purpose: string }) => {
        const conf = connector(ch.alias, b.company_id);
        return {
          ...ch,
          configured:
            !!conf &&
            (ch.purpose === 'PAYMENT' || !!conf.url?.startsWith('https://')),
        };
      }),
      evidence: await m.query(
        "SELECT d.id AS \"documentId\",v.id,v.sha256_hash hash,d.file_name label FROM document_versions v JOIN documents d ON d.id=v.document_id AND d.company_id=v.company_id WHERE v.company_id=$1 AND v.status='AVAILABLE' AND d.status='AVAILABLE' AND ((d.owner_type='COMPANY' AND d.owner_id=$1) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$2)) ORDER BY v.uploaded_at DESC",
        [b.company_id, b.book_id],
      ),
      sources: await m.query(
        'SELECT id,code,name,channel,state FROM finance_exchange_sources WHERE book_id=$1 ORDER BY code',
        [b.book_id],
      ),
      rules: await m.query(
        'SELECT r.id,s.code system,r.code,r.revision,r.starts::text,r.effect,r.mapping,r.state FROM finance_exchange_rules r JOIN finance_exchange_sources s ON s.id=r.source_id WHERE s.book_id=$1 ORDER BY s.code,r.code,r.starts DESC',
        [b.book_id],
      ),
      roles: (await bookChart(m, b)).roles.map((r) => ({
        code: r.code,
        label: r.accountCode ?? r.code,
        type: r.accountType,
      })),
      ...(await monitorHistory(m, b, s)),
      claims: await claimIntake(m, b),
      measurement: usesInsuranceMeasurement(b),
      currency: b.context.functionalCurrency,
    }));
  }
  channel(u: User, s: Scope, input: { alias: string; purpose: string }) {
    return this.run(u, s, 'PREPARE', async (c) => {
      const alias = code(input.alias),
        purpose = code(input.purpose);
      if (
        alias.length > 40 ||
        !['CRN', 'PAYMENT', 'FISCAL'].includes(purpose) ||
        c.b.book_role !== 'PRIMARY'
      )
        invalid('Select a primary book and supported connection purpose.');
      const [r] = await c.m.query(
        'INSERT INTO finance_exchange_channels(book_id,company_id,alias,purpose,maker) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id,state',
        [s.bookId, c.b.company_id, alias, purpose, c.a.naturalPersonId],
      );
      if (!r) conflict('This channel already exists.');
      await audit(c, r.id, 'CHANNEL_SUBMITTED', alias);
      return r;
    });
  }
  source(
    u: User,
    s: Scope,
    input: { code: string; name: string; channel: string; publicKey?: string },
  ) {
    return this.run(u, s, 'PREPARE', async (c) => {
      const system = code(input?.code);
      if (system === 'NATIVE' || !['SIGNED', 'IMPORT'].includes(input.channel))
        invalid('Choose an external source code and an intake channel.');
      const key =
        input.channel === 'SIGNED' ? publicKey(input.publicKey) : null;
      const [r] = await c.m.query(
        'INSERT INTO finance_exchange_sources(book_id,code,name,channel,public_key,maker) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id,state',
        [
          s.bookId,
          system,
          label(input.name),
          input.channel,
          key,
          c.a.naturalPersonId,
        ],
      );
      if (!r) conflict('This book already has that source code.');
      await audit(c, r.id, 'SOURCE_SUBMITTED', system);
      return r;
    });
  }
  rule(
    u: User,
    s: Scope,
    input: {
      system: string;
      code: string;
      starts: string;
      effect: string;
      mapping: RuleLine[];
    },
  ) {
    return this.run(u, s, 'PREPARE', async (c) => {
      const [source] = await c.m.query(
        "SELECT * FROM finance_exchange_sources WHERE book_id=$1 AND code=$2 AND state='ACTIVE' FOR UPDATE",
        [s.bookId, code(input?.system)],
      );
      if (!source) conflict('Activate the selected source first.');
      const event = code(input.code);
      if (
        nativeEventCodes.includes(event) ||
        !['ARCHIVE', 'JOURNAL'].includes(input.effect)
      )
        invalid('Select an external event and a supported accounting effect.');
      const lines = input.effect === 'JOURNAL' ? ruleLines(input.mapping) : [];
      if (
        event.startsWith('PAYROLL_') &&
        !['PAYROLL_APPROVED', 'PAYROLL_PAID'].includes(event)
      )
        invalid('Choose an approved payroll run or its payment.');
      if (event.startsWith('PAYROLL_') && input.effect !== 'JOURNAL')
        invalid('Payroll requires a journal rule.');
      const chart = await bookChart(c.m, c.b);
      const manual = c.b.context.allowedComponents.find(
        (x) =>
          x.origin === 'FIN02_GL' &&
          x.component === 'MANUAL' &&
          x.owner === 'FINANCE',
      );
      for (const l of lines) {
        if (
          !chart.roles.some((r) => r.code === l.role) ||
          !(
            l.side === 'DEBIT' ? manual?.debitRoles : manual?.creditRoles
          )?.includes(l.role)
        )
          invalid(
            'The approved book does not permit ' +
              l.role +
              ' on the ' +
              l.side.toLowerCase() +
              ' side.',
          );
      }
      if (
        event === 'PAYROLL_APPROVED' &&
        !lines.some(
          (l) =>
            l.field === 'NET' &&
            l.side === 'CREDIT' &&
            chart.roles.some(
              (r) => r.code === l.role && r.accountType === 'LIABILITY',
            ),
        )
      )
        invalid('Credit the NET amount to a payroll liability.');
      if (
        event === 'PAYROLL_APPROVED' &&
        !lines.some(
          (l) =>
            l.side === 'DEBIT' &&
            chart.roles.some(
              (r) => r.code === l.role && r.accountType === 'EXPENSE',
            ),
        )
      )
        invalid('A payroll accrual requires a payroll expense debit.');
      if (
        event === 'PAYROLL_PAID' &&
        (lines.length !== 2 ||
          lines.some((l) => l.field !== 'NET') ||
          !lines.some(
            (l) =>
              l.side === 'CREDIT' &&
              c.b.controls.paymentMethods.some(
                (p) =>
                  p.accountCode ===
                    chart.roles.find((r) => r.code === l.role)?.accountCode &&
                  p.direction !== 'INCOMING',
              ),
          ))
      )
        invalid(
          'Map NET to a liability debit and an approved outgoing cash account credit.',
        );
      const [r] = await c.m.query(
        `INSERT INTO finance_exchange_rules(source_id,code,revision,starts,effect,mapping,maker)
        SELECT $1,$2,coalesce(max(revision),0)+1,$3,$4,$5::jsonb,$6 FROM finance_exchange_rules WHERE source_id=$1 AND code=$2
        ON CONFLICT DO NOTHING RETURNING id,state,revision`,
        [
          source.id,
          event,
          date(input.starts),
          input.effect,
          JSON.stringify(lines),
          c.a.naturalPersonId,
        ],
      );
      if (!r) conflict('A rule for this event already starts on that date.');
      await audit(c, r.id, 'RULE_SUBMITTED', event);
      return r;
    });
  }
  decide(
    u: User,
    s: Scope,
    kind: 'source' | 'rule' | 'channel',
    key: string,
    action: string,
    reason: string,
  ) {
    return this.run(u, s, 'REVIEW', async (c) => {
      const table =
        kind === 'source'
          ? 'finance_exchange_sources'
          : kind === 'channel'
            ? 'finance_exchange_channels'
            : 'finance_exchange_rules';
      const ownership =
        kind !== 'rule'
          ? 'book_id=$2'
          : 'source_id IN(SELECT id FROM finance_exchange_sources WHERE book_id=$2)';
      const [r] = await c.m.query(
        'SELECT * FROM ' +
          table +
          ' WHERE id=$1 AND ' +
          ownership +
          ' FOR UPDATE',
        [id(key), s.bookId],
      );
      if (!r)
        throw new NotFoundException('Integration configuration unavailable.');
      if (r.maker === c.a.naturalPersonId)
        throw new ForbiddenException('An independent reviewer must decide.');
      const next =
        action === 'APPROVE' && r.state === 'PENDING'
          ? 'ACTIVE'
          : action === 'REJECT' && r.state === 'PENDING'
            ? 'REJECTED'
            : kind !== 'rule' && action === 'SUSPEND' && r.state === 'ACTIVE'
              ? 'SUSPENDED'
              : kind !== 'rule' &&
                  action === 'RESUME' &&
                  r.state === 'SUSPENDED'
                ? 'ACTIVE'
                : null;
      if (!next)
        conflict('Refresh the configuration before making this decision.');
      if (kind === 'channel' && next === 'ACTIVE') {
        const config = connector(r.alias, c.b.company_id);
        if (
          !config ||
          (r.purpose !== 'PAYMENT' && !config.url?.startsWith('https://'))
        )
          conflict(
            'Provision the company-bound connector secret and HTTPS endpoint before activation.',
          );
        if (
          (
            await c.m.query(
              "SELECT 1 FROM finance_exchange_channels WHERE company_id=$1 AND purpose=$2 AND state='ACTIVE' AND id<>$3",
              [c.b.company_id, r.purpose, r.id],
            )
          ).length
        )
          conflict('Suspend the current channel first.');
      }
      if (kind === 'rule' && next === 'ACTIVE') {
        const [used] = await c.m.query(
          'SELECT 1 FROM finance_exchange_events e JOIN finance_exchange_rules v ON v.id=e.rule_id WHERE e.source_id=$1 AND v.code=$2 AND e.day>=$3 LIMIT 1',
          [r.source_id, r.code, r.starts],
        );
        if (used)
          conflict(
            'Choose a start after the events already accepted under an earlier version.',
          );
      }
      await audit(c, r.id, kind.toUpperCase() + '_' + next, reason);
      await c.m.query(
        'UPDATE ' + table + ' SET state=$2,reviewer=$3 WHERE id=$1',
        [r.id, next, c.a.naturalPersonId],
      );
      return { id: r.id, state: next };
    });
  }
  private async process(c: Ctx, batch: EventBatch, sourceMaker: string) {
    const { m, b, a } = c;
    const [source] = await m.query(
      "SELECT * FROM finance_exchange_sources WHERE book_id=$1 AND code=$2 AND state<>'REJECTED' FOR UPDATE",
      [b.book_id, code(batch.system)],
    );
    if (!source) invalid('Register the source in this book first.');
    if (source.channel === 'SIGNED')
      verifyBatch(b.book_id, source.public_key, batch);
    await ownedEvidence(m, b, batch.evidence);
    const results: string[] = [];
    for (const row of batch.rows) {
      const external = label(row?.externalKey),
        event = code(row.code),
        day = date(row.day),
        currency = code(row.currency),
        scale = b.context.currencyScales[currency];
      if (!Number.isInteger(scale))
        invalid('Select a currency enabled for this book.');
      const digest = rowDigest(row);
      const [existing] = await m.query(
        'SELECT id,digest FROM finance_exchange_events WHERE source_id=$1 AND external_key=$2',
        [source.id, external],
      );
      if (existing) {
        if (existing.digest !== digest)
          conflict('Conflicting content for source event ' + external + '.');
        results.push(existing.id);
        continue;
      }
      if (source.state !== 'ACTIVE') conflict('This source is inactive.');
      const [rule] = await m.query(
        "SELECT * FROM finance_exchange_rules WHERE source_id=$1 AND code=$2 AND starts<=$3 AND state='ACTIVE' ORDER BY starts DESC LIMIT 1",
        [source.id, event, day],
      );
      if (!rule) conflict('No approved effective mapping for ' + event + '.');
      let candidate: string | null = null,
        parent: string | null = null,
        total: string;
      if (rule.effect === 'ARCHIVE') {
        const [opening] = await m.query(
          "SELECT min(d.payload->>'date') AS day FROM finance_foundation_documents d JOIN finance_foundation_decisions x ON x.document_id=d.id AND x.state='REVIEWED' WHERE d.book_id=$1 AND d.kind='OPENING' AND d.mode='LIVE'",
          [b.book_id],
        );
        if (!opening?.day || day >= opening.day)
          conflict(
            'Archive history only before the first certified opening. Use a posting rule for later transactions.',
          );
        total = amount(row.amounts?.TOTAL, scale).toFixed();
        if (new Money(total).lte(0))
          invalid('Supply a positive historical amount.');
      } else {
        const planned = eventLines(rule.mapping, row, scale);
        total = planned.total;
        if (event === 'PAYROLL_PAID') {
          const [run] = await m.query(
            `SELECT e.*,e.day::text run_day,r.mapping,j.accounting_date::text posted FROM finance_exchange_events e JOIN finance_exchange_rules r ON r.id=e.rule_id
            JOIN finance_foundation_journals j ON j.candidate_id=e.candidate_id AND j.mode='LIVE' AND j.kind='ORIGINAL'
            WHERE e.source_id=$1 AND e.external_key=$2 AND r.code='PAYROLL_APPROVED' AND NOT EXISTS(SELECT 1 FROM finance_operating_postings p JOIN finance_approval_requests a ON a.candidate_id=p.candidate_id WHERE p.book_id=j.book_id AND p.source_type='GL_REVERSAL' AND p.snapshot->>'originalJournalId'=j.id::text AND a.state='OPEN_INACTIVE' AND a.expires_at>now()) AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals v WHERE v.reversal_of=j.id AND v.mode='LIVE')`,
            [source.id, label(row.parentKey)],
          );
          if (
            !run ||
            run.currency !== currency ||
            run.run_day > day ||
            run.posted > day ||
            hash(run.payload.dimensions) !== hash(row.dimensions)
          )
            conflict(
              'Select the posted payroll run for this date, currency and dimensions.',
            );
          if (
            !rule.mapping.some(
              (l: RuleLine) =>
                l.side === 'DEBIT' &&
                l.role ===
                  run.mapping.find(
                    (x: RuleLine) => x.side === 'CREDIT' && x.field === 'NET',
                  )?.role,
            )
          )
            invalid(
              'The settlement must clear the original payroll liability role.',
            );
          const [used] = await m.query(
            `SELECT coalesce(sum(e.total),0)::text amount FROM finance_exchange_events e WHERE e.parent_id=$1 AND NOT EXISTS(SELECT 1 FROM finance_approval_requests r WHERE r.candidate_id=e.candidate_id AND r.state='REJECTED_INACTIVE') AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals j JOIN finance_foundation_journals v ON v.reversal_of=j.id AND v.mode='LIVE' WHERE j.candidate_id=e.candidate_id AND j.mode='LIVE')`,
            [run.id],
          );
          if (new Money(used.amount).plus(total).gt(run.payload.amounts.NET))
            conflict('This payment exceeds the unsettled net payroll.');
          parent = run.id;
        }
        const ref = 'INT-' + hash({ source: source.id, external }).slice(0, 32);
        const request = await this.vouchers.issue(
          m,
          a,
          b,
          'MANUAL',
          {
            reference: ref,
            description: label(row.description, 500),
            date: day,
            currency,
            evidence: batch.evidence,
            lines: planned.lines,
          },
          ref,
          {
            integrationMaker: sourceMaker,
            integrationSource: source.code,
            integrationKey: external,
            integrationRule: rule.id,
          },
        );
        candidate = request.id;
      }
      const [saved] = await m.query(
        'INSERT INTO finance_exchange_events(source_id,external_key,rule_id,day,currency,total,digest,payload,parent_id,candidate_id,imported_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
        [
          source.id,
          external,
          rule.id,
          day,
          currency,
          total,
          digest,
          row,
          parent,
          candidate,
          sourceMaker,
        ],
      );
      results.push(saved.id);
    }
    return results;
  }
  receive(u: User, s: Scope, input: EventBatch) {
    return this.run(u, s, 'PREPARE', (c) => this.batch(c, input));
  }
  replay(u: User, s: Scope, key: string, reason: string) {
    return this.run(u, s, 'REVIEW', async (c) => {
      const [old] = await c.m.query(
        'SELECT * FROM finance_exchange_batches WHERE book_id=$1 AND id=$2 FOR UPDATE',
        [s.bookId, id(key)],
      );
      if (!old || old.state !== 'FAILED') conflict('Select a failed batch.');
      if (old.maker === c.a.naturalPersonId)
        throw new ForbiddenException(
          'A separate reviewer must authorize replay.',
        );
      await audit(c, old.id, 'REPLAY_AUTHORIZED', reason);
      return this.batch(c, old.input, true, old.maker);
    });
  }
  private async batch(
    c: Ctx,
    input: EventBatch,
    retry = false,
    sourceMaker = c.a.naturalPersonId,
  ) {
    if (
      !input ||
      !Array.isArray(input.rows) ||
      !input.rows.length ||
      input.rows.length > 500
    )
      invalid('Import one to 500 rows per batch.');
    const digest = hash(input);
    const [prior] = await c.m.query(
      'SELECT id,state,results,error,attempts FROM finance_exchange_batches WHERE book_id=$1 AND digest=$2 FOR UPDATE',
      [c.b.book_id, digest],
    );
    if (prior && (!retry || prior.state === 'COMPLETED')) return prior;
    await c.m.query('SAVEPOINT exchange_intake');
    let results: string[] = [],
      error: string | null = null;
    try {
      results = await this.process(c, input, sourceMaker);
    } catch (e) {
      await c.m.query('ROLLBACK TO SAVEPOINT exchange_intake');
      if (!(e instanceof HttpException)) throw e;
      error = e.message;
    }
    await c.m.query('RELEASE SAVEPOINT exchange_intake');
    const [batch] = await c.m.query(
      `INSERT INTO finance_exchange_batches(book_id,digest,input,maker,state,error,results) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(book_id,digest) DO UPDATE SET state=excluded.state,error=excluded.error,results=excluded.results,attempts=finance_exchange_batches.attempts+1,updated_at=now() RETURNING id,state,error,attempts,results`,
      [
        c.b.book_id,
        digest,
        input,
        c.a.naturalPersonId,
        error ? 'FAILED' : 'COMPLETED',
        error,
        JSON.stringify(results),
      ],
    );
    await audit(
      c,
      batch.id,
      batch.state,
      error ?? 'Accepted ' + results.length + ' source events',
    );
    return batch;
  }
  expected(
    u: User,
    s: Scope,
    input: { system: string; rows: Expectation[]; evidence: Evidence },
  ) {
    return this.run(u, s, 'PREPARE', async (c) => {
      if (
        !Array.isArray(input?.rows) ||
        !input.rows.length ||
        input.rows.length > 1000
      )
        invalid('Import one to 1,000 independent source records.');
      const system = code(input.system);
      if (
        system !== 'NATIVE' &&
        !(
          await c.m.query(
            'SELECT 1 FROM finance_exchange_sources WHERE book_id=$1 AND code=$2',
            [s.bookId, system],
          )
        ).length
      )
        invalid('Select a registered source.');
      await ownedEvidence(c.m, c.b, input.evidence);
      for (const r of input.rows) {
        const currency = code(r.currency),
          scale = c.b.context.currencyScales[currency];
        if (!Number.isInteger(scale)) invalid('Unknown control currency.');
        const values = [
          s.bookId,
          system,
          label(r.externalKey),
          code(r.code),
          date(r.day),
          currency,
          amount(r.amount, scale).toFixed(),
          input.evidence,
          c.a.naturalPersonId,
        ];
        const [inserted] = await c.m.query(
          'INSERT INTO finance_exchange_expected(book_id,system,external_key,code,day,currency,amount,evidence,imported_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING external_key',
          values,
        );
        if (
          !inserted &&
          !(
            await c.m.query(
              'SELECT 1 FROM finance_exchange_expected WHERE book_id=$1 AND system=$2 AND external_key=$3 AND code=$4 AND day=$5 AND currency=$6 AND amount=$7',
              values.slice(0, 7),
            )
          ).length
        )
          conflict('Conflicting source control for ' + r.externalKey + '.');
      }
      return { count: input.rows.length };
    });
  }
  replayCollection(u: User, s: Scope, key: string, reason: string) {
    return this.run(u, s, 'REVIEW', async (c) => {
      if (c.b.book_role !== 'PRIMARY')
        invalid('Select the primary cash collection book.');
      await audit(c, id(key), 'COLLECTION_REPLAY_AUTHORIZED', reason);
      return this.webhooks.replay(c.m, c.b.company_id, key);
    });
  }
  reconciliation(
    u: User,
    s: Scope,
    from: string,
    to: string,
    system: string,
    currency: string,
  ) {
    return this.run(u, s, 'READ', (c) =>
      reconcileExchange(
        c.m,
        c.b,
        date(from),
        date(to),
        code(system),
        code(currency),
      ),
    );
  }
}
