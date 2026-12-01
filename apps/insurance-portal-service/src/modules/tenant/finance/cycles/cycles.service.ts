import { randomUUID } from 'node:crypto';
import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import {
  CYCLE_ACTIONS,
  CYCLE_MODULES,
  cycleArea,
  type CycleKind,
  type CycleArea,
} from '@insurance-max/contracts';
import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import { DecimalUtil } from '../../../shared/finance/decimal.util';
import {
  FinanceLedgerFoundationService,
  type FoundationActor,
} from '../accounting/general-ledger/finance-ledger-foundation.service';
import {
  FinanceGlVoucherService,
  workflowBook,
} from '../accounting/general-ledger/finance-gl-voucher.service';
import {
  activePostingBook,
  bookChart,
  ownedEvidence,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import type { FinanceBookSelection } from '../foundation/finance-configuration/finance-scope.service';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import { FinanceCommandService } from '../receivables/payment-transactions/finance-command.service';
import { insurancePlan, incomingPaymentMethods } from './insurance-accounting';
import { statutoryPlan, publishTaxRule } from './statutory';
import { closePlan, inspectPeriod, applyFence } from './period-closing';
import { FiscalDeliveryService } from './fiscal-delivery';
import { cycleRegisters } from './cycle-registers';
import {
  choice,
  date,
  event,
  no,
  stale,
  uid,
  word,
  type CycleInput,
  type CycleDoc,
  type Fields,
  type Work,
  type Plan,
} from './cycle-types';

type Scope = FinanceBookSelection;
type User = AuthenticatedUser;
type Context = { m: EntityManager; a: FoundationActor; b: ActivePostingBook };
const kinds = Object.keys(CYCLE_ACTIONS) as CycleKind[];
const capabilities = {
  READ: P.FOUNDATION_READ,
  PREPARE: P.FOUNDATION_PREPARE,
  REVIEW: P.FOUNDATION_REVIEW,
  RELEASE: P.FOUNDATION_RELEASE,
};
function work(ctx: Context, id: string, v: CycleInput): Work {
  const scale = ctx.b.context.currencyScales[v.currency];
  if (!Number.isInteger(scale)) no('Select a currency enabled for this book.');
  return { ...ctx, id, v, f: v.fields, scale };
}
async function document(
  m: EntityManager,
  book: string,
  id: string,
): Promise<CycleDoc> {
  const [d] = await m.query(
    'SELECT *,day::text FROM finance_cycle_documents WHERE book_id=$1 AND id=$2 FOR UPDATE',
    [book, uid(id, 'document')],
  );
  if (!d) throw new NotFoundException('Finance document unavailable.');
  return d;
}

@Injectable()
export class CyclesService {
  constructor(
    private readonly db: DataSource,
    private readonly ledger: FinanceLedgerFoundationService,
    private readonly access: DataAccessScopeService,
    private readonly voucher: FinanceGlVoucherService,
    private readonly commands: FinanceCommandService,
    private readonly fiscal: FiscalDeliveryService,
  ) {}
  private run<T>(
    u: User,
    s: Scope,
    cap: keyof typeof capabilities,
    reason: string,
    fn: (ctx: Context) => Promise<T>,
  ) {
    if (
      !s ||
      u.scope !== 'company' ||
      !u.companyId ||
      u.userType === 'CUSTOMER'
    )
      throw new ForbiddenException('Select a company finance book.');
    const grant = this.access.resolve(u, capabilities[cap]);
    if (grant.quotationPolicyDataScope !== 'COMPANY' || grant.ownRecordsOnly)
      throw new ForbiddenException(
        'Company-wide finance authority is required.',
      );
    return this.db.transaction(
      cap === 'READ' ? 'REPEATABLE READ' : 'READ COMMITTED',
      async (m) => {
        const a = await this.ledger.resolveIdentity(u, s, m);
        return this.ledger.withWorkflowAuthority(
          a,
          s,
          cap,
          reason,
          async () =>
            fn({ m, a, b: await workflowBook(m, a, s, cap === 'READ') }),
          m,
        );
      },
    );
  }
  private async plan(w: Work): Promise<Plan> {
    await ownedEvidence(w.m, w.b, w.v.evidence);
    const area = cycleArea(w.v.kind);
    const requiresPeriod = ![
      'ACCOUNT_POLICY',
      'PARTNER_AGREEMENT',
      'MEASUREMENT_PLAN',
      'TAX_RULE',
      'TAX_GROUP',
      'EXEMPTION',
      'CALENDAR',
      'SUBLEDGER',
      'UNFREEZE',
      'CLOSE',
      'REOPEN',
      'TAX_RETURN',
      'CERTIFICATE',
    ].includes(w.v.kind);
    if (requiresPeriod) {
      const [open] = await w.m.query(
        "SELECT id FROM finance_foundation_periods WHERE book_id=$1 AND mode='LIVE' AND period_kind='REGULAR' AND state='OPEN' AND starts_on<=$2 AND ends_before>$2 FOR SHARE",
        [w.b.book_id, w.v.day],
      );
      if (!open) stale('Choose an open regular accounting period.');
      await w.m.query('SELECT finance_cycle_assert_open($1,$2,$3,$4)', [
        w.b.book_id,
        w.v.day,
        area === 'statutory' ? 'TAX' : area === 'insurance' ? 'IFRS17' : 'GL',
        { financeCycleKind: w.v.kind },
      ]);
    }
    const p = await (area === 'insurance'
      ? insurancePlan(w)
      : area === 'statutory'
        ? statutoryPlan(w)
        : closePlan(w, this.ledger));
    if (!p) return no('Select a supported operation.');
    // SQL drivers return timestamps as Date instances. Freeze their JSON representation for review and replay.
    return { ...p, data: JSON.parse(JSON.stringify(p.data)) };
  }
  workspace(u: User, s: Scope, area: CycleArea) {
    return this.run(
      u,
      s,
      'READ',
      'View finance workspace',
      async ({ m, b }) => {
        choice(area, Object.keys(CYCLE_MODULES), 'module');
        const documents = await m.query(
          `SELECT d.id,d.kind,d.reference,d.day::text,d.currency,d.amount::text,d.financial,d.state,d.data,d.maker,d.checker,d.candidate_id,d.journal_id,d.digest,
      f.state delivery,f.mode channel,f.verification_code,f.last_error,c.subject_hash AS candidate_hash
      FROM finance_cycle_documents d LEFT JOIN finance_fiscal_deliveries f ON f.id=d.id LEFT JOIN finance_journal_candidates c ON c.id=d.candidate_id
      WHERE d.book_id=$1 AND d.kind=ANY($2) ORDER BY d.day DESC,d.created_at DESC`,
          [b.book_id, kinds.filter((k) => cycleArea(k) === area)],
        );
        const periods = await m.query(
          "SELECT p.id,p.period_code label,p.starts_on::text start,(p.ends_before-1)::text finish,p.state,p.revision,CASE WHEN p.state='OPEN' THEN 'OPEN' WHEN EXISTS(SELECT 1 FROM finance_close_decisions d WHERE d.period_id=p.id AND d.target='CLOSED' AND d.revision=p.revision-1) THEN 'CERTIFIED' ELSE 'POSTING_HOLD' END AS certification FROM finance_foundation_periods p WHERE p.book_id=$1 AND p.mode='LIVE' AND p.period_kind='REGULAR' ORDER BY p.starts_on DESC",
          [b.book_id],
        );
        const evidence = await m.query(
          `SELECT v.id,d.id "documentId",d.title,v.sha256_hash hash FROM document_versions v JOIN documents d ON d.id=v.document_id AND d.company_id=v.company_id
      WHERE d.company_id=$1 AND d.status='AVAILABLE' AND v.status='AVAILABLE' AND ((d.owner_type='COMPANY' AND d.owner_id=$1) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$2)) ORDER BY d.title`,
          [b.company_id, b.book_id],
        );
        const origins = await m.query(
          "SELECT id,kind,reference label,data->>'bank' bank FROM finance_cycle_documents WHERE book_id=$1 AND (state='POSTED' OR state='APPROVED' AND NOT financial) ORDER BY day DESC,reference",
          [b.book_id],
        );
        const banks = await m.query(
          "SELECT id,code label,currency,branch,account_code FROM finance_cb_accounts WHERE book_id=$1 AND active AND kind IN ('BANK','WALLET') ORDER BY code",
          [b.book_id],
        );
        const staff = await m.query(
          "SELECT u.id,u.email label FROM company_users cu JOIN users u ON u.id=cu.user_id WHERE cu.company_id=$1 AND cu.status='active' AND u.status='active' AND u.deleted_at IS NULL ORDER BY u.email",
          [b.company_id],
        );
        const invoices =
          area === 'closing'
            ? []
            : await m.query(
                "SELECT id,invoice_no label FROM invoices WHERE company_id=$1 AND status IN ('ISSUED','PARTIALLY_PAID','PAID') ORDER BY invoice_no",
                [b.company_id],
              );
        const policies =
          area === 'statutory'
            ? await m.query(
                'SELECT p.id,p.policy_no label FROM policies p JOIN policy_versions v ON v.company_id=p.company_id AND v.policy_id=p.id AND v.version_number=1 WHERE p.company_id=$1 AND v.regulatory_reference IS NOT NULL ORDER BY p.policy_no',
                [b.company_id],
              )
            : [];
        const counterparties =
          area !== 'insurance'
            ? []
            : await m.query(
                `SELECT c.id,c.name label,c.company_type AS type FROM companies c WHERE c.id<>$1 AND c.deleted_at IS NULL AND (EXISTS(SELECT 1 FROM insurance_company_partners p WHERE p.insurer_company_id=$1 AND p.intermediary_company_id=c.id AND p.deleted_at IS NULL)
          OR EXISTS(SELECT 1 FROM reinsurance_premium_accounts a WHERE (a.company_id=$1 AND a.participant_company_id=c.id) OR (a.participant_company_id=$1 AND a.company_id=c.id))
          OR EXISTS(SELECT 1 FROM reinsurance_claim_recoveries r WHERE r.company_id=$1 AND r.participant_company_id=c.id)) ORDER BY c.name,c.id`,
                [b.company_id],
              );
        const deposits =
          area !== 'insurance'
            ? []
            : await m.query(
                `SELECT l.id,concat(l.day,' · ',l.reference,' · ',l.amount) label,s.account_id bank FROM finance_cb_statement_lines l JOIN finance_cb_statements s ON s.id=l.statement_id JOIN finance_cb_accounts a ON a.id=s.account_id WHERE a.book_id=$1 AND s.withdrawn_id IS NULL AND s.signoff_id IS NULL AND l.amount>0 AND NOT EXISTS(SELECT 1 FROM finance_cb_matches x WHERE x.line_id=l.id) ORDER BY l.day DESC,l.ordinal`,
                [b.book_id],
              );
        const [calendar] = await m.query(
          'SELECT (statement_timestamp() AT TIME ZONE $1)::date::text today',
          [b.timezone],
        );
        return {
          today: calendar.today,
          registers: await cycleRegisters(m, b.book_id, area),
          invoices,
          policies,
          deposits,
          incomingMethods:
            area === 'insurance' ? incomingPaymentMethods(b) : [],
          currency: b.context.functionalCurrency,
          currencies: Object.keys(b.context.currencyScales),
          documents,
          periods,
          evidence,
          banks,
          counterparties,
          staff,
          origins,
          dimensions: await documentDimensionFields(m, b.company_id, b.book_id),
          roles: (await bookChart(m, b)).roles,
        };
      },
    );
  }
  checks(u: User, s: Scope, id: string) {
    return this.run(u, s, 'READ', 'Inspect period evidence', (ctx) =>
      inspectPeriod({ ...ctx, f: { period: uid(id, 'period') } }, this.ledger),
    );
  }
  history(u: User, s: Scope, id: string) {
    return this.run(
      u,
      s,
      'READ',
      'Inspect finance decision trail',
      async ({ m, b }) => {
        const [row] = await m.query(
          'SELECT *,day::text FROM finance_cycle_documents WHERE book_id=$1 AND id=$2',
          [b.book_id, id],
        );
        if (!row) throw new NotFoundException();
        const carry =
          row.kind === 'CLOSE' && row.data.yearEnd
            ? await m.query(
                "SELECT c.starts::text,c.account_code,c.balance::text,p.state='CLOSED' AND p.revision=d.revision+1 AS current FROM finance_cycle_year_balances c JOIN finance_close_decisions d ON d.id=c.close_id JOIN finance_foundation_periods p ON p.id=d.period_id WHERE c.close_id=$1 AND c.book_id=$2 ORDER BY c.account_code",
                [id, b.book_id],
              )
            : [];
        return {
          document: row,
          carry,
          events: await m.query(
            'SELECT action,actor,details,recorded_at FROM finance_cycle_events WHERE document_id=$1 AND book_id=$2 ORDER BY sequence',
            [id, b.book_id],
          ),
        };
      },
    );
  }
  create(u: User, s: Scope, input: Fields) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare finance document',
      async (ctx) => {
        if (
          !input?.fields ||
          typeof input.fields !== 'object' ||
          Array.isArray(input.fields)
        )
          no('Provide operation details.');
        const kind = choice(input.kind, kinds, 'operation'),
          reference = word(input.reference, 'reference', 90);
        const v: CycleInput = {
          kind,
          reference,
          day: date(input.day),
          currency: word(input.currency, 'currency', 3).toUpperCase(),
          evidence: input.evidence,
          dimensions: input.dimensions ?? {},
          fields: input.fields,
        };
        const [old] = await ctx.m.query(
          'SELECT id,state,input FROM finance_cycle_documents WHERE book_id=$1 AND kind=$2 AND reference=$3',
          [ctx.b.book_id, kind, reference],
        );
        if (old) {
          if (hash(old.input) !== hash(v))
            stale('This reference already identifies different details.');
          return { id: old.id, state: old.state };
        }
        const w = work(ctx, randomUUID(), v),
          p = await this.plan(w),
          digest = hash({ v, p });
        const [d] = await w.m.query(
          `INSERT INTO finance_cycle_documents(id,book_id,company_id,kind,reference,day,currency,amount,input,data,digest,maker,maker_user,financial)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id,state`,
          [
            w.id,
            w.b.book_id,
            w.b.company_id,
            kind,
            reference,
            v.day,
            v.currency,
            p.amount,
            v,
            p.data,
            digest,
            w.a.naturalPersonId,
            u.id,
            p.lines.length > 0,
          ],
        );
        await event(w, 'SUBMITTED', { digest });
        return d;
      },
    );
  }
  review(
    u: User,
    s: Scope,
    id: string,
    action: string,
    reason: string,
    release = false,
  ) {
    return this.run(
      u,
      s,
      release ? 'RELEASE' : action === 'WITHDRAW' ? 'PREPARE' : 'REVIEW',
      'Decide finance document',
      async (ctx) => {
        const d = await document(ctx.m, ctx.b.book_id, id),
          w = work(ctx, id, d.input);
        choice(action, ['APPROVE', 'REJECT', 'WITHDRAW'], 'decision');
        if (
          action === 'WITHDRAW'
            ? d.maker !== w.a.naturalPersonId
            : d.maker === w.a.naturalPersonId
        )
          throw new ForbiddenException(
            'This decision requires the authorized independent person or the original maker for withdrawal.',
          );
        if (
          release !==
          (['CLOSE', 'REOPEN', 'UNFREEZE'].includes(d.kind) &&
            action === 'APPROVE')
        )
          no('Use the correct review or period release operation.');
        const state =
          action === 'APPROVE'
            ? 'APPROVED'
            : action === 'REJECT'
              ? 'REJECTED'
              : 'WITHDRAWN';
        if (d.state === state) return { id, state };
        if (d.state !== 'PENDING') {
          if (
            action !== 'WITHDRAW' ||
            !d.financial ||
            !['APPROVED', 'AWAITING_GL'].includes(d.state)
          )
            stale('This request has already been decided.');
          if (d.candidate_id) {
            const [vote] = await w.m.query(
              'SELECT state FROM finance_approval_requests WHERE candidate_id=$1 ORDER BY expires_at DESC,id DESC LIMIT 1 FOR SHARE',
              [d.candidate_id],
            );
            if (vote?.state !== 'REJECTED_INACTIVE')
              stale(
                'Obtain a final GL rejection before withdrawing the source.',
              );
          }
        }
        const note = word(reason, 'decision reason', 800);
        if (action === 'APPROVE') {
          const p = await this.plan(w);
          if (hash({ v: d.input, p }) !== d.digest)
            stale(
              'Source evidence changed. Withdraw and prepare a new request.',
            );
          if (d.kind === 'TAX_RULE') await publishTaxRule(w, d);
          if (d.kind === 'FISCAL_DOCUMENT') {
            const payload = {
              reference: d.reference,
              currency: d.currency,
              date: d.day,
              invoice: d.data.invoice,
              lines: d.data.lines,
            };
            await w.m.query(
              "INSERT INTO finance_fiscal_deliveries(id,company_id,mode,payload,digest,state) VALUES($1,$2,$3,$4,$5,'QUEUED')",
              [id, d.company_id, d.data.mode, payload, hash(payload)],
            );
          }
        }
        await w.m.query(
          'UPDATE finance_cycle_documents SET state=$2,checker=$3,decided_at=statement_timestamp() WHERE id=$1',
          [id, state, action === 'WITHDRAW' ? null : w.a.naturalPersonId],
        );
        if (action === 'APPROVE' && release && d.kind !== 'UNFREEZE')
          await applyFence(w, this.ledger, d.data);
        await event(w, state, { reason: note });
        return { id, state };
      },
    );
  }
  post(u: User, s: Scope, id: string) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Submit approved document to the general ledger',
      async (ctx) => {
        const d = await document(ctx.m, ctx.b.book_id, id),
          w = work(ctx, id, d.input);
        if (d.candidate_id) {
          const [candidate] = await w.m.query(
            'SELECT id, subject_hash AS hash FROM finance_journal_candidates WHERE id=$1',
            [d.candidate_id],
          );
          return {
            id,
            state: d.state,
            candidate,
            candidateId: d.candidate_id,
            journalId: d.journal_id,
          };
        }
        if (
          d.state !== 'APPROVED' ||
          !d.financial ||
          d.maker !== w.a.naturalPersonId
        )
          stale(
            'The original preparer must submit an independently approved financial document.',
          );
        const p = await this.plan(w);
        if (hash({ v: d.input, p }) !== d.digest)
          stale('Source evidence changed before posting.');
        const candidate = await this.voucher.issue(
          w.m,
          w.a,
          w.b,
          'MANUAL',
          {
            reference: d.reference,
            date: d.day,
            currency: d.currency,
            description: CYCLE_ACTIONS[d.kind],
            evidence: d.input.evidence,
            lines: p.lines,
          },
          d.id,
          { financeCycleId: id, financeCycleKind: d.kind },
        );
        await w.m.query(
          "UPDATE finance_cycle_documents SET state='AWAITING_GL',candidate_id=$2 WHERE id=$1",
          [id, candidate.id],
        );
        await event(w, 'SUBMITTED_TO_GL', { candidate: candidate.id });
        return {
          id,
          state: 'AWAITING_GL',
          candidate,
          candidateId: candidate.id,
          journalId: null,
        };
      },
    );
  }
  filing(u: User, s: Scope, id: string, fields: Fields) {
    return this.run(
      u,
      s,
      'RELEASE',
      'Record statutory filing acknowledgement',
      async (ctx) => {
        const d = await document(ctx.m, ctx.b.book_id, id),
          w = work(ctx, id, d.input);
        if (
          d.kind !== 'TAX_RETURN' ||
          (d.financial ? d.state !== 'POSTED' : d.state !== 'APPROVED')
        )
          stale('Select an approved statutory return.');
        const filing = {
          reference: word(fields.reference, 'authority acknowledgement'),
          day: date(fields.day),
          evidence: fields.evidence,
        };
        if (filing.day < d.day) no('Filing must follow the return date.');
        await ownedEvidence(ctx.m, ctx.b, filing.evidence);
        if (d.data.filing) {
          if (hash(d.data.filing) !== hash(filing))
            stale('The authority acknowledgement has already been recorded.');
          return d.data.filing;
        }
        await ctx.m.query(
          "UPDATE finance_cycle_documents SET data=jsonb_set(data,'{filing}',$2::jsonb) WHERE id=$1",
          [id, filing],
        );
        await event(w, 'FILED', filing);
        return filing;
      },
    );
  }
  deliver(u: User, s: Scope, id: string) {
    return this.run(
      u,
      s,
      'RELEASE',
      'Submit approved fiscal document',
      ({ m, b }) => this.fiscal.deliver(m, b.book_id, id),
    );
  }
  async validatePosting(
    m: EntityManager,
    a: FoundationActor,
    book: string,
    id: string,
    candidate: string,
  ) {
    const d = await document(m, book, id),
      b = await activePostingBook(m, d.company_id, 'UPDATE', book);
    if (!b || d.state !== 'AWAITING_GL' || d.candidate_id !== candidate)
      stale('The current source approval is unavailable.');
    const plan = await this.plan(work({ m, b: b!, a }, id, d.input));
    if (hash({ v: d.input, p: plan }) !== d.digest)
      stale('The approved source changed before the final journal vote.');
  }
  async posted(
    m: EntityManager,
    a: FoundationActor,
    book: string,
    id: string,
    candidate: string,
    journal: string,
  ) {
    const d = await document(m, book, id);
    if (d.state === 'POSTED' && d.journal_id === journal) return;
    if (d.state !== 'AWAITING_GL' || d.candidate_id !== candidate)
      stale('This finance document lacks current GL authorization.');
    if (d.kind === 'SUSPENSE_APPLY') {
      const [r] = await m.query(
        `INSERT INTO receipts(company_id,customer_id,payer_customer_id,invoice_id,branch_id,receipt_no,payment_method,settlement_account_code,
        amount,currency,unallocated_amount,payment_reference,received_at,posted_at,received_by,posted_by,status,receipt_hash,finance_dimensions,base_currency_code,base_currency_amount,exchange_rate)
        SELECT $1,$2,$2,$3,i.branch_id,$4,$14,$5,$6,$7,$6,$8,$9::date::timestamp AT TIME ZONE b.timezone,$9::date::timestamp AT TIME ZONE b.timezone,
        $10,$10,'POSTED',$11,$12,fx.currency,fx.amount,fx.amount/$6::numeric FROM invoices i CROSS JOIN LATERAL finance_fin01_primary($1) b CROSS JOIN LATERAL (SELECT j.functional_currency currency,sum(l.functional_debit) amount FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE j.id=$13 AND j.book_id=b.book_id GROUP BY j.functional_currency) fx WHERE i.id=$3 AND i.company_id=$1 RETURNING id,posted_at`,
        [
          d.company_id,
          d.data.customer,
          d.data.invoice,
          'SUS-' + d.id,
          d.data.bankAccountCode,
          d.amount,
          d.currency,
          d.data.bankReference,
          d.day,
          d.maker_user,
          d.digest,
          d.input.dimensions,
          journal,
          d.data.paymentMethod,
        ],
      );
      if (!r) stale('The invoice is unavailable.');
      await m.query("SELECT set_config('finance.ar_effective_date',$1,true)", [
        d.day,
      ]);
      await this.commands.allocateWithManager(
        m,
        { id: d.maker_user, companyId: d.company_id },
        {
          receiptId: r.id,
          invoiceId: d.data.invoice,
          amount: DecimalUtil.value(d.amount),
          idempotencyKey: 'suspense:' + d.id,
          effectiveAt: r.posted_at,
        },
      );
      await m.query(
        'INSERT INTO finance_cycle_suspense_applications(id,receipt_id,invoice_id,origin_id) VALUES($1,$2,$3,$4)',
        [id, r.id, d.data.invoice, d.data.origin],
      );
    }
    if (d.kind === 'SUSPENSE_UNAPPLY') {
      await m.query(
        "SELECT set_config('finance.ar_effective_date',$1,true),set_config('finance.suspense_reversal',$2,true)",
        [d.day, d.id],
      );
      const changed = await m.query(
        `WITH x AS (UPDATE receipt_allocations SET status='REVERSED',reversal_reason=$2,reversed_by=$3,
        reversed_at=$4::date::timestamp AT TIME ZONE (finance_fin01_primary($5)).timezone WHERE id=$1 AND status='ACTIVE' RETURNING id) SELECT id FROM x`,
        [d.data.allocation, d.data.reason, d.maker_user, d.day, d.company_id],
      );
      if (!changed.length)
        stale('The original receipt allocation is no longer active.');
      await this.commands.recalculateAllocationBalances(
        m,
        d.data.invoice,
        d.data.receipt,
        d.id,
        d.maker_user,
      );
      await m.query(
        `UPDATE receipts SET status='REVERSED',reversal_reason=$2,reversed_by=$3,reversed_at=$4::date::timestamp AT TIME ZONE (finance_fin01_primary($5)).timezone,unallocated_amount=0 WHERE id=$1`,
        [d.data.receipt, d.data.reason, d.maker_user, d.day, d.company_id],
      );
    }
    await m.query(
      "UPDATE finance_cycle_documents SET state='POSTED',journal_id=$2 WHERE id=$1",
      [id, journal],
    );
    await m.query(
      "INSERT INTO finance_cycle_events(book_id,document_id,action,actor,details) VALUES($1,$2,'POSTED',$3,$4)",
      [book, id, a.naturalPersonId, { journal, candidate }],
    );
  }
}
