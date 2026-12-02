import { budgetApprovalRoutes } from './budget-approval';
import { amount, assertCurrentVotes, sum } from './planning-controls';
import { financialApprovalActions } from './source-approvals';
import {
  Injectable,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { DateTime } from 'luxon';
import { PLAN_KINDS, type PlanKind } from '@insurance-max/contracts';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import {
  FinanceLedgerFoundationService,
  type FoundationActor,
} from '../accounting/general-ledger/finance-ledger-foundation.service';
import { workflowBook } from '../accounting/general-ledger/finance-gl-voucher.service';
import {
  bookChart,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import type { FinanceBookSelection } from '../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import {
  requireTransactionBranch,
  bad,
  conflict,
  day,
  decide,
  event,
  id,
  label,
  options,
  type DecisionSubject,
} from './planning-controls';
import {
  activateBudget,
  forecast,
  getCycle,
  normalizePlan,
  type PlanDocument,
} from './budget-program';
import {
  balances,
  selectBudgetLines,
  previewPurchase,
  bookPositions,
  datedBudget,
  unbudgetedActuals,
  releaseOrder,
  type BudgetLine,
  type Cycle,
} from './budget-ledger';
import { activateRetention } from './retention-controls';
import { journalControls } from './journal-controls';
import { controlHistory } from './control-history';
import {
  assignCaseScope,
  caseStep,
  monitor,
  openCase,
  publishObligation,
  reviewAccess,
} from './assurance-register';

type Visibility = { key: 'BRANCH' | 'DEPARTMENT'; values: string[] } | null;
type Work = {
  m: EntityManager;
  b: ActivePostingBook;
  a: FoundationActor;
  v: Visibility;
};
const canSee = (v: Visibility, dimensions: Record<string, string>) =>
  !v || v.values.includes(dimensions[v.key]);
async function scopedCase(
  m: EntityManager,
  book: string,
  key: string,
  v: Visibility,
) {
  const [row] = await m.query(
    `SELECT *,due::text FROM finance_assurance_cases WHERE book_id=$1 AND id=$2
    AND ($3::text IS NULL OR CASE $3 WHEN 'BRANCH' THEN branch_id ELSE department_id END::text=ANY($4::text[]))`,
    [book, id(key), v?.key ?? null, v?.values ?? []],
  );
  if (!row) throw new NotFoundException('Case unavailable in this scope.');
  return row;
}
const meta =
  'id,book_id,kind,title,day::text,currency,amount,branch,body,maker,maker_user,state,digest,created_at';
function subject(d: PlanDocument): DecisionSubject {
  return {
    book: d.book_id,
    source: d.id,
    action: d.kind,
    day: d.day,
    currency: d.currency,
    amount: d.amount,
    branch: d.branch,
    maker: d.maker,
  };
}
async function getDoc(
  m: EntityManager,
  book: string,
  key: string,
): Promise<PlanDocument> {
  const [d] = await m.query(
    'SELECT ' +
      meta +
      ' FROM finance_plan_documents WHERE book_id=$1 AND id=$2 FOR UPDATE',
    [book, id(key)],
  );
  if (!d) throw new NotFoundException('Planning document unavailable.');
  return d;
}
async function checkVisibility(
  m: EntityManager,
  book: string,
  v: Visibility,
  kind: PlanKind,
  body: any,
) {
  if (!v) return;
  if (
    (kind === 'BUDGET' || kind === 'TEMPLATE') &&
    body.lines?.length &&
    body.lines.every((l: BudgetLine) => canSee(v, l.dimensions))
  )
    return;
  if (kind === 'REQUEST') {
    const [line] = await m.query(
      'SELECT dimensions FROM finance_budget_lines WHERE book_id=$1 AND id=$2',
      [book, id(body.line)],
    );
    if (line && canSee(v, line.dimensions)) return;
  }
  throw new ForbiddenException(
    'This operation requires authority for all selected dimensions.',
  );
}
@Injectable()
export class PlanningService {
  constructor(
    private readonly db: DataSource,
    private readonly ledger: FinanceLedgerFoundationService,
    private readonly access: DataAccessScopeService,
  ) {}
  private visibility(u: AuthenticatedUser, permission: string): Visibility {
    const grant = this.access.resolve(u, permission);
    if (grant.ownRecordsOnly)
      throw new ForbiddenException('Select a finance reporting scope.');
    switch (grant.quotationPolicyDataScope) {
      case 'COMPANY':
        return null;
      case 'BRANCH':
        return { key: 'BRANCH', values: grant.allowedBranchIds };
      case 'DEPARTMENT':
        return { key: 'DEPARTMENT', values: grant.allowedDepartmentIds ?? [] };
      default:
        throw new ForbiddenException('Select a finance reporting scope.');
    }
  }
  private run<T>(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    cap: 'READ' | 'REVIEW' | 'PREPARE',
    why: string,
    fn: (w: Work) => Promise<T>,
  ) {
    if (
      !s ||
      u.scope !== 'company' ||
      !u.companyId ||
      u.userType === 'CUSTOMER'
    )
      throw new ForbiddenException('Select an authorized company book.');
    const v = this.visibility(
      u,
      cap === 'READ'
        ? P.FOUNDATION_READ
        : cap === 'REVIEW'
          ? P.FOUNDATION_REVIEW
          : P.FOUNDATION_PREPARE,
    );
    return this.db.transaction(
      cap === 'READ' ? 'REPEATABLE READ' : 'READ COMMITTED',
      async (m) => {
        const a = await this.ledger.resolveIdentity(u, s, m);
        return this.ledger.withWorkflowAuthority(
          a,
          s,
          cap,
          why,
          async () =>
            fn({ m, a, b: await workflowBook(m, a, s, cap === 'READ'), v }),
          m,
        );
      },
    );
  }
  workspace(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    area: string,
    filter: { asOf?: string; branch?: string; currency?: string } = {},
  ) {
    return this.run(
      u,
      s,
      'READ',
      'Read finance planning and controls',
      async ({ m, b, v, a }) => {
        const book = b.book_id,
          cycleRows: Cycle[] = await m.query(
            'SELECT *,starts::text,ends::text FROM finance_budget_cycles WHERE book_id=$1 ORDER BY finance_budget_cycles.starts DESC',
            [book],
          );
        const docs: PlanDocument[] = await m.query(
          'SELECT ' +
            meta +
            ' FROM finance_plan_documents WHERE book_id=$1 ORDER BY created_at DESC',
          [book],
        );
        const accounts = (await bookChart(m, b)).accounts.filter(
            (a) => a.posting,
          ),
          fields = await documentDimensionFields(m, b.company_id, book);
        const dimensions = fields.map((f) => ({
          ...f,
          options:
            v && f.code === v.key
              ? f.options?.filter((o: { value: string }) =>
                  v.values.includes(o.value),
                )
              : f.options,
        }));
        const lines: BudgetLine[] = await m.query(
          selectBudgetLines + ' WHERE book_id=$1 ORDER BY label,id',
          [book],
        );
        const visibleLines = lines.filter((l) => canSee(v, l.dimensions));
        const lineIds = visibleLines.map((l) => l.id);
        const documents: (PlanDocument & {
          approvalRoutes: { key: string; amount: string; remaining: number }[];
          canReviewScope: boolean;
        })[] = [];
        for (const d of docs) {
          const routes =
            d.state === 'PENDING'
              ? await budgetApprovalRoutes(m, d, subject(d))
              : [];
          const visibleRoutes = routes.filter(
            (r) => !v || (v.key === 'BRANCH' && v.values.includes(r.key)),
          );
          const scopedLines =
            d.kind === 'BUDGET' || d.kind === 'TEMPLATE'
              ? d.body.lines.filter((l: BudgetLine) => canSee(v, l.dimensions))
              : undefined;
          const entire =
            !v ||
            (scopedLines && scopedLines.length === d.body.lines.length) ||
            (d.kind === 'REQUEST' && lineIds.includes(d.body.line));
          if (!entire && !scopedLines?.length) continue;
          const approvalRoutes = visibleRoutes.map((r) => ({
            key: r.key,
            amount: r.subject.amount,
            remaining: r.remaining,
          }));
          const visible = entire
            ? d
            : {
                ...d,
                amount: sum(
                  scopedLines.flatMap((l: { months: string[] }) => l.months),
                ).toFixed(),
                body: { ...d.body, lines: scopedLines },
              };
          documents.push({
            ...visible,
            approvalRoutes,
            canReviewScope: routes.length
              ? visibleRoutes.some((r) => r.remaining > 0)
              : Boolean(entire),
          });
        }
        const base = {
          approvalActions: financialApprovalActions,
          currency: b.context.functionalCurrency,
          currencies: Object.keys(b.context.currencyScales),
          actor: a.naturalPersonId,
          userId: a.sourceUserId,
          visibility: v,
          accounts,
          dimensions,
          cycles: cycleRows,
          documents,
        };
        if (area === 'assurance') {
          if (v)
            throw new ForbiddenException(
              'Company audit authority is required for the assurance register.',
            );
          const cases = await m.query(
            'SELECT *,due::text FROM finance_assurance_cases WHERE book_id=$1 ORDER BY finance_assurance_cases.due,created_at',
            [book],
          );
          const events = await controlHistory(m, book);
          const members = await m.query(
            "SELECT u.id,u.email FROM users u JOIN company_users c ON c.user_id=u.id WHERE c.company_id=$1 AND c.status='active' AND u.deleted_at IS NULL ORDER BY u.email",
            [b.company_id],
          );
          const mandates = await m.query(
            "SELECT DISTINCT role_code FROM finance_approval_mandates WHERE book_id=$1 AND state='ENABLED' AND revoked_at IS NULL ORDER BY role_code",
            [book],
          );
          const access = await m.query(
            'SELECT i.* FROM finance_access_review_items i JOIN finance_assurance_cases c ON c.id=i.case_id WHERE c.book_id=$1 ORDER BY i.capability',
            [book],
          );
          const evidence = await m.query(
            `SELECT v.id,d.id AS "documentId",v.sha256_hash hash,d.title||' / v'||v.version_number name FROM documents d JOIN document_versions v ON v.document_id=d.id AND v.company_id=d.company_id
          WHERE d.company_id=$1 AND d.status='AVAILABLE' AND v.status='AVAILABLE' AND ((d.owner_type='COMPANY' AND d.owner_id=$1) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$2)) ORDER BY d.title`,
            [b.company_id, book],
          );
          await m.query('SELECT finance_refresh_retention($1)', [b.company_id]);
          const policies = await m.query(
            "SELECT policy_code,policy_name,resource_type,retention_days,action,rules,status,finance_effective_from::text FROM data_retention_policies WHERE (company_id=$1 OR company_id IS NULL) AND status IN ('ACTIVE','SCHEDULED') ORDER BY policy_name",
            [b.company_id],
          );
          const archives = await m.query(
            'SELECT id,resource,record_id,archived_at FROM finance_retention_archives WHERE company_id=$1 AND resource=ANY($2::text[]) ORDER BY archived_at DESC',
            [
              b.company_id,
              [
                'public.documents',
                'public.regulatory_returns',
                'public.regulatory_return_submissions',
              ],
            ],
          );
          const holds = await m.query(
            'SELECT hold_code,resource_type,resource_id,reason FROM legal_holds WHERE company_id=$1 AND active ORDER BY created_at DESC',
            [b.company_id],
          );
          const journals = await m.query(
            `SELECT c.id,c.subject_hash,c.accounting_date::text,c.currency,coalesce(p.snapshot->>'reference',c.payload->>'economicComponent') reference
          FROM finance_journal_candidates c LEFT JOIN finance_operating_postings p ON p.candidate_id=c.id
          WHERE c.book_id=$1 AND c.state IN ('PREPARED_INACTIVE','VALIDATED_INACTIVE') AND EXISTS(SELECT 1 FROM finance_plan_documents d WHERE d.book_id=c.book_id AND d.kind='MATRIX' AND d.body->>'action'='GL_JOURNAL' AND d.state='APPROVED')
          AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals j WHERE j.candidate_id=c.id AND j.mode='LIVE') ORDER BY c.accounting_date,c.created_at`,
            [book],
          );
          const schedules = await m.query(
            'SELECT purpose,next_run::text,last_run::text,last_error FROM finance_assurance_schedules WHERE book_id=$1',
            [book],
          );
          return {
            ...base,
            cases,
            events,
            members,
            mandates,
            access,
            evidence,
            policies,
            holds,
            archives,
            journals,
            schedules,
          };
        }
        if (filter.asOf) {
          const asOf = day(filter.asOf);
          const monthly = await datedBudget(
            m,
            book,
            asOf,
            filter.currency,
            filter.branch,
            v,
          );
          return {
            ...base,
            asOf,
            currency: monthly.cycle?.currency ?? base.currency,
            cycles: monthly.cycle ? [monthly.cycle] : [],
            budgets: monthly.budgets,
            unbudgetedActuals: monthly.unbudgetedActuals,
          };
        }
        const budgets = await bookPositions(m, visibleLines, cycleRows);
        const commitments = await m.query(
          'SELECT r.*,r.day::text,h.open_amount AS remaining FROM finance_budget_reservations r JOIN finance_budget_open_at($2,NULL) h ON h.reservation_id=r.id WHERE r.book_id=$1 ORDER BY r.day DESC,r.item',
          [book, lineIds],
        );
        return {
          ...base,
          budgets,
          commitments,
          unbudgetedActuals: await unbudgetedActuals(m, book, cycleRows, v),
        };
      },
    );
  }
  archive(u: AuthenticatedUser, s: FinanceBookSelection, key: string) {
    return this.run(
      u,
      s,
      'REVIEW',
      'Inspect retained financial evidence',
      async ({ m, b, a, v }) => {
        if (v)
          throw new ForbiddenException(
            'Company audit authority is required for archived records.',
          );
        const [row] = await m.query(
          'SELECT id,resource,record_id,archived_at,contents,related FROM finance_retention_archives WHERE id=$1 AND company_id=$2 AND resource=ANY($3::text[])',
          [
            id(key),
            b.company_id,
            [
              'public.documents',
              'public.regulatory_returns',
              'public.regulatory_return_submissions',
            ],
          ],
        );
        if (!row) throw new NotFoundException('Archive unavailable.');
        await event(
          m,
          { book: b.book_id, source: row.id, action: 'RETENTION' },
          a,
          'READ_ARCHIVE',
          null,
          null,
          'Accessed retained financial evidence',
          'BOOK_REVIEWER',
          { record: row.record_id, resource: row.resource },
        );
        return row;
      },
    );
  }
  async engagements(u: AuthenticatedUser) {
    if (u.scope !== 'company' || !u.companyId || u.userType === 'CUSTOMER')
      throw new ForbiddenException('Select a company audit engagement.');
    return this.db.query(
      `WITH RECURSIVE assigned AS (
      SELECT a.* FROM finance_assurance_cases a JOIN finance_operating_setups s ON s.book_id=a.book_id AND s.withdrawn_at IS NULL
      JOIN company_users cu ON cu.company_id=s.company_id AND cu.user_id=$2 AND cu.status='active'
      WHERE s.company_id=$1 AND a.kind='EXTERNAL_AUDIT' AND a.auditor_user=$2
      UNION SELECT c.* FROM finance_assurance_cases c JOIN assigned p ON p.id=c.parent_id AND p.book_id=c.book_id)
      SELECT id,parent_id,kind,reference,title,source_ref,details,state,due::text,resolution,evidence FROM assigned ORDER BY due,reference`,
      [u.companyId, u.id],
    );
  }
  caseDetails(u: AuthenticatedUser, s: FinanceBookSelection, key: string) {
    return this.run(
      u,
      s,
      'READ',
      'Read the selected compliance case',
      async ({ m, b, a, v }) => {
        const row = await scopedCase(m, b.book_id, key, v);
        const events = await m.query(
          'SELECT * FROM finance_control_events WHERE book_id=$1 AND source=$2 ORDER BY seq DESC',
          [b.book_id, row.id],
        );
        const evidence = await m.query(
          `SELECT v.id,d.id AS "documentId",v.sha256_hash hash,d.file_name name FROM document_versions v
        JOIN documents d ON d.id=v.document_id AND d.company_id=v.company_id WHERE v.company_id=$1 AND v.status='AVAILABLE' AND d.status='AVAILABLE'
        AND ((d.owner_type='COMPANY' AND d.owner_id=$1) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$2))
        AND ($3 OR v.uploaded_by=$4 OR v.id::text=$5) ORDER BY d.file_name,v.version_number`,
          [
            b.company_id,
            b.book_id,
            !v,
            a.sourceUserId,
            row.evidence?.id ?? null,
          ],
        );
        return {
          cases: [row],
          events,
          evidence,
          userId: a.sourceUserId,
          actor: a.naturalPersonId,
        };
      },
    );
  }
  preview(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    lineId: string,
    date: string,
    requested: string,
    branch?: string,
  ) {
    return this.run(
      u,
      s,
      'READ',
      'Check purchase budget availability',
      async ({ m, b, v }) => {
        const [line] = await m.query(
          selectBudgetLines +
            " WHERE id=$1 AND book_id=$2 AND category<>'REVENUE'",
          [id(lineId), b.book_id],
        );
        if (!line || !canSee(v, line.dimensions))
          throw new NotFoundException('Spending allocation unavailable.');
        const c = await getCycle(m, b.book_id, line.cycle);
        if (day(date) < c.starts || date > c.ends)
          bad('Select a date inside this budget year.');
        const value = amount(requested, b.context.currencyScales[c.currency]);
        if (value === '0') bad('Enter a positive purchase request.');
        const effectiveBranch = line.dimensions.BRANCH ?? branch;
        if (branch) {
          const branches = (
            await documentDimensionFields(m, b.company_id, b.book_id)
          ).find((f) => f.code === 'BRANCH')?.options;
          if (
            branch !== effectiveBranch ||
            !branches?.some(
              (option: { value: string }) => option.value === branch,
            )
          )
            bad('Select an approved branch matching the allocation.');
        }
        await requireTransactionBranch(
          m,
          b.book_id,
          c.currency,
          'REQUEST',
          date,
          effectiveBranch,
        );
        return previewPurchase(m, line, c, date, value, effectiveBranch);
      },
    );
  }
  details(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    lineId: string,
    asOf?: string,
  ) {
    return this.run(
      u,
      s,
      'READ',
      'Inspect budget movements',
      async ({ m, b, v }) => {
        const to = asOf ? day(asOf) : null;
        const [l] = await m.query(
          selectBudgetLines +
            ' WHERE book_id=$1 AND id=$2 AND ($3::date IS NULL OR EXISTS(SELECT 1 FROM finance_plan_documents src WHERE src.id=finance_budget_lines.source AND src.day<=$3))',
          [b.book_id, id(lineId), to],
        );
        if (!l || !canSee(v, l.dimensions))
          throw new NotFoundException('Budget line unavailable.');
        const c = await getCycle(m, b.book_id, l.cycle);
        if (to) {
          if (to < c.starts || to > c.ends)
            throw new NotFoundException(
              'Budget line unavailable for this period.',
            );
          const [position] = await bookPositions(m, [l], [c], to, to);
          const journals = await m.query(
            'SELECT journal,journal_no,day::text,amount FROM finance_budget_actuals WHERE line_id=$1 AND day BETWEEN $2 AND $3 ORDER BY day,journal',
            [l.id, to.slice(0, 7) + '-01', to],
          );
          return {
            months: [
              {
                month: to.slice(0, 7),
                allocated: position.allocated,
                actual: position.actual,
                committed: position.committed,
                available: position.available,
                variance: position.variance,
              },
            ],
            journals,
          };
        }
        const months: ({ month: string } & Awaited<
          ReturnType<typeof balances>
        >)[] = [];
        for (let i = 0; i < 12; i++)
          months.push({
            month: DateTime.fromISO(c.starts)
              .plus({ months: i })
              .toFormat('yyyy-MM'),
            ...(await balances(m, l, c, i)),
          });
        const journals = await m.query(
          'SELECT journal,journal_no,day::text,amount FROM finance_budget_actuals WHERE line_id=$1 ORDER BY day,journal',
          [l.id],
        );
        return { months, journals };
      },
    );
  }
  prepare(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    input: any,
    amendId?: string,
  ) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare financial plan or control',
      async ({ m, b, a, v }) => {
        if (!input || JSON.stringify(input).length > 700000)
          bad('Enter a bounded planning document.');
        const kind = options(input.kind, PLAN_KINDS),
          date = day(input.day),
          title = label(input.title, 'document title'),
          currency = input.currency ?? b.context.functionalCurrency,
          key = id(input.requestKey);
        const editing = amendId ? await getDoc(m, b.book_id, amendId) : null;
        const digest = hash(input);
        if (editing) {
          if (
            editing.maker !== a.naturalPersonId ||
            editing.state !== 'DRAFT' ||
            editing.kind !== kind
          )
            throw new ForbiddenException(
              'Only the preparer may edit a draft of the same type.',
            );
          if (editing.digest === digest) return editing;
          if (editing.digest !== input.previousHash)
            conflict('This draft was changed by another session.');
        }
        const [previous] = await m.query(
          'SELECT ' +
            meta +
            ' FROM finance_plan_documents WHERE book_id=$1 AND request_key=$2',
          [b.book_id, key],
        );
        if (previous) {
          if (
            previous.digest !== digest ||
            previous.maker !== a.naturalPersonId
          )
            conflict('This request key already identifies another document.');
          return previous;
        }
        const { body, total } = await normalizePlan(
          m,
          b,
          kind,
          input.body,
          date,
          currency,
        );
        await checkVisibility(m, b.book_id, v, kind, body);
        let branch: string | null = null;
        if (kind === 'MATRIX' && input.branch) {
          const fields = await documentDimensionFields(
            m,
            b.company_id,
            b.book_id,
          );
          if (
            !fields
              .find((f) => f.code === 'BRANCH')
              ?.options?.some(
                (o: { value: string }) => o.value === input.branch,
              )
          )
            bad('Select an approved branch.');
          branch = input.branch;
        } else if (body.lines?.length) {
          const branches = new Set<string>(
            body.lines.map((l: BudgetLine) => l.dimensions.BRANCH),
          );
          if (branches.size === 1) branch = [...branches][0] ?? null;
        } else if (body.line) {
          const [l] = await m.query(
            'SELECT dimensions FROM finance_budget_lines WHERE book_id=$1 AND id=$2',
            [b.book_id, body.line],
          );
          branch = l?.dimensions.BRANCH ?? null;
        }
        if (
          ['REQUEST', 'OVERRIDE', 'TRANSFER', 'REVISION'].includes(kind) &&
          input.branch
        ) {
          const branches = (
            await documentDimensionFields(m, b.company_id, b.book_id)
          ).find((f) => f.code === 'BRANCH')?.options;
          if (
            !branches?.some(
              (o: { value: string }) => o.value === input.branch,
            ) ||
            (branch && branch !== input.branch)
          )
            bad('Select an approved branch matching the allocation.');
          branch = input.branch;
        }
        await requireTransactionBranch(
          m,
          b.book_id,
          currency,
          kind,
          date,
          branch,
        );
        if (kind === 'FORECAST' || kind === 'SCENARIO')
          body.projection = await forecast(
            m,
            b,
            { body, day: date },
            b.context.currencyScales[currency],
          );
        if (editing) {
          const [updated] = await m.query(
            'WITH changed AS (UPDATE finance_plan_documents SET day=$2,title=$3,currency=$4,amount=$5,branch=$6,body=$7,digest=$8 WHERE id=$1 RETURNING *) SELECT ' +
              meta +
              ' FROM changed',
            [editing.id, date, title, currency, total, branch, body, digest],
          );
          await event(
            m,
            subject(updated),
            a,
            'AMEND',
            'DRAFT',
            'DRAFT',
            title,
            'PREPARER',
            { previousHash: editing.digest, currentHash: digest },
          );
          return updated;
        }
        const [d] = await m.query(
          'INSERT INTO finance_plan_documents(book_id,kind,title,day,currency,amount,branch,body,maker,maker_user,request_key,digest) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ' +
            meta,
          [
            b.book_id,
            kind,
            title,
            date,
            currency,
            total,
            branch,
            body,
            a.naturalPersonId,
            a.sourceUserId,
            key,
            digest,
          ],
        );
        await event(
          m,
          subject(d),
          a,
          'PREPARE',
          null,
          'DRAFT',
          title,
          'PREPARER',
        );
        return d;
      },
    );
  }
  submit(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    key: string,
    cancel = false,
  ) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Submit or withdraw financial plan',
      async ({ m, b, a, v }) => {
        const d = await getDoc(m, b.book_id, key);
        await checkVisibility(m, b.book_id, v, d.kind, d.body);
        if (a.naturalPersonId !== d.maker)
          throw new ForbiddenException(
            'The preparer must submit or withdraw this version.',
          );
        const next = cancel ? 'CANCELLED' : 'PENDING';
        if (d.state === next) return d;
        if (cancel && d.kind === 'REQUEST' && d.state === 'APPROVED') {
          const [converted] = await m.query(
            'SELECT 1 FROM finance_budget_reservations WHERE request_id=$1 AND remaining_qty>0 LIMIT 1',
            [d.id],
          );
          if (converted)
            conflict('Resolve linked orders before releasing this request.');
          await releaseOrder(m, b.book_id, d.id);
        } else if (d.state !== 'DRAFT' && !(cancel && d.state === 'PENDING'))
          conflict('This document already has a decision.');
        await m.query(
          'UPDATE finance_plan_documents SET state=$2 WHERE id=$1',
          [d.id, next],
        );
        await event(
          m,
          subject(d),
          a,
          cancel ? 'WITHDRAW' : 'SUBMIT',
          d.state,
          next,
          d.title,
          'PREPARER',
        );
        return { ...d, state: next };
      },
    );
  }
  review(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    key: string,
    input: any,
  ) {
    return this.run(
      u,
      s,
      'REVIEW',
      'Review financial plan or control',
      async ({ m, b, a, v }) => {
        const d = await getDoc(m, b.book_id, key);
        const routes = await budgetApprovalRoutes(m, d, subject(d));
        const accessible = routes.filter(
          (r) => !v || (v.key === 'BRANCH' && v.values.includes(r.key)),
        );
        const scopedRoute = !!v && routes.length > 0;
        if (!scopedRoute)
          await checkVisibility(m, b.book_id, v, d.kind, d.body);
        if (scopedRoute && !accessible.length)
          throw new ForbiddenException(
            'Review a budget for your authorized branch.',
          );
        const visible = scopedRoute
          ? { id: d.id, state: d.state, digest: d.digest }
          : d;
        const reason = label(input?.reason, 'decision reason', 1200),
          decision = options(input?.decision, ['APPROVED', 'REJECTED']);
        if (d.kind === 'MANDATE' && decision === 'APPROVED') {
          if (d.body.person === a.naturalPersonId)
            throw new ForbiddenException(
              'An independent authority must grant this mandate.',
            );
          await this.ledger.withWorkflowAuthority(
            a,
            s,
            'RELEASE',
            'Authorize a financial approval mandate',
            async () => true,
            m,
          );
        }
        if (d.digest !== input.hash)
          conflict('Review the requested document version.');
        if (d.maker === a.naturalPersonId)
          throw new ForbiddenException(
            'An independent person must review this document.',
          );
        if (d.state === decision) return visible;
        if (d.state !== 'PENDING')
          conflict('Submit the document before reviewing it.');
        const selected = input.approvalScope
          ? accessible.find((r) => r.key === input.approvalScope)
          : (accessible.find((r) => r.remaining > 0) ?? accessible[0]);
        if (input.approvalScope && !selected)
          throw new ForbiddenException('Select an authorized approval scope.');
        if (routes.length && !selected)
          throw new ForbiddenException('Select an authorized branch.');
        const otherStages = routes
          .filter((r) => r !== selected)
          .reduce((n, r) => n + r.remaining, 0);
        const result = await decide(
          m,
          selected?.subject ?? subject(d),
          a,
          decision === 'APPROVED',
          reason,
          false,
          otherStages,
        );
        const remaining = result.remaining + otherStages;
        if (decision === 'APPROVED' && remaining)
          return { ...visible, remaining };
        if (decision === 'APPROVED')
          for (const route of routes)
            await assertCurrentVotes(m, route.subject);
        if (decision === 'APPROVED') {
          if (d.kind === 'OBLIGATION') await publishObligation(m, b, d, a);
          else if (d.kind === 'HOLD' || d.kind === 'RETENTION')
            await activateRetention(m, b, d, a.sourceUserId!);
          else await activateBudget(m, b, d);
        }
        await m.query(
          'UPDATE finance_plan_documents SET state=$2 WHERE id=$1',
          [key, decision],
        );
        return { ...visible, state: decision };
      },
    );
  }
  projection(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    key: string,
    asOf?: string,
  ) {
    return this.run(
      u,
      s,
      'READ',
      'Refresh rolling forecast from closed periods',
      async ({ m, b, v }) => {
        if (v)
          throw new ForbiddenException(
            'Company forecast authority is required.',
          );
        const [d] = await m.query(
          "SELECT *,day::text FROM finance_plan_documents WHERE id=$1 AND book_id=$2 AND kind IN ('FORECAST','SCENARIO')",
          [id(key), b.book_id],
        );
        if (!d) bad('Select a forecast or scenario.');
        const anchor = asOf
          ? day(asOf)
          : DateTime.now().setZone(b.timezone).toISODate()!;
        const scale = b.context.currencyScales[d.currency],
          current = await forecast(m, b, d, scale);
        const rolling =
          anchor.slice(0, 7) <= d.day.slice(0, 7)
            ? current
            : await forecast(m, b, d, scale, anchor);
        return {
          saved: d.body.projection,
          current,
          rolling,
          rollingComplete: rolling.every((row) => row.amount !== null),
        };
      },
    );
  }
  journalReview(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    key: string,
    input: any,
  ) {
    return this.run(
      u,
      s,
      'REVIEW',
      'Review the journal authority matrix',
      async ({ m, b, a, v }) => {
        if (v)
          throw new ForbiddenException(
            'Company financial review authority is required.',
          );
        const [candidate] = await m.query(
          "SELECT id FROM finance_journal_candidates c WHERE c.book_id=$1 AND c.id=$2 AND c.subject_hash=$3 AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals WHERE candidate_id=c.id AND mode='LIVE')",
          [b.book_id, id(key), input.hash],
        );
        if (!candidate) conflict('Review a current unposted journal.');
        const result = await journalControls(
          m,
          b.book_id,
          key,
          a,
          'REVIEW',
          label(input.reason, 'journal approval reason', 1000),
        );
        if (!result.configured)
          conflict('No effective journal matrix applies to this transaction.');
        return result;
      },
    );
  }
  assurance(
    u: AuthenticatedUser,
    s: FinanceBookSelection,
    action: string,
    key: string | null,
    input: any,
  ) {
    const review = ['verify', 'access', 'assign-scope'].includes(action);
    return this.run(
      u,
      s,
      review ? 'REVIEW' : 'PREPARE',
      'Manage audit and compliance evidence',
      async ({ m, b, a, v }) => {
        const read = this.visibility(u, P.FOUNDATION_READ);
        if ((v || read) && (action === 'resolve' || action === 'verify')) {
          const row = await scopedCase(m, b.book_id, key!, v ?? read);
          if (v && read) await scopedCase(m, b.book_id, key!, read);
          if (input?.evidence && row.evidence?.id !== input.evidence.id) {
            const [own] = await m.query(
              'SELECT id FROM document_versions WHERE company_id=$1 AND id=$2 AND uploaded_by=$3',
              [b.company_id, id(input.evidence.id), a.sourceUserId],
            );
            if (!own)
              throw new ForbiddenException(
                'Choose evidence available to this case.',
              );
          }
          return caseStep(m, b, a, key!, input, review);
        }
        if (v || read)
          throw new ForbiddenException('Company audit authority is required.');
        if (action === 'create') return openCase(m, b, a, input);
        if (action === 'assign-scope')
          return assignCaseScope(m, b, a, key!, input);
        if (action === 'monitor')
          return monitor(m, b, a, input.through, a.sourceUserId, input.from);
        if (action === 'access') {
          if (input?.decision === 'REVOKE')
            await this.ledger.withWorkflowAuthority(
              a,
              s,
              'RELEASE',
              'Revoke reviewed financial access',
              async () => true,
              m,
            );
          return reviewAccess(m, b, a, key!, input);
        }
        return caseStep(m, b, a, key!, input, review);
      },
    );
  }
}
