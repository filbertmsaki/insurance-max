import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { AuditService } from '../../../../shared/audit/audit.service';
import {
  FinanceLedgerFoundationService,
  type FoundationActor,
} from '../../accounting/general-ledger/finance-ledger-foundation.service';
import { FOUNDATION_CHECKS } from '../../accounting/general-ledger/finance-ledger-foundation.types';
import {
  recordGlDeployment,
  standardManualSourceExclusions,
} from '../../accounting/general-ledger/finance-gl-release';
import { workflowBook } from '../../accounting/general-ledger/finance-gl-voucher.service';
import { FinancePolicyService } from '../../governance/accounting-policies/finance-policy.service';
import { FinancePermissions } from '../../governance/finance-permissions/finance.permissions';
import {
  financeConfigurationHash,
  isFinanceDate,
  type FinanceConfigurationInput,
} from '../finance-configuration/finance-configuration.types';
import type { FinanceBookSelection } from '../finance-configuration/finance-scope.service';
import { canSelfReviewBook } from './finance-book-review';
import { FinanceSetupConfigurationService } from './finance-setup-configuration.service';
import { FINANCE_SETUP_CATALOG } from './finance-setup.catalog';
import { FinanceSetupService } from './finance-setup.service';
import {
  DEFERRED_INSURANCE_PRODUCT_SCOPE,
  setupHash,
  setupUuid,
  type FinanceSetupStep,
  type SetupEvidence,
} from './finance-setup.types';
import { buildStandardFinanceConfigurations } from './finance-standard-configurations';
import {
  STANDARD_MANUAL_LEDGER,
  standardManualCurrency,
  standardManualLedgerContext,
  standardManualPolicyDefinitions,
  standardManualPolicySummary,
} from './finance-standard-ledger';
import {
  standardBookAccounts,
  standardBookChart,
  standardBookInput,
  standardBookReason,
  standardBookRoles,
  standardCalendar,
  standardCostCentre,
  standardOperatingSettings,
  type StandardBookInput,
} from './finance-standard-book-input';
import { tanzaniaProfileIssues } from './tanzania-profile-review';

type Pin = { id: string; hash: string };
type BookSetupPackage = {
  id: string;
  input: StandardBookInput;
  confirmHash: string;
  preparerId: string;
  reviewerId: string;
  activationId: string | null;
};
const evidencePattern = /^Attach ([A-Z_]+) evidence\.$/;
const standardKey = 'STANDARD_BOOKKEEPING';
const manualPosting = {
  component: 'MANUAL',
  policyCode: 'AP-04.02',
  debitRoles: standardBookRoles,
  creditRoles: standardBookRoles,
};

function dayAfter(date: string) {
  return new Date(Date.parse(date + 'T00:00:00Z') + 86400000)
    .toISOString()
    .slice(0, 10);
}

@Injectable()
export class FinanceStandardBookService {
  constructor(
    private readonly setup: FinanceSetupService,
    private readonly audit: AuditService,
  ) {}

  private async latestPackage(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
  ): Promise<BookSetupPackage | undefined> {
    const [row] = await m.query(
      `SELECT id,input,confirm_hash AS "confirmHash",preparer_binding_id AS "preparerId",
        reviewer_binding_id AS "reviewerId",activation_id AS "activationId"
       FROM finance_book_setup_packages WHERE book_id=$1 AND company_id=$2 AND replaced_at IS NULL
       ORDER BY submitted_at DESC,id DESC LIMIT 1`,
      [scope.bookId, actor.sourceCompanyId],
    );
    return row;
  }

  private async releaseOfficers(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
  ): Promise<FoundationActor[]> {
    return m.query(
      `SELECT DISTINCT i.id AS "identityBindingId",i.subject_id AS "subjectId",i.natural_person_id AS "naturalPersonId",
          i.source_user_id AS "sourceUserId",i.source_company_id AS "sourceCompanyId",i.tenant_id AS "tenantId",'USER' AS kind
       FROM finance_foundation_identity_bindings i
       JOIN users u ON u.id::text=i.source_user_id::text AND u.status='active' AND u.deleted_at IS NULL
       JOIN company_users cu ON cu.user_id::text=i.source_user_id::text AND cu.company_id::text=i.source_company_id::text AND cu.status='active'
       JOIN finance_foundation_authorities a ON a.tenant_id=i.tenant_id AND a.legal_entity_id=i.legal_entity_id
         AND a.book_id=i.book_id AND a.subject_id=i.subject_id AND a.natural_person_id=i.natural_person_id
       WHERE i.tenant_id=$1 AND i.legal_entity_id=$2 AND i.book_id=$3 AND i.source_company_id=$4
         AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp() AND (i.valid_to IS NULL OR i.valid_to>statement_timestamp())
         AND a.capability='RELEASE' AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp()
         AND (a.valid_to IS NULL OR a.valid_to>statement_timestamp())`,
      [
        actor.tenantId,
        scope.legalEntityId,
        scope.bookId,
        actor.sourceCompanyId,
      ],
    );
  }

