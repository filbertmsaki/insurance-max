import { financeOverview, type OverviewFilter } from './finance-overview';
import { reviewFinancialSource } from '../planning/source-approvals';
import {
  Injectable,
  ForbiddenException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import {
  FINANCIAL_REPORTS,
  type ReportMapping,
  type PeriodRequest,
  type CustomDefinition,
  type FileFormat,
  type ReportFrequency,
} from '@insurance-max/contracts';
import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import {
  FinanceLedgerFoundationService,
  type FoundationActor,
} from '../accounting/general-ledger/finance-ledger-foundation.service';
import { workflowBook } from '../accounting/general-ledger/finance-gl-voucher.service';
import {
  activePostingBook,
  bookChart,
  usesInsuranceMeasurement,
} from '../accounting/general-ledger/finance-book-request';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import type { FinanceBookSelection } from '../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import {
  mapAccounts,
  periodInput,
  suggestMapping,
  template,
  id,
  day,
  invalid,
  textValue,
} from './report-validation';
import {
  meta,
  version,
  storeVersion,
  reportView,
  packOf,
  assertCompany,
  assertPeriod,
  periodComparable,
  type Visibility,
} from './report-archive';
import { normalizeRates, present, carriedClosing } from './report-presentation';
import { periodRates, scheduledGroup } from './report-scheduled-inputs';
import { capture, cashAccounts } from './report-sources';
import { compare } from './report-statements';
import {
  consolidate,
  type GroupInput,
  type ApprovedMember,
} from './report-consolidation';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';