  private async source(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
  ) {
    const inventory = await this.setup.inventory(m, actor, scope);
    const [{ today }] = await m.query(
      "SELECT (statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date::text AS today",
    );
    const scopeIds = [actor.tenantId, scope.legalEntityId, scope.bookId];
    const companyId = actor.sourceCompanyId!;
    const officers = await this.releaseOfficers(m, actor, scope);
    const reviewer = officers.length === 1 ? officers[0] : undefined;
    const reviewerCanRelease =
      !!reviewer && (await this.setup.isCompanyAdmin(m, reviewer));
    const [preparer] = await m.query(
      `SELECT id FROM finance_configuration_authorities
       WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND subject_id=$4 AND natural_person_id=$5
         AND permission='PREPARE_CONFIG' AND state='ENABLED' AND revoked_at IS NULL
         AND valid_from<=statement_timestamp() AND (valid_to IS NULL OR valid_to>statement_timestamp())`,
      [...scopeIds, actor.subjectId, actor.naturalPersonId],
    );
    const isReviewer = reviewer?.identityBindingId === actor.identityBindingId;
    const selfReview =
      isReviewer && (await canSelfReviewBook(m, scope.bookId, actor));
    const branches: { id: string; code: string; name: string }[] =
      await m.query(
        "SELECT id,code,name FROM branches WHERE company_id=$1 AND status='active' AND deleted_at IS NULL ORDER BY code FOR SHARE",
        [companyId],
      );
    const [regulatoryProfile]: { yearEndMonth: number }[] = await m.query(
      `SELECT CASE financial_year_start_month
         WHEN 1 THEN 12 ELSE financial_year_start_month - 1 END AS "yearEndMonth"
       FROM company_regulatory_profiles
       WHERE company_id=$1 AND deleted_at IS NULL
         AND financial_year_start_month BETWEEN 1 AND 12
       FOR SHARE`,
      [companyId],
    );
    const appointments: {
      reference: string;
      role: string;
      maximum: string;
      until: string;
    }[] = await m.query(
      `SELECT authority_reference AS reference,role_code AS role,max_amount::text AS maximum,
        (valid_to AT TIME ZONE 'Africa/Dar_es_Salaam')::date::text AS until
        FROM finance_approval_mandates a WHERE a.tenant_id=$1 AND a.legal_entity_id=$2 AND a.book_id=$3 AND a.subject_id=$4 AND a.natural_person_id=$5
        AND a.currency='TZS' AND a.state='ENABLED' AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp() AND a.valid_to>statement_timestamp()
        AND EXISTS(SELECT 1 FROM roles r WHERE r.name=a.role_code AND (r.company_id::text=$6 OR (r.company_id IS NULL AND r.scope='tenant_template'))) FOR SHARE OF a`,
      [
        ...scopeIds,
        reviewer?.subjectId ?? null,
        reviewer?.naturalPersonId ?? null,
        companyId,
      ],
    );
    const [standardActive] = await m.query(
      `SELECT a.id,a.starts_on::text AS "startsOn",a.ends_before::text AS "endsBefore"
        FROM finance_operating_setups a JOIN finance_setup_versions v ON v.id=a.setup_id
        WHERE a.tenant_id=$1 AND a.legal_entity_id=$2 AND a.book_id=$3 AND a.company_id=$4 AND a.withdrawn_at IS NULL
        AND v.subject#>>'{input,answers,standardPackage}'='TZS_MANUAL_LEDGER_V1'
        AND finance_fin01_current(a.id)
        AND EXISTS(SELECT 1 FROM finance_foundation_deployments d WHERE d.book_id=a.book_id AND d.release_id=a.release_id AND d.action='ENABLE'
          AND d.sequence=(SELECT max(x.sequence) FROM finance_foundation_deployments x WHERE x.book_id=a.book_id))
        AND EXISTS(SELECT 1 FROM finance_gl_deployments d WHERE d.book_id=a.book_id AND d.release_id=a.release_id AND d.action='ENABLE'
          AND d.sequence=(SELECT max(x.sequence) FROM finance_gl_deployments x WHERE x.book_id=a.book_id))`,
      [...scopeIds, companyId],
    );
    const [{ existing }] = await m.query(
      `SELECT (EXISTS(SELECT 1 FROM finance_operating_setups WHERE company_id=$4 AND book_role='PRIMARY' AND withdrawn_at IS NULL)
        OR EXISTS(SELECT 1 FROM finance_foundation_documents WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3)
        OR EXISTS(SELECT 1 FROM finance_policy_versions WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3)
        OR EXISTS(SELECT 1 FROM finance_configuration_releases WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND configuration_key=$5)) AS existing`,
      [...scopeIds, companyId, standardKey],
    );
    const authorization =
      appointments.length === 1 ? appointments[0] : undefined;
    if (authorization?.maximum.includes('.'))
      authorization.maximum = authorization.maximum
        .replace(/0+$/, '')
        .replace(/\.$/, '');
    const available =
      inventory.book.jurisdiction_code === 'TZ' &&
      inventory.book.business_profile === 'GENERAL_INSURER' &&
      inventory.company.company_type === 'INSURANCE_COMPANY' &&
      inventory.company.default_currency === 'TZS' &&
      reviewerCanRelease &&
      (!!preparer || isReviewer) &&
      !!authorization &&
      !existing &&
      inventory.book.state === 'DRAFT';
    const evidenceCheck = inventory.tanzaniaSource
      ? tanzaniaProfileIssues(inventory.company, inventory.tanzaniaSource, {
          purpose: 'COMPANY_SETUP',
          step: 'G04-01',
          version: 1,
          effectiveFrom: today,
          effectiveTo: dayAfter(today),
          answers: {},
          dependencies: [],
          evidence: [],
        })
      : ['Complete the company’s Tanzania legal records.'];
    const companyIssues = evidenceCheck.filter(
      (issue) => !evidencePattern.test(issue),
    );
    if (
      inventory.reportingEntity?.legal_name.trim().toUpperCase() !==
      inventory.company.name.trim().toUpperCase()
    )
      companyIssues.push(
        'Align the accounting entity name with the registered company name in Company legal records.',
      );
    const legalPurposes = [
      ...new Set(
        evidenceCheck.flatMap(
          (issue) => evidencePattern.exec(issue)?.[1] ?? [],
        ),
      ),
    ];
    return {
      inventory,
      today: today as string,
      branches,
      defaultYearEndMonth: regulatoryProfile?.yearEndMonth,
      companyIssues,
      legalPurposes,
      authorization,
      reviewer,
      canPrepare: !!preparer,
      canReview: isReviewer,
      selfReview,
      available,
      standardActive,
    };
  }

  async describe(actor: FoundationActor, scope: FinanceBookSelection) {
    return this.setup.withAccess(
      actor,
      scope,
      'READ',
      FinancePermissions.FOUNDATION_READ,
      async (m) => {
        const source = await this.source(m, actor, scope);
        const {
          available,
          standardActive,
          today,
          branches,
          defaultYearEndMonth,
          authorization,
          companyIssues,
          legalPurposes,
        } = source;
        const submitted = available
          ? await this.latestPackage(m, actor, scope)
          : undefined;
        return {
          available,
          standardActive,
          today,
          branches,
          defaultYearEndMonth,
          authorization,
          companyIssues,
          legalPurposes,
          accounts: standardBookAccounts,
          canPrepare: available && source.canPrepare,
          canReview: available && source.canReview,
          selfReview: source.selfReview,
          submitted: submitted
            ? {
                id: submitted.id,
                input: submitted.input,
                confirmHash: submitted.confirmHash,
              }
            : null,
          reason:
            available || standardActive
              ? undefined
              : 'The starter package needs an unused TZS general insurer book with a current Finance preparer and release officer. Open Advanced settings to continue an existing setup.',
        };
      },
    );
  }

  private async plan(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: StandardBookInput,
  ) {
    const source = await this.source(m, actor, scope);
    if (!source.available || !source.authorization || !source.reviewer)
      throw new ForbiddenException(
        'The selected book and appointment are not eligible for standard setup.',
      );
    const { inventory, today, authorization } = source;
    const cutoverDate = input.cutoverDate ?? today;
    const calendar = standardCalendar(cutoverDate, input.yearEndMonth);
    const expiryDates = [
      inventory.legalIdentifiers.expiresOn,
      ...(inventory.tanzaniaSource?.profile?.licenceCycle ===
      'ANNUAL_MAINTENANCE'
        ? [inventory.tanzaniaSource.profile.maintenanceThrough]
        : []),
    ];
    const endDates = [
      calendar.periods[11].to,
      authorization.until,
      ...expiryDates.filter(isFinanceDate).map(dayAfter),
    ];
    const effectiveTo = endDates.filter(isFinanceDate).sort()[0];
    const issues = [...source.companyIssues];
    if (
      source.defaultYearEndMonth !== undefined &&
      input.yearEndMonth !== source.defaultYearEndMonth
    )
      issues.push(
        'Use the financial year-end in the company’s regulatory settings. Refresh setup if those settings changed.',
      );
    if (cutoverDate < today)
      issues.push('Choose today or a future cutover date.');
    if (effectiveTo <= cutoverDate)
      issues.push(
        'Renew the company licence or the Finance appointment before setting up the book.',
      );
    if (!source.branches.some((branch) => branch.id === input.branchId))
      issues.push('Choose an active company branch for manual journals.');
    const document = (
      id: string | undefined,
      purpose: string,
    ): SetupEvidence | undefined => {
      if (!id) return undefined;
      const row = inventory.documents.find(
        (d: any) =>
          d.version_id === id &&
          d.status === 'AVAILABLE' &&
          d.version_status === 'AVAILABLE',
      );
      return row
        ? { id, documentId: row.id, hash: row.sha256_hash, purpose }
        : undefined;
    };
    const attached = input.legalDocuments !== undefined;
    const legal = source.legalPurposes.flatMap((purpose) => {
      const reference = document(input.legalDocuments?.[purpose], purpose);
      return reference ? [reference] : [];
    });
    const approval = document(input.approvalDocument, 'COMPLETION');
    const opening = document(input.openingDocument, 'RECONCILIATION');
    if (attached && !approval)
      issues.push(
        'Select the company’s approved manual bookkeeping package document.',
      );
    if (attached && !opening)
      issues.push('Select the signed opening balance and cutover evidence.');
    if (inventory.tanzaniaSource)
      issues.push(
        ...tanzaniaProfileIssues(
          inventory.company,
          inventory.tanzaniaSource,
          {
            purpose: 'COMPANY_SETUP',
            step: 'G04-01',
            version: 1,
            effectiveFrom: cutoverDate,
            effectiveTo,
            answers: {},
            dependencies: [],
            evidence: legal,
          },
          attached,
        ),
      );
    const dates = { from: cutoverDate, to: effectiveTo };
    const confirmHash = issues.length
      ? undefined
      : financeConfigurationHash({
          scope,
          input: { ...input, cutoverDate },
          dates,
          company: inventory.company,
          reportingEntity: inventory.reportingEntity,
          legalMaster: inventory.tanzaniaSource,
          documents: attached ? [...legal, approval, opening] : [],
          authorization,
          reviewerId: source.reviewer.identityBindingId,
          defaultYearEndMonth: source.defaultYearEndMonth ?? null,
          accounts: inventory.accounts,
          template: {
            package: STANDARD_MANUAL_LEDGER,
            accounts: standardBookAccounts,
            calendar,
            currency: standardManualCurrency,
            policies: standardManualPolicySummary,
            operating: standardOperatingSettings(
              authorization.role,
              authorization.maximum,
            ),
          },
        });
    return {
      issues: [...new Set(issues)],
      confirmHash,
      dates,
      legal,
      approval,
      opening,
      calendar,
      source,
      attached,
    };
  }