type Scope = FinanceBookSelection;
type Capability = 'READ' | 'REVIEW' | 'PREPARE';
type Context = { m: EntityManager; a: FoundationActor; visibility: Visibility };
export interface ScheduleInput {
  section: string;
  currency?: string;
  groupName?: string;
  sourceKind?: 'PACK' | 'GROUP';
  autoPrepare?: boolean;
  templateId?: string;
  format: FileFormat;
  frequency: ReportFrequency;
  firstPeriod: string;
  recipients: string[];
}
@Injectable()
export class FinancialReportingService {
  constructor(
    private readonly db: DataSource,
    private readonly ledger: FinanceLedgerFoundationService,
    private readonly access: DataAccessScopeService,
  ) {}
  private async run<T>(
    u: AuthenticatedUser,
    s: Scope,
    cap: Capability,
    why: string,
    fn: (c: Context) => Promise<T>,
  ) {
    if (
      !s ||
      u?.scope !== 'company' ||
      !u.companyId ||
      u.userType === 'CUSTOMER'
    )
      throw new ForbiddenException('Select an authorized company book.');
    const resolved = this.access.resolve(u, P.FOUNDATION_READ);
    let visibility: Visibility = null;
    if (resolved.ownRecordsOnly)
      throw new ForbiddenException(
        'Company, branch or department reporting scope is required.',
      );
    if (resolved.quotationPolicyDataScope === 'BRANCH')
      visibility = { dimension: 'BRANCH', values: resolved.allowedBranchIds };
    else if (resolved.quotationPolicyDataScope === 'DEPARTMENT')
      visibility = {
        dimension: 'DEPARTMENT',
        values: resolved.allowedDepartmentIds ?? [],
      };
    else if (resolved.quotationPolicyDataScope !== 'COMPANY')
      throw new ForbiddenException(
        'Company, branch or department reporting scope is required.',
      );
    if (cap !== 'READ') {
      assertCompany(visibility);
      const grant = this.access.resolve(
        u,
        cap === 'PREPARE' ? P.FOUNDATION_PREPARE : P.FOUNDATION_REVIEW,
      );
      if (grant.quotationPolicyDataScope !== 'COMPANY' || grant.ownRecordsOnly)
        throw new ForbiddenException(
          'Company-wide authority is required to change financial reports.',
        );
    }
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.transaction('REPEATABLE READ', async (m) => {
          const a = await this.ledger.resolveIdentity(u, s, m);
          return this.ledger.withWorkflowAuthority(
            a,
            s,
            cap,
            why,
            () => fn({ m, a, visibility }),
            m,
          );
        });
      } catch (error) {
        const pg = (
          error as { driverError?: { code?: string; constraint?: string } }
        ).driverError;
        if (
          attempt >= 3 ||
          !(
            ['40001', '40P01'].includes(pg?.code ?? '') ||
            (pg?.code === '23505' &&
              pg.constraint?.startsWith('finance_fr_documents'))
          )
        )
          throw error;
      }
    }
  }
  dashboard(u: AuthenticatedUser, s: Scope, filter: OverviewFilter) {
    const grantScope = (permission: string): Visibility => {
      const grant = this.access.resolve(u, permission);
      if (!grant.ownRecordsOnly && grant.quotationPolicyDataScope === 'COMPANY')
        return null;
      if (
        !grant.ownRecordsOnly &&
        grant.quotationPolicyDataScope === 'DEPARTMENT'
      )
        return {
          dimension: 'DEPARTMENT',
          values: grant.allowedDepartmentIds ?? [],
        };
      return {
        dimension: 'BRANCH',
        values:
          !grant.ownRecordsOnly && grant.quotationPolicyDataScope === 'BRANCH'
            ? grant.allowedBranchIds
            : [],
      };
    };
    return this.run(
      u,
      s,
      'READ',
      'Read the finance dashboard',
      async ({ m, a, visibility }) => {
        const b = await workflowBook(m, a, s, true);
        return financeOverview(
          m,
          b,
          a,
          visibility,
          filter,
          u.permissions ?? [],
          {
            review: grantScope(P.FOUNDATION_REVIEW),
            journal: grantScope(P.FOUNDATION_ACCEPT_JOURNAL),
          },
        );
      },
    );
  }
  workspace(u: AuthenticatedUser, s: Scope) {
    return this.run(
      u,
      s,
      'READ',
      'Read financial reporting workspace',
      async ({ m, a, visibility }) => {
        const b = await activePostingBook(
          m,
          a.sourceCompanyId!,
          'SHARE',
          s.bookId,
        );
        const cash =
          b && !visibility ? await cashAccounts(m, b) : new Set<string>();
        const visibleMeta = visibility
          ? 'id,book_id,kind,name,version,starts::text,ends::text,state'
          : meta;
        const docs = await m.query(
          'SELECT ' +
            visibleMeta +
            " FROM finance_fr_documents WHERE book_id=$1 AND ($2::boolean OR (kind IN ('PACK','TEMPLATE') AND state='APPROVED')) ORDER BY created_at DESC,version DESC",
          [s.bookId, !visibility],
        );
        const available = await m.query(
          "SELECT sh.id,sh.payload->>'sourceReport' report,sh.payload->>'label' label,p.starts::text,p.ends::text,p.payload#>>'{pack,currency}' currency FROM finance_fr_documents sh JOIN finance_fr_documents p ON p.id::text=sh.payload->>'sourceReport' WHERE sh.kind='SHARE' AND sh.state='APPROVED' AND sh.payload->>'targetBook'=$1 AND $2::boolean AND p.state='APPROVED' ORDER BY p.ends DESC",
          [s.bookId, !visibility],
        );
        const chart = b && !visibility ? await bookChart(m, b) : null;
        const roles = new Map<string, string[]>();
        for (const role of chart?.roles ?? []) {
          if (!role.accountCode) continue;
          const existing = roles.get(role.accountCode);
          if (existing) existing.push(role.code);
          else roles.set(role.accountCode, [role.code]);
        }
        const insuranceMeasurement = !!b && usesInsuranceMeasurement(b);
        const [settings] =
          b &&
          !visibility &&
          !docs.some(
            (doc) => doc.kind === 'MAPPING' && doc.state === 'APPROVED',
          )
            ? await m.query(
                'SELECT opening_date::text AS date FROM finance_effective_book_settings WHERE book_id=$1 AND company_id=$2',
                [b.book_id, b.company_id],
              )
            : [];
        return {
          documents: docs,
          available,
          visibility,
          active: !!b,
          currency: b?.context.functionalCurrency,
          presentationCurrencies: b?.context.presentationCurrencies ?? [],
          timezone: b?.timezone,
          mappingDefaults:
            settings?.date && b
              ? { basis: b.context.basis, effective: settings.date }
              : undefined,
          accounts: chart
            ? chart.accounts
                .filter((r) => r.posting)
                .map((r) => ({
                  ...suggestMapping(
                    r,
                    cash,
                    roles.get(r.code),
                    insuranceMeasurement,
                  ),
                  name: r.name,
                  type: r.type,
                }))
            : [],
          dimensions: b
            ? (await documentDimensionFields(m, b.company_id, b.book_id)).map(
                (d) => ({
                  ...d,
                  options: d.options?.filter(
                    (o) =>
                      !visibility ||
                      d.code !== visibility.dimension ||
                      visibility.values.includes(o.value),
                  ),
                }),
              )
            : [],
          recipients: !visibility
            ? await m.query(
                "SELECT DISTINCT u.id,u.email FROM finance_foundation_identity_bindings f JOIN users u ON u.id=f.source_user_id JOIN company_users cu ON cu.user_id=u.id AND cu.company_id=f.source_company_id WHERE f.book_id=$1 AND f.revoked_at IS NULL AND u.status='active' AND cu.status='active' ORDER BY u.email",
                [s.bookId],
              )
            : [],
          schedules: !visibility
            ? await m.query(
                'SELECT *,period_start::text FROM finance_fr_schedules WHERE book_id=$1 ORDER BY created_at DESC',
                [s.bookId],
              )
            : [],
          deliveries: !visibility
            ? await m.query(
                'SELECT d.*,d.period_start::text FROM finance_fr_deliveries d JOIN finance_fr_schedules s ON s.id=d.schedule_id WHERE s.book_id=$1 ORDER BY d.period_start DESC,d.id',
                [s.bookId],
              )
            : [],
        };
      },
    );
  }
  mapping(u: AuthenticatedUser, s: Scope, input: ReportMapping) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare financial statement mapping',
      async ({ a, m }) => {
        const b = await workflowBook(m, a, s),
          mapping = mapAccounts(
            input,
            await bookChart(m, b),
            await cashAccounts(m, b, day(input?.effective)),
          );
        return storeVersion(
          m,
          s.bookId,
          a.naturalPersonId,
          'MAPPING',
          'Statement mapping ' + mapping.effective,
          mapping,
          mapping.effective,
        );
      },
    );
  }
  private async snapshot(
    m: EntityManager,
    a: FoundationActor,
    s: Scope,
    request: PeriodRequest,
  ) {
    const b = await workflowBook(m, a, s),
      from = day(request?.from);
    const [mapping] = await m.query(
      "SELECT id,payload FROM finance_fr_documents WHERE book_id=$1 AND kind='MAPPING' AND state='APPROVED' AND starts<=$2 ORDER BY starts DESC,version DESC LIMIT 1",
      [s.bookId, from],
    );
    if (!mapping)
      throw new ConflictException(
        'Approve a statement mapping effective at the start of this period.',
      );
    const input = periodInput(request, mapping.payload.accounts);
    let pack = await capture(this.ledger, m, b, a, mapping, input);
    if (input.presentation) {
      const spec = normalizeRates(
        input.presentation,
        pack,
        b.context.presentationCurrencies,
      );
      input.presentation = spec;
      const [closing] = await m.query(
        "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='PACK' AND state='APPROVED' AND ends=$2::date-1 AND payload#>>'{pack,currency}'=$3 AND payload#>>'{pack,basis}'=$4 ORDER BY reviewed_at DESC,version DESC LIMIT 1",
        [s.bookId, from, spec.currency, pack.basis],
      );
      pack = present(
        pack,
        spec,
        b.context.currencyScales[spec.currency],
        carriedClosing(closing?.payload.pack),
      );
    }
    const prior = async (doc: string | undefined, position = false) => {
      if (!doc) return;
      const v = await version(m, s.bookId, doc, ['PACK'], true),
        p = packOf(v);
      assertPeriod({ ...v, payload: p }, from, pack.currency);
      const dates = { from: p.from, to: p.to };
      if (position) pack.positionComparisonPeriod = dates;
      else {
        pack.comparisonPeriod = dates;
        if (!periodComparable(pack, dates) && !input.comparisonReason)
          invalid(
            'Explain the different comparative period lengths or choose matching periods.',
          );
      }
      if (p.basis !== pack.basis && !input.comparisonReason)
        invalid(
          'Explain the comparative basis change or select an approved restated comparative.',
        );
      return p.tables;
    };
    compare(
      pack.tables,
      await prior(input.comparisonId),
      await prior(input.positionComparisonId, true),
    );
    return { input, pack };
  }
  prepare(u: AuthenticatedUser, s: Scope, request: PeriodRequest) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare financial statements',
      async ({ m, a }) => {
        const payload = await this.snapshot(m, a, s, request),
          p = payload.pack;
        return storeVersion(
          m,
          s.bookId,
          a.naturalPersonId,
          'PACK',
          'Financial statements ' + p.currency + ' ' + p.from + ' / ' + p.to,
          payload,
          p.from,
          p.to,
        );
      },
    );
  }
  scheduleInputs(
    u: AuthenticatedUser,
    s: Scope,
    schedule: string,
    input: PeriodRequest | GroupInput,
  ) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare scheduled period inputs',
      async ({ m, a }) => {
        const [cfg] = await m.query(
          'SELECT * FROM finance_fr_schedules WHERE book_id=$1 AND id=$2 AND active AND auto_prepare',
          [s.bookId, id(schedule)],
        );
        if (!cfg)
          invalid(
            'Choose an active schedule with automatic preparation enabled.',
          );
        let from: string, to: string;
        if (cfg.source_kind === 'GROUP') {
          if (
            !input ||
            !('members' in input) ||
            !Array.isArray(input.members) ||
            input.name !== cfg.group_name
          )
            invalid('Select the scheduled group and its member releases.');
          const [parent] = await m.query(
            "SELECT starts::text,ends::text,payload#>>'{pack,currency}' currency FROM finance_fr_documents WHERE id=ANY($1::uuid[]) AND book_id=$2 AND kind='PACK' AND state='APPROVED'",
            [input.members.map((k) => id(k.reportId)), s.bookId],
          );
          if (!parent || parent.currency !== cfg.currency)
            invalid(
              'Select the approved parent statement in the scheduled currency.',
            );
          from = parent.starts;
          to = parent.ends;
        } else {
          if (!input || !('from' in input))
            invalid('Enter inputs for the scheduled legal entity.');
          from = day(input.from);
          to = day(input.to);
          const b = await workflowBook(m, a, s);
          if (
            (input.presentation?.currency ?? b.context.functionalCurrency) !==
            cfg.currency
          )
            invalid('Choose the scheduled presentation currency.');
          const [mapping] = await m.query(
            "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='MAPPING' AND state='APPROVED' AND starts<=$2 ORDER BY starts DESC,version DESC LIMIT 1",
            [s.bookId, from],
          );
          if (!mapping)
            invalid('Approve the statement mapping for this period.');
          input = periodInput(input, mapping.payload.accounts);
          if (input.presentation)
            input.presentation = normalizeRates(
              input.presentation,
              {
                currency: b.context.functionalCurrency,
                accounts: mapping.payload.accounts,
              },
              b.context.presentationCurrencies,
            );
        }
        const [period] = await m.query(
          `WITH freq AS (SELECT CASE $3::text WHEN 'MONTHLY' THEN 1 WHEN 'QUARTERLY' THEN 3 ELSE 12 END months), offset_months AS (SELECT (extract(year from $1::date)::int-extract(year from period_start)::int)*12+extract(month from $1::date)::int-extract(month from period_start)::int n FROM finance_fr_schedules WHERE id=$4) SELECT $2::date=($1::date+make_interval(months=>months))::date-1 AND n>=0 AND n%months=0 AS matches FROM freq,offset_months`,
          [from, to, cfg.frequency, schedule],
        );
        if (!from.endsWith('-01') || !period.matches)
          invalid('Use a reporting period with the scheduled frequency.');
        return storeVersion(
          m,
          s.bookId,
          a.naturalPersonId,
          'SCHEDULE_INPUT',
          schedule + '/' + from,
          { schedule, input },
          from,
          to,
        );
      },
    );
  }
  prepareScheduled(
    u: AuthenticatedUser,
    s: Scope,
    schedule: string,
    from: string,
    to: string,
  ) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare due financial statements',
      async ({ m, a }) => {
        const [config] = await m.query(
          'SELECT currency,source_kind,group_name FROM finance_fr_schedules WHERE id=$1 AND book_id=$2 AND maker_user=$3 AND maker=$4 AND active AND auto_prepare AND period_start=$5 AND prepared_period IS DISTINCT FROM period_start FOR UPDATE',
          [schedule, s.bookId, u.id, a.naturalPersonId, from],
        );
        if (!config) return;
        const [instruction] = await m.query(
          "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='SCHEDULE_INPUT' AND name=$2 AND state='APPROVED' AND starts=$3 AND ends=$4 ORDER BY version DESC LIMIT 1",
          [s.bookId, schedule + '/' + from, from, to],
        );
        const book = await workflowBook(m, a, s);
        if (config.source_kind === 'GROUP') {
          const request =
            instruction?.payload.input ??
            (await scheduledGroup(
              m,
              book,
              config.group_name,
              config.currency,
              from,
              to,
            ));
          const group = await this.groupInContext(m, a, s, request);
          if (group.starts !== from || group.ends !== to)
            throw new ConflictException(
              'The selected group members cover a different scheduled period.',
            );
        } else {
          const [prior] = await m.query(
            "SELECT id FROM finance_fr_documents WHERE book_id=$1 AND kind='PACK' AND state='APPROVED' AND payload#>>'{pack,currency}'=$2 AND starts=($3::date-interval '1 year')::date AND ends=($4::date-interval '1 year')::date ORDER BY version DESC LIMIT 1",
            [s.bookId, config.currency, from, to],
          );
          const [historic] =
            config.currency !== book.context.functionalCurrency && !instruction
              ? await m.query(
                  "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='PACK' AND state='APPROVED' AND ends<$2 AND payload#>>'{pack,currency}'=$3 ORDER BY ends DESC,version DESC LIMIT 1",
                  [s.bookId, from, config.currency],
                )
              : [];
          const presentation =
            config.currency !== book.context.functionalCurrency && !instruction
              ? await periodRates(
                  m,
                  book,
                  from,
                  to,
                  book.context.functionalCurrency,
                  config.currency,
                  historic?.payload.input?.presentation,
                )
              : undefined;
          const payload = await this.snapshot(
            m,
            a,
            s,
            instruction?.payload.input ?? {
              presentation,
              from,
              to,
              notes: [],
              ...(prior
                ? { comparisonId: prior.id }
                : {
                    comparisonReason:
                      'No approved same-period prior-year comparative is available.',
                  }),
            },
          );
          if (payload.pack.currency !== config.currency)
            throw new ConflictException(
              'Review the schedule after the book currency change.',
            );
          if (
            presentation &&
            !historic &&
            payload.pack.lines.some(
              (l) =>
                !l.account.startsWith('@') &&
                payload.pack.accounts.some(
                  (a) => a.account === l.account && a.type === 'EQUITY',
                ),
            )
          )
            throw new ConflictException(
              'Review the starting historical equity rates in the period-specific schedule inputs.',
            );
          await storeVersion(
            m,
            s.bookId,
            a.naturalPersonId,
            'PACK',
            'Financial statements ' + config.currency + ' ' + from + ' / ' + to,
            payload,
            from,
            to,
          );
        }
        await m.query(
          'UPDATE finance_fr_schedules SET prepared_period=$2,preparation_error=NULL WHERE id=$1',
          [schedule, from],
        );
      },
    );
  }
  definition(u: AuthenticatedUser, s: Scope, input: CustomDefinition) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Save custom financial report',
      async ({ m, a }) => {
        const b = await workflowBook(m, a, s),
          chart = await bookChart(m, b);
        const def = template(
          input,
          chart.accounts
            .filter((x) => x.posting)
            .map((x) => ({ account: x.code })),
        );
        return storeVersion(
          m,
          s.bookId,
          a.naturalPersonId,
          'TEMPLATE',
          def.name,
          def,
        );
      },
    );
  }
  share(
    u: AuthenticatedUser,
    s: Scope,
    input: { targetBook: string; sourceReport: string; label: string },
  ) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Authorize a report for group consolidation',
      async ({ m, a }) => {
        const target = id(input.targetBook),
          source = await version(
            m,
            s.bookId,
            input.sourceReport,
            ['PACK'],
            true,
          );
        if (
          target === s.bookId ||
          !(
            await m.query(
              'SELECT 1 FROM finance_accounting_books WHERE id=$1',
              [target],
            )
          ).length
        )
          invalid('Select a different valid consolidation book.');
        return storeVersion(
          m,
          s.bookId,
          a.naturalPersonId,
          'SHARE',
          target + '/' + source.id,
          {
            targetBook: target,
            sourceReport: source.id,
            label: textValue(input.label),
          },
        );
      },
    );
  }
  group(u: AuthenticatedUser, s: Scope, input: GroupInput) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Prepare consolidated group statements',
      async ({ m, a }) => {
        return this.groupInContext(m, a, s, input);
      },
    );
  }
  private async currentMembers(m: EntityManager, ids: string[]) {
    const [changed] = await m.query(
      `SELECT 1 FROM finance_fr_documents member JOIN finance_fr_documents newer ON newer.book_id=member.book_id
      AND newer.kind=member.kind AND newer.name=member.name AND newer.version>member.version AND newer.state='APPROVED' WHERE member.id=ANY($1::uuid[]) LIMIT 1`,
      [ids],
    );
    if (changed)
      throw new ConflictException(
        'A member statement was restated. Select and authorize its latest approved version before consolidating.',
      );
  }
  private async groupInContext(
    m: EntityManager,
    a: FoundationActor,
    s: Scope,
    input: GroupInput,
  ) {
    if (
      !Array.isArray(input?.members) ||
      !Array.isArray(input.eliminations) ||
      !Array.isArray(input.notes) ||
      !Array.isArray(input.adjustments ?? []) ||
      input.members.some((v) => !v || typeof v !== 'object')
    )
      invalid('Select group members, eliminations and notes.');
    const b = await workflowBook(m, a, s);
    const sources: ApprovedMember[] = [];
    let parent: ApprovedMember | undefined;
    for (const member of input.members) {
      const [v] = await m.query(
        "SELECT d.id,d.book_id,b.legal_entity_id,d.payload FROM finance_fr_documents d JOIN finance_accounting_books b ON b.id=d.book_id WHERE d.id=$1 AND d.kind='PACK' AND d.state='APPROVED' AND (d.book_id=$2 OR EXISTS(SELECT 1 FROM finance_fr_documents sh WHERE sh.book_id=d.book_id AND sh.kind='SHARE' AND sh.state='APPROVED' AND sh.payload->>'sourceReport'=d.id::text AND sh.payload->>'targetBook'=($2::uuid)::text))",
        [id(member.reportId), s.bookId],
      );
      if (!v)
        throw new ForbiddenException(
          'An entity must approve sharing this exact report with the group book.',
        );
      const source = {
        id: v.id,
        entity: v.legal_entity_id,
        pack: packOf(v),
      };
      sources.push(source);
      if (v.book_id === s.bookId) parent = source;
    }
    if (!parent) invalid('Include an approved report from the parent book.');
    const priorVersion = input.comparisonId
      ? await version(m, s.bookId, input.comparisonId, ['GROUP'], true)
      : undefined;
    if (
      priorVersion &&
      priorVersion.payload.input.name !== textValue(input.name)
    )
      invalid('Choose a comparative from the same consolidated group.');
    const prior = priorVersion && packOf(priorVersion);
    if (
      prior &&
      (prior.to >= parent.pack.from || prior.currency !== parent.pack.currency)
    )
      invalid('Choose an earlier group comparative in the same currency.');
    if (
      prior &&
      !periodComparable(parent.pack, prior) &&
      !input.comparisonReason
    )
      invalid(
        'Explain the different comparative period lengths or choose matching periods.',
      );
    const [closing] = await m.query(
      "SELECT payload FROM finance_fr_documents WHERE book_id=$1 AND kind='GROUP' AND state='APPROVED' AND ends=$2::date-1 AND payload#>>'{input,name}'=$3 AND payload#>>'{pack,currency}'=$4 ORDER BY reviewed_at DESC LIMIT 1",
      [s.bookId, parent.pack.from, input.name, parent.pack.currency],
    );
    const pack = consolidate(
      input,
      sources,
      parent,
      b.context.currencyScales[parent.pack.currency],
      prior,
      closing?.payload.pack,
    );
    await this.currentMembers(
      m,
      input.members.map((x) => x.reportId),
    );
    return storeVersion(
      m,
      s.bookId,
      a.naturalPersonId,
      'GROUP',
      textValue(input.name) +
        ' ' +
        pack.currency +
        ' ' +
        pack.from +
        ' / ' +
        pack.to,
      { input: { ...input, name: textValue(input.name) }, pack },
      pack.from,
      pack.to,
    );
  }
  detail(u: AuthenticatedUser, s: Scope, doc: string) {
    return this.run(
      u,
      s,
      'READ',
      'Read reporting version and evidence',
      async ({ m, visibility }) => {
        const v = await version(m, s.bookId, doc);
        if (visibility && !(v.kind === 'TEMPLATE' && v.state === 'APPROVED'))
          assertCompany(visibility);
        if (v.kind === 'PACK' || v.kind === 'GROUP') {
          const { pack, input } = v.payload;
          return {
            ...v,
            payload: { input, evidence: pack.evidence, issues: pack.issues },
          };
        }
        return v;
      },
    );
  }
  view(
    u: AuthenticatedUser,
    s: Scope,
    doc: string,
    section: string,
    templateId?: string,
    dimension?: string,
    value?: string,
  ) {
    return this.run(
      u,
      s,
      'READ',
      'Read financial report figures',
      async ({ m, visibility }) =>
        reportView(
          m,
          await version(m, s.bookId, doc, ['PACK', 'GROUP']),
          section,
          visibility,
          templateId,
          dimension,
          value,
        ),
    );
  }
  review(
    u: AuthenticatedUser,
    s: Scope,
    doc: string,
    input: { hash: string; decision: 'APPROVED' | 'REJECTED'; reason: string },
  ) {
    return this.run(
      u,
      s,
      'REVIEW',
      'Review financial reporting version',
      async ({ m, a }) => {
        const v = await version(m, s.bookId, doc);
        if (
          !input ||
          input.hash !== v.subject_hash ||
          !['APPROVED', 'REJECTED'].includes(input.decision)
        )
          invalid('Review the exact reporting version.');
        if (v.maker === a.naturalPersonId)
          throw new ForbiddenException(
            'An independent finance reviewer is required.',
          );
        const reason = textValue(input.reason, 2000);
        if (v.state !== 'PENDING') {
          if (v.state === input.decision && v.reviewer === a.naturalPersonId)
            return { id: v.id, state: v.state };
          throw new ConflictException('This version has already been decided.');
        }
        if (input.decision === 'APPROVED') {
          const book = await workflowBook(m, a, s);
          const date =
            v.ends ??
            v.starts ??
            (
              await m.query(
                'SELECT (created_at AT TIME ZONE $2)::date::text AS effective_day FROM finance_fr_documents WHERE id=$1',
                [v.id, book.timezone],
              )
            )[0].effective_day;
          const remaining = await reviewFinancialSource(
            m,
            a,
            {
              book: s.bookId,
              source: v.id,
              maker: v.maker,
              action: 'REPORT_' + v.kind,
              day: date,
              currency: book.context.functionalCurrency,
              amount: '0',
            },
            reason,
          );
          if (remaining)
            return { id: v.id, state: v.state, remainingApprovals: remaining };

          const [newer] = await m.query(
            "SELECT 1 FROM finance_fr_documents WHERE book_id=$1 AND kind=$2 AND name=$3 AND version>$4 AND state='APPROVED'",
            [s.bookId, v.kind, v.name, v.version],
          );
          if (newer)
            throw new ConflictException('A later version is already approved.');
          if (v.kind === 'PACK' || v.kind === 'GROUP') {
            if (packOf(v).issues.length)
              throw new ConflictException(packOf(v).issues);
            if (v.kind === 'GROUP')
              await this.currentMembers(
                m,
                (v.payload.input as GroupInput).members.map((m) => m.reportId),
              );
            if (v.kind === 'PACK') {
              const latest = await this.snapshot(m, a, s, v.payload.input);
              if (hash(latest) !== hash(v.payload))
                throw new ConflictException(
                  'The ledger, mapping or control schedules changed. Prepare a new version.',
                );
            }
          }
        }
        const [updated] = await m.query(
          "WITH updated AS (UPDATE finance_fr_documents SET state=$3,reason=$4,reviewer=$5,reviewed_at=now() WHERE book_id=$1 AND id=$2 AND state='PENDING' RETURNING *) SELECT " +
            meta +
            ' FROM updated',
          [s.bookId, v.id, input.decision, reason, a.naturalPersonId],
        );
        if (!updated)
          throw new ConflictException('This version has already been decided.');
        if (v.kind === 'SCHEDULE_INPUT' && input.decision === 'APPROVED')
          await m.query(
            'UPDATE finance_fr_schedules SET preparation_error=NULL,preparation_retry_at=now(),prepared_period=NULL WHERE id=$1 AND book_id=$2 AND period_start=$3',
            [v.payload.schedule, s.bookId, v.starts],
          );
        return updated;
      },
    );
  }
  schedule(u: AuthenticatedUser, s: Scope, input: ScheduleInput) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Schedule approved financial statements',
      async ({ m, a }) => {
        const b = await workflowBook(m, a, s);
        if (
          !input ||
          !['MONTHLY', 'QUARTERLY', 'ANNUAL'].includes(input.frequency) ||
          !['PDF', 'CSV', 'XLSX'].includes(input.format) ||
          ![
            'all',
            ...FINANCIAL_REPORTS.map((r) => r[2]).filter(
              (k) => k !== 'schedules',
            ),
          ].includes(input.section)
        )
          invalid('Select a report, frequency and format.');
        const first = day(input.firstPeriod);
        if (!first.endsWith('-01'))
          invalid('Choose the first day of the first reporting month.');
        if (input.section === 'custom')
          await version(m, s.bookId, id(input.templateId), ['TEMPLATE'], true);
        if (!Array.isArray(input.recipients) || !input.recipients.length)
          invalid('Choose at least one authorized recipient.');
        const users = [...new Set(input.recipients.map(id))].sort();
        const currency = input.currency || b.context.functionalCurrency,
          kind =
            input.section === 'group' ? 'GROUP' : (input.sourceKind ?? 'PACK');
        if (
          !['GROUP', 'PACK'].includes(kind) ||
          ![
            b.context.functionalCurrency,
            ...b.context.presentationCurrencies,
          ].includes(currency)
        )
          invalid(
            'Choose an authorized reporting currency and statement series.',
          );
        const name = kind === 'GROUP' ? textValue(input.groupName) : null;
        const autoPrepare = input.autoPrepare === true;
        const signature = hash({
          first,
          users,
          kind,
          name,
          currency,
          autoPrepare,
          section: input.section,
          format: input.format,
          frequency: input.frequency,
          template: input.section === 'custom' ? input.templateId : null,
        });
        const matches = await m.query(
          "SELECT DISTINCT f.source_user_id FROM finance_foundation_identity_bindings f JOIN users u ON u.id=f.source_user_id JOIN company_users cu ON cu.user_id=u.id AND cu.company_id=f.source_company_id WHERE f.book_id=$1 AND EXISTS(SELECT 1 FROM finance_foundation_authorities a WHERE a.book_id=f.book_id AND a.subject_id=f.subject_id AND a.natural_person_id=f.natural_person_id AND a.capability='READ' AND a.revoked_at IS NULL AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now())) AND f.valid_from<=now() AND (f.valid_to IS NULL OR f.valid_to>now()) AND f.source_user_id=ANY($2::uuid[]) AND f.revoked_at IS NULL AND cu.status='active' AND u.status='active'",
          [s.bookId, users],
        );
        if (matches.length !== users.length)
          invalid('Choose active staff with access to this book.');
        const [updated] = await m.query(
          'INSERT INTO finance_fr_schedules(book_id,company_id,section,format,frequency,period_start,template_id,recipients,timezone,maker,source_kind,group_name,currency,creation_hash,maker_user,auto_prepare) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT(book_id,creation_hash) WHERE active DO UPDATE SET creation_hash=EXCLUDED.creation_hash RETURNING id',
          [
            s.bookId,
            b.company_id,
            input.section,
            input.format,
            input.frequency,
            first,
            input.section === 'custom' ? input.templateId : null,
            users,
            b.timezone,
            a.naturalPersonId,
            kind,
            name,
            currency,
            signature,
            a.sourceUserId,
            autoPrepare,
          ],
        );
        return updated;
      },
    );
  }
  resolveDelivery(
    u: AuthenticatedUser,
    s: Scope,
    delivery: string,
    input: { delivered: boolean; reason: string },
  ) {
    return this.run(
      u,
      s,
      'REVIEW',
      'Resolve financial report notification',
      async ({ m, a }) => {
        if (typeof input?.delivered !== 'boolean')
          invalid('Record the verified transport outcome.');
        const reason = textValue(input.reason, 1000);
        const [r] = await m.query(
          "WITH updated AS (UPDATE finance_fr_deliveries d SET status=$3,delivered_at=CASE WHEN $4 THEN now() END,retry_at=now(),resolution=$5,resolved_by=$6,resolved_at=now() FROM finance_fr_schedules s WHERE s.id=d.schedule_id AND s.book_id=$1 AND d.id=$2 AND d.status='UNCERTAIN' RETURNING d.id,d.status) SELECT * FROM updated",
          [
            s.bookId,
            id(delivery),
            input.delivered ? 'DELIVERED' : 'RETRY',
            input.delivered,
            reason,
            a.naturalPersonId,
          ],
        );
        if (!r)
          throw new ConflictException(
            'Select a delivery awaiting acknowledgement.',
          );
        return r;
      },
    );
  }
  stop(u: AuthenticatedUser, s: Scope, schedule: string) {
    return this.run(
      u,
      s,
      'PREPARE',
      'Stop financial report distribution',
      async ({ m }) => {
        const [r] = await m.query(
          'WITH updated AS (UPDATE finance_fr_schedules SET active=false WHERE book_id=$1 AND id=$2 RETURNING id,active) SELECT * FROM updated',
          [s.bookId, id(schedule)],
        );
        if (!r) throw new NotFoundException();
        return r;
      },
    );
  }
}