  async check(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    value: unknown,
  ) {
    const input = standardBookInput(value);
    return this.setup.withAccess(
      actor,
      scope,
      'READ',
      FinancePermissions.FOUNDATION_READ,
      async (m) => {
        const result = await this.plan(m, actor, scope, input);
        return {
          ...result.dates,
          issues: result.issues,
          confirmHash: result.confirmHash,
          products: [],
          policies: result.confirmHash
            ? standardManualPolicySummary
            : undefined,
        };
      },
    );
  }

  async submitPackage(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    value: unknown,
    confirmHash: unknown,
  ) {
    const input = standardBookInput(value);
    return this.setup
      .withAccess(
        actor,
        scope,
        'PREPARE_CONFIG',
        FinancePermissions.SETUP_PREPARE,
        async (m) => {
          const plan = await this.plan(m, actor, scope, input);
          const reviewer = plan.source.reviewer!;
          if (
            plan.source.selfReview ||
            reviewer.naturalPersonId === actor.naturalPersonId ||
            reviewer.subjectId === actor.subjectId
          )
            throw new ForbiddenException(
              'An independent release officer must review this package.',
            );
          this.confirmPlan(plan, confirmHash);
          const existing = await this.latestPackage(m, actor, scope);
          if (
            existing &&
            existing.confirmHash === confirmHash &&
            existing.preparerId === actor.identityBindingId
          )
            return { id: existing.id, confirmHash };
          if (existing && !existing.activationId)
            await m.query(
              'UPDATE finance_book_setup_packages SET replaced_at=clock_timestamp() WHERE id=$1',
              [existing.id],
            );
          const [record] = await m.query(
            `INSERT INTO finance_book_setup_packages(book_id,company_id,preparer_binding_id,reviewer_binding_id,input,confirm_hash)
         VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
            [
              scope.bookId,
              actor.sourceCompanyId,
              actor.identityBindingId,
              reviewer.identityBindingId,
              { ...input, cutoverDate: plan.dates.from },
              confirmHash,
            ],
          );
          return { id: record.id, confirmHash };
        },
      )
      .catch(this.handleConcurrentChange);
  }

  async approvePackage(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: unknown,
    confirmHash: unknown,
  ) {
    if (!setupUuid(id) || !setupHash(confirmHash))
      throw new ConflictException(
        'Open the submitted accounting book package before approving it.',
      );
    return this.setup
      .withAccess(
        actor,
        scope,
        'RELEASE',
        FinancePermissions.FOUNDATION_RELEASE,
        async (m) => {
          await m.query("SET LOCAL TIME ZONE 'Africa/Dar_es_Salaam'");
          await this.lockCutover(m, actor);
          const submitted = await this.latestPackage(m, actor, scope);
          if (
            !submitted ||
            submitted.id !== id ||
            submitted.confirmHash !== confirmHash
          )
            throw new ConflictException(
              'The setup package changed. Refresh and review the latest submission.',
            );
          if (submitted.reviewerId !== actor.identityBindingId)
            throw new ForbiddenException(
              'Only the appointed release officer can approve this package.',
            );
          const current = await this.source(m, actor, scope);
          if (
            submitted.activationId &&
            current.standardActive?.id === submitted.activationId
          )
            return { ...current.standardActive, deployment: 'MANUAL' };
          const ledger = new FinanceLedgerFoundationService(
            m as unknown as DataSource,
          );
          const [binding] = await m.query(
            `SELECT source_user_id FROM finance_foundation_identity_bindings
         WHERE id=$1 AND book_id=$2 AND source_company_id=$3`,
            [submitted.preparerId, scope.bookId, actor.sourceCompanyId],
          );
          if (!binding)
            throw new ForbiddenException(
              'The package preparer is no longer appointed to this book.',
            );
          const preparer = await ledger.resolveIdentity(
            { id: binding.source_user_id, companyId: actor.sourceCompanyId },
            scope,
            m,
          );
          if (
            preparer.identityBindingId !== submitted.preparerId ||
            preparer.naturalPersonId === actor.naturalPersonId ||
            preparer.subjectId === actor.subjectId
          )
            throw new ForbiddenException(
              'The original preparer and release officer must still be independently appointed.',
            );
          const input = standardBookInput(submitted.input);
          const plan = await this.plan(m, preparer, scope, input);
          if (
            plan.source.reviewer?.identityBindingId !== actor.identityBindingId
          )
            throw new ForbiddenException(
              'The release appointment changed. Submit a new package.',
            );
          this.confirmPlan(plan, confirmHash, true);
          const active = await this.apply(
            m,
            preparer,
            scope,
            input,
            plan,
            actor,
          );
          await m.query(
            'UPDATE finance_book_setup_packages SET activation_id=$2 WHERE id=$1',
            [submitted.id, active.id],
          );
          return active;
        },
      )
      .catch(this.handleConcurrentChange);
  }

  private confirmPlan(
    plan: Awaited<ReturnType<FinanceStandardBookService['plan']>>,
    confirmHash: unknown,
    activate = false,
  ) {
    if (plan.issues.length)
      throw new ConflictException({
        message: 'Complete the company and opening records before continuing.',
        issues: plan.issues,
      });
    if (!setupHash(confirmHash) || plan.confirmHash !== confirmHash)
      throw new ConflictException(
        'Company records changed. Review the updated setup before continuing.',
      );
    if (activate && plan.dates.from > plan.source.today)
      throw new ConflictException(
        'Activate the book on its approved cutover date.',
      );
  }

  private lockCutover(m: EntityManager, actor: FoundationActor) {
    return m.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `Standard finance book/${actor.sourceCompanyId}`,
    ]);
  }

  private handleConcurrentChange(error: unknown): never {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      ['40001', '40P01', '23505'].includes(String(error.code))
    )
      throw new ConflictException(
        'The book changed while setup was running. Refresh its current status before retrying.',
      );
    throw error;
  }

  async activate(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    value: unknown,
    confirmHash: unknown,
  ) {
    const input = standardBookInput(value);
    if (!setupHash(confirmHash))
      throw new ConflictException(
        'Review the exact proposed setup before activating the book.',
      );
    return this.setup
      .withAccess(
        actor,
        scope,
        'RELEASE',
        FinancePermissions.FOUNDATION_RELEASE,
        async (m) => {
          await m.query("SET LOCAL TIME ZONE 'Africa/Dar_es_Salaam'");
          await this.lockCutover(m, actor);
          const current = await this.source(m, actor, scope);
          if (current.standardActive)
            return { ...current.standardActive, deployment: 'MANUAL' };
          if (!current.selfReview)
            throw new ForbiddenException(
              'Submit the package for review by the appointed release officer.',
            );
          const plan = await this.plan(m, actor, scope, input);
          this.confirmPlan(plan, confirmHash, true);
          return this.apply(m, actor, scope, input, plan);
        },
      )
      .catch(this.handleConcurrentChange);
  }

  private async apply(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: StandardBookInput,
    plan: Awaited<ReturnType<FinanceStandardBookService['plan']>>,
    reviewer = actor,
  ) {
    const { approval, opening, calendar, confirmHash, attached } = plan;
    const { authorization, inventory } = plan.source;
    if (!confirmHash || !authorization || (attached && (!approval || !opening)))
      throw new ConflictException(
        'Review the current accounting book setup before activating.',
      );
    const openingEvidenceHash = opening?.hash ?? confirmHash;
    const openingReference = opening
      ? 'Approved account-by-account opening and source reconciliation'
      : 'Opening balances recorded and reviewed in Standard Book Setup';
    const { from: effectiveFrom, to: effectiveTo } = plan.dates;
    const ledger = new FinanceLedgerFoundationService(
      m as unknown as DataSource,
    );
    const setup = new FinanceSetupService(m, ledger);
    const configuration = new FinanceSetupConfigurationService(
      m as unknown as DataSource,
      setup,
      this.audit,
    );
    const policies = new FinancePolicyService(m);
    const policyScope = { tenantId: actor.tenantId, ...scope };
    const sourceCompanyId = actor.sourceCompanyId!;
    const ids = [actor.tenantId, scope.legalEntityId, scope.bookId];
    const dependencies: Pin[] = [];
    const scopeReason = opening
      ? 'Manual TZS bookkeeping, with opening balances certified at cutover and no automated source posting.'
      : 'Manual TZS bookkeeping, with opening balances recorded at cutover and no automated source posting.';
    const step = async (
      name: FinanceSetupStep,
      answers: Record<string, unknown>,
      evidence: SetupEvidence[],
    ) => {
      const [{ version }] = await m.query(
        'SELECT COALESCE(max(version),0)::int+1 AS version FROM finance_setup_versions WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND step=$4',
        [...ids, name],
      );
      const saved = await setup.create(
        actor,
        scope,
        {
          purpose: 'COMPANY_SETUP',
          step: name,
          version,
          effectiveFrom,
          effectiveTo,
          answers,
          evidence,
          dependencies,
        },
        standardBookReason,
        standardBookReason,
        attached
          ? undefined
          : {
              confirmationHash: confirmHash,
              ...(name === 'G04-01' && { opening: input.opening }),
            },
      );
      if (saved.state !== 'SUBMITTED')
        throw new ConflictException({
          message: 'The standard book needs an update before activation.',
          issues: saved.issues,
        });
      await setup.transition(
        reviewer,
        scope,
        saved.id,
        saved.subjectHash,
        'REVIEW_INACTIVE',
        standardBookReason,
      );
      const pin = { id: saved.id, hash: saved.subjectHash };
      dependencies.push(pin);
      return pin;
    };
    const approved = (purpose: string) =>
      approval ? [{ ...approval, purpose }] : [];
    const config = async (definition: FinanceConfigurationInput) => {
      const saved = await configuration.createConfiguration(
        actor,
        scope,
        definition,
        standardBookReason,
      );
      const pin = { id: saved.id, hash: saved.release_hash };
      await configuration.configurationDecision(
        actor,
        scope,
        pin.id,
        pin.hash,
        'SUBMIT',
        standardBookReason,
      );
      await configuration.configurationDecision(
        reviewer,
        scope,
        pin.id,
        pin.hash,
        'REVIEW_INACTIVE',
        standardBookReason,
      );
      return pin;
    };
    await step(
      'G04-01',
      { productIds: [], productScope: DEFERRED_INSURANCE_PRODUCT_SCOPE },
      plan.legal,
    );
    await step(
      'G04-02',
      {
        preparerBindingId: actor.identityBindingId,
        reviewerBindingId: reviewer.identityBindingId,
        appointmentReference: authorization.reference,
        segregationOfDuties:
          reviewer.identityBindingId === actor.identityBindingId
            ? 'Use the expressly authorized single-administrator appointment and record each decision separately.'
            : 'The appointed preparer submits the package. The independent release officer reviews and activates it.',
      },
      approved('APPOINTMENT'),
    );
    const currency = {
      ...standardManualCurrency,
      bookRole: 'PRIMARY',
      accountingBasis: 'OPERATIONAL_BRIDGE',
      functionalCurrencyRationale:
        'The approved scope covers TZS-denominated manual bookkeeping and TZS presentation.',
    };
    const assessment = await step(
      'G04-03',
      currency,
      approved('ACCOUNTING_ASSESSMENT'),
    );
    const approvalEvidenceHash = approval?.hash ?? assessment.hash;
    const review = async (record: { id: string; subjectHash: string }) => {
      await ledger.reviewDocument(
        reviewer,
        scope,
        record.id,
        record.subjectHash,
        'REVIEWED',
        approvalEvidenceHash,
        standardBookReason,
      );
      return record;
    };
    await step('G04-04', calendar, approved('CALENDAR'));
    const [{ version: mappingVersion }] = await m.query(
      'SELECT COALESCE(max(mapping_version),0)::int+1 AS version FROM finance_legal_entity_source_maps WHERE tenant_id=$1 AND legal_entity_id=$2 AND source_company_id=$3 AND legal_role=$4',
      [actor.tenantId, scope.legalEntityId, sourceCompanyId, 'GENERAL_INSURER'],
    );
    const sourceMap = await configuration.createSourceMap(
      actor,
      scope,
      {
        version: mappingVersion,
        legalRole: 'GENERAL_INSURER',
        effectiveFrom,
        effectiveTo,
      },
      standardBookReason,
    );
    await configuration.claimSourceRead(
      reviewer,
      scope,
      sourceMap.map.id,
      sourceMap.hash,
      standardBookReason,
    );
    await step(
      'G04-05',
      {
        sourceMapIds: [sourceMap.map.id],
        cutoffDate: effectiveFrom,
        populationEvidenceHash: openingEvidenceHash,
        reconciliationProcedure: opening
          ? 'Use the approved reconciliation and cutover evidence to certify each opening account. Existing source transactions remain in their historical systems.'
          : 'Review the opening accounts entered for the cutover date. Existing source transactions remain in their historical systems.',
      },
      opening ? [{ ...opening, purpose: 'POPULATION' }] : [],
    );

    const configInputs = {
      companyId: sourceCompanyId,
      effectiveFrom,
      effectiveTo,
      sourceMap: { id: sourceMap.map.id, hash: sourceMap.hash },
      branchIds: [input.branchId],
      currencyAssessment: { ...assessment, answers: currency },
      approval: { roleCode: authorization.role, requiredCheckers: 1 as const },
      manualPosting,
    };
    const chart = await config({
      kind: 'ACCOUNT_ROLES',
      key: standardKey,
      version: 1,
      effectiveFrom,
      effectiveTo,
      dependencyRefs: ['DEC-01', 'DEC-05', 'DEC-06', 'DEC-12', 'DEC-15'],
      payload: standardBookChart(sourceMap.map.id, inventory.accounts),
    });
    const pins = new Map<FinanceConfigurationInput['kind'], Pin>([
      ['ACCOUNT_ROLES', chart],
    ]);
    for (const definition of buildStandardFinanceConfigurations(configInputs))
      pins.set(definition.kind, await config(definition));
    const routing = {
      eventContract: pins.get('EVENT_CONTRACTS')!,
      sourceAssociation: pins.get('SOURCE_ASSOCIATIONS')!,
    };
    const route = buildStandardFinanceConfigurations({
      ...configInputs,
      routing,
    }).find((row) => row.kind === 'EVENT_ROUTES')!;
    pins.set('EVENT_ROUTES', await config(route));
    const dimensions = pins.get('DIMENSIONS')!;
    await step(
      'G04-06',
      {
        chartReleaseId: chart.id,
        chartReleaseHash: chart.hash,
        dimensionReleaseId: dimensions.id,
        dimensionReleaseHash: dimensions.hash,
        departmentIds: [],
        costCentres: [standardCostCentre],
        businessDimensionsReviewed: true,
        mappingReview:
          'Historical accounts are held. Reviewed manual postings use the new chart, selected branch and Finance cost centre.',
      },
      approved('CHART'),
    );
    await step(
      'G04-07',
      {
        ...standardOperatingSettings(authorization.role, authorization.maximum),
        standardPackage: STANDARD_MANUAL_LEDGER,
        configurationPins: [...pins.values()],
      },
      approved('CONFIGURATION'),
    );

    const context = standardManualLedgerContext({
      sourceCompanyId,
      effectiveFrom,
      effectiveTo,
      chartReleaseId: chart.id,
      chartReleaseHash: chart.hash,
      roles: standardBookRoles,
      assessmentReference: currency.functionalCurrencyRationale,
      assessmentEvidenceHash: approvalEvidenceHash,
    });
    const definitions = standardManualPolicyDefinitions(
      context,
      approval
        ? {
            documentId: approval.documentId,
            versionId: approval.id,
            hash: approval.hash,
          }
        : assessment,
    );
    const standardAssessment = approval ? undefined : assessment;
    const reviewedPolicies = new Map<string, Pin & { treatment: string }>();
    for (const definition of definitions) {
      const policy = await configuration.createPolicy(
        actor,
        scope,
        definition,
        standardAssessment,
      );
      for (const action of ['CONFIGURE', 'VALIDATE', 'APPROVE'] as const)
        await configuration.policyDecision(
          action === 'CONFIGURE' ? actor : reviewer,
          scope,
          policy.id,
          policy.definitionHash,
          action,
          approvalEvidenceHash,
          standardBookReason,
          standardAssessment,
        );
      reviewedPolicies.set(definition.policyCode, {
        id: policy.id,
        hash: policy.definitionHash,
        treatment: definition.treatment,
      });
    }
    const defer = ({ id }: { id: string }) => ({
      id,
      disposition: 'DEFERRED',
      reason:
        'Held outside the approved manual bookkeeping release; complete the applicable specialist review before use.',
    });
    await step(
      'G04-08',
      {
        policyDecisions: FINANCE_SETUP_CATALOG.policies.map(({ id }) => {
          const policy = reviewedPolicies.get(id);
          return policy
            ? {
                id,
                disposition: 'PROPOSED_TREATMENT',
                selection: policy.treatment,
                policyVersionId: policy.id,
                policyVersionHash: policy.hash,
                reason: scopeReason,
              }
            : defer({ id });
        }),
        decisionSelections: FINANCE_SETUP_CATALOG.decisions.map(defer),
      },
      approved('POLICY_REVIEW'),
    );

    const settings = await review(
      await ledger.prepareCurrencyContext(
        actor,
        scope,
        {
          ...context,
          policyPins: [...reviewedPolicies.values()].map(({ id, hash }) => ({
            id,
            hash,
          })),
        },
        standardBookReason,
      ),
    );
    const contextPin = {
      contextId: settings.id,
      contextHash: settings.subjectHash,
    };
    const openingInput = {
      ...contextPin,
      date: effectiveFrom,
      balances:
        input.opening.mode === 'ZERO'
          ? standardBookAccounts.map(({ code }) => ({
              accountCode: code,
              signedBalance: '0',
            }))
          : input.opening.balances,
      sourceReference: openingReference,
      sourceEvidenceHash: openingEvidenceHash,
      explicitZeroReason:
        input.opening.mode === 'ZERO' ? input.opening.reason : null,
    };
    await ledger.createPeriod(
      reviewer,
      scope,
      {
        code: 'STANDARD_REHEARSAL',
        mode: 'VALIDATION',
        from: effectiveFrom,
        to: effectiveTo,
      },
      openingEvidenceHash,
      standardBookReason,
    );
    const rehearsal = await review(
      await ledger.prepareOpening(
        actor,
        scope,
        { ...openingInput, mode: 'VALIDATION' },
        undefined,
        standardBookReason,
      ),
    );
    const acceptance = await review(
      await ledger.prepareAcceptance(
        actor,
        scope,
        {
          ...contextPin,
          openingId: rehearsal.id,
          openingHash: rehearsal.subjectHash,
          from: effectiveFrom,
          to: effectiveTo,
          checks: FOUNDATION_CHECKS.map((code) => ({
            code,
            evidenceHash: openingEvidenceHash,
            reference: opening
              ? 'Approved manual cutover safeguards and reconciled opening certificate'
              : openingReference,
          })),
          compatibilityEvidenceHash: openingEvidenceHash,
          historicalProtectionHash: openingEvidenceHash,
          scopeReference: scopeReason,
        },
        undefined,
        standardBookReason,
      ),
    );
    await step(
      'G04-09',
      {
        environment: 'ISOLATED_VALIDATION_LEDGER',
        standardPackage: STANDARD_MANUAL_LEDGER,
        result: 'PASS',
        checksPassed: 1,
        paidInvoicesUnchanged: true,
        existingAccessUnchanged: true,
        policyActivations: 0,
        bookActivations: 0,
        sourceFinancialWrites: 0,
        reconciliationEvidenceHash: openingEvidenceHash,
        reviewedRehearsalId: acceptance.id,
        reviewedRehearsalHash: acceptance.subjectHash,
      },
      opening ? [opening] : [],
    );
    const completion = await step(
      'G04-10',
      {
        standardPackage: STANDARD_MANUAL_LEDGER,
        completionStatement: scopeReason,
        remainingRestrictions:
          'Automatic insurance and cash posting, foreign currency and statutory or IFRS reporting require their own approved setup.',
      },
      approval ? [approval] : [],
    );
    const liveOpening = await review(
      await ledger.prepareOpening(
        actor,
        scope,
        { ...openingInput, mode: 'LIVE' },
        undefined,
        standardBookReason,
      ),
    );
    const release = await ledger.prepareRelease(
      actor,
      scope,
      {
        ...contextPin,
        acceptanceId: acceptance.id,
        acceptanceHash: acceptance.subjectHash,
        activeFrom: effectiveFrom,
        activeTo: effectiveTo,
        sourceReconciliationHash: openingEvidenceHash,
        openingId: liveOpening.id,
        openingHash: liveOpening.subjectHash,
        historicalProtectionHash: openingEvidenceHash,
        authorityReference: authorization.reference,
      },
      undefined,
      standardBookReason,
    );
    await ledger.reviewDocument(
      reviewer,
      scope,
      release.id,
      release.subjectHash,
      'APPROVED',
      approvalEvidenceHash,
      standardBookReason,
    );
    const active = await setup.activateBook(reviewer, scope, {
      setupId: completion.id,
      setupHash: completion.hash,
      releaseId: release.id,
      releaseHash: release.subjectHash,
      reason: standardBookReason,
    });
    for (const policy of reviewedPolicies.values())
      await policies.transition(
        policyScope,
        reviewer,
        policy.id,
        policy.hash,
        'ACTIVATE',
        acceptance.subjectHash,
        standardBookReason,
      );
    await ledger.deployment(
      reviewer,
      scope,
      release.id,
      release.subjectHash,
      'ENABLE',
      standardBookReason,
    );
    await recordGlDeployment(
      m,
      reviewer,
      await workflowBook(m, reviewer, scope),
      {
        action: 'ENABLE',
        releaseId: release.id,
        evidence: opening
          ? {
              id: opening.id,
              documentId: opening.documentId,
              hash: opening.hash,
            }
          : null,
        excludedSources: standardManualSourceExclusions(
          'Approved manual cutover retains all legacy transactions and excludes native sources from this book.',
        ),
        previousSequence: null,
      },
      standardBookReason,
      opening ? undefined : completion,
    );
    return { ...active, deployment: 'MANUAL' };
  }
}
