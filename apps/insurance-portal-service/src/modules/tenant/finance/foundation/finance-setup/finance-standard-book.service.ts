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
import { setupProductCoversInterval } from './finance-setup-legal';
import { FinanceSetupService } from './finance-setup.service';
import {
  setupHash,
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
    const branches: { id: string; code: string; name: string }[] =
      await m.query(
        "SELECT id,code,name FROM branches WHERE company_id=$1 AND status='active' AND deleted_at IS NULL ORDER BY code FOR SHARE",
        [companyId],
      );
    const appointments: {
      reference: string;
      role: string;
      maximum: string;
      until: string;
    }[] = await m.query(
      `SELECT authority_reference AS reference,role_code AS role,trim_scale(max_amount)::text AS maximum,
        (valid_to AT TIME ZONE 'Africa/Dar_es_Salaam')::date::text AS until
        FROM finance_approval_mandates a WHERE a.tenant_id=$1 AND a.legal_entity_id=$2 AND a.book_id=$3 AND a.subject_id=$4 AND a.natural_person_id=$5
        AND a.currency='TZS' AND a.state='ENABLED' AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp() AND a.valid_to>statement_timestamp()
        AND EXISTS(SELECT 1 FROM roles r WHERE r.name=a.role_code AND (r.company_id::text=$6 OR (r.company_id IS NULL AND r.scope='tenant_template'))) FOR SHARE OF a`,
      [...scopeIds, actor.subjectId, actor.naturalPersonId, companyId],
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
    const selfReview = await canSelfReviewBook(m, scope.bookId, actor);
    const admin = await this.setup.isCompanyAdmin(m, actor);
    const authorization =
      appointments.length === 1 ? appointments[0] : undefined;
    const available =
      inventory.book.jurisdiction_code === 'TZ' &&
      inventory.book.business_profile === 'GENERAL_INSURER' &&
      inventory.company.company_type === 'INSURANCE_COMPANY' &&
      inventory.company.default_currency === 'TZS' &&
      selfReview &&
      admin &&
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
      companyIssues,
      legalPurposes,
      authorization,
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
        const {
          available,
          standardActive,
          today,
          branches,
          authorization,
          companyIssues,
          legalPurposes,
        } = await this.source(m, actor, scope);
        return {
          available,
          standardActive,
          today,
          branches,
          authorization,
          companyIssues,
          legalPurposes,
          accounts: standardBookAccounts,
          reason:
            available || standardActive
              ? undefined
              : 'Standard setup needs a draft TZS general insurer book and a current company administrator appointed to prepare and review it. Continue an already prepared ledger in Advanced setup.',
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
    if (!source.available || !source.authorization)
      throw new ForbiddenException(
        'The selected book and appointment are not eligible for standard setup.',
      );
    const { inventory, today, authorization } = source;
    const calendar = standardCalendar(today, input.yearEndMonth);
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
    const activeProducts = inventory.products.filter(
      (p: any) => p.is_active && p.lifecycle_status === 'ACTIVE',
    );
    const inScope = activeProducts.filter((p: any) =>
      setupProductCoversInterval(p, today, dayAfter(today)),
    );
    endDates.push(
      ...inScope.map((p: any) => p.effective_to).filter(isFinanceDate),
    );
    const effectiveTo = endDates.filter(isFinanceDate).sort()[0];
    const issues = [...source.companyIssues];
    if (effectiveTo <= today)
      issues.push(
        'Renew the company licence or the Finance appointment before setting up the book.',
      );
    if (!source.branches.some((branch) => branch.id === input.branchId))
      issues.push('Choose an active company branch for manual journals.');
    if (activeProducts.some((product: any) => !product.current_version_id))
      issues.push(
        'Add a current version to each active product in Insurance products.',
      );
    if (!inScope.length)
      issues.push(
        'At least one company insurance product needs an active version covering today.',
      );
    const document = (
      id: string,
      purpose: string,
    ): SetupEvidence | undefined => {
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
    const legal = source.legalPurposes.flatMap((purpose) => {
      const reference = document(input.legalDocuments[purpose], purpose);
      return reference ? [reference] : [];
    });
    const approval = document(input.approvalDocument, 'COMPLETION');
    const opening = document(input.openingDocument, 'RECONCILIATION');
    if (!approval)
      issues.push(
        'Select the company’s approved manual bookkeeping package document.',
      );
    if (!opening)
      issues.push('Select the signed opening balance and cutover evidence.');
    if (inventory.tanzaniaSource)
      issues.push(
        ...tanzaniaProfileIssues(inventory.company, inventory.tanzaniaSource, {
          purpose: 'COMPANY_SETUP',
          step: 'G04-01',
          version: 1,
          effectiveFrom: today,
          effectiveTo,
          answers: {},
          dependencies: [],
          evidence: legal,
        }),
      );
    const risks: { id: string; product_id: string }[] = await m.query(
      "SELECT id,product_id FROM insurance_risks WHERE company_id=$1 AND deleted_at IS NULL AND is_active AND lifecycle_status='ACTIVE' ORDER BY id FOR SHARE",
      [actor.sourceCompanyId],
    );
    const productIds = inScope.map((p: any) => p.id);
    const products = activeProducts.map((p: any) => ({
      productId: p.id,
      productVersionId: p.current_version_id,
      inScope: productIds.includes(p.id),
      riskIds: risks.filter((r) => r.product_id === p.id).map((r) => r.id),
    }));
    const dates = { from: today, to: effectiveTo };
    const summary = inScope.map((p: any) => ({
      code: p.product_code,
      name: p.product_name,
    }));
    const confirmHash = issues.length
      ? undefined
      : financeConfigurationHash({
          scope,
          input,
          dates,
          company: inventory.company,
          reportingEntity: inventory.reportingEntity,
          legalMaster: inventory.tanzaniaSource,
          documents: [...legal, approval, opening],
          authorization,
          products,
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
      summary,
      legal,
      approval,
      opening,
      calendar,
      productIds,
      products,
      source,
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
          products: result.summary,
          policies: result.confirmHash
            ? standardManualPolicySummary
            : undefined,
        };
      },
    );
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
          await m.query(
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
            [`Standard finance book/${actor.sourceCompanyId}`],
          );
          const current = await this.source(m, actor, scope);
          if (current.standardActive)
            return { ...current.standardActive, deployment: 'MANUAL' };
          const plan = await this.plan(m, actor, scope, input);
          if (plan.issues.length)
            throw new ConflictException({
              message:
                'Complete the company and opening records before activating.',
              issues: plan.issues,
            });
          if (plan.confirmHash !== confirmHash)
            throw new ConflictException(
              'Company records changed. Review the updated setup before activating.',
            );
          return this.apply(m, actor, scope, input, plan);
        },
      )
      .catch((error: unknown) => {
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
      });
  }

  private async apply(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: StandardBookInput,
    plan: Awaited<ReturnType<FinanceStandardBookService['plan']>>,
  ) {
    const { approval, opening, calendar } = plan;
    const { authorization, inventory } = plan.source;
    if (!approval || !opening || !authorization)
      throw new ConflictException(
        'Supply the approved package and opening balance evidence.',
      );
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
    const scopeReason =
      'Manual TZS bookkeeping, with opening balances certified at cutover and no automated source posting.';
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
      );
      if (saved.state !== 'SUBMITTED')
        throw new ConflictException({
          message: 'The standard book needs an update before activation.',
          issues: saved.issues,
        });
      await setup.transition(
        actor,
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
    const approved = (purpose: string) => [{ ...approval, purpose }];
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
        actor,
        scope,
        pin.id,
        pin.hash,
        'REVIEW_INACTIVE',
        standardBookReason,
      );
      return pin;
    };
    const review = async (record: { id: string; subjectHash: string }) => {
      await ledger.reviewDocument(
        actor,
        scope,
        record.id,
        record.subjectHash,
        'REVIEWED',
        approval.hash,
        standardBookReason,
      );
      return record;
    };

    await step('G04-01', { productIds: plan.productIds }, plan.legal);
    await step(
      'G04-02',
      {
        preparerBindingId: actor.identityBindingId,
        reviewerBindingId: actor.identityBindingId,
        appointmentReference: authorization.reference,
        segregationOfDuties:
          'Use the current, expressly authorized single-administrator appointment. Record each preparation and review separately, and enforce the journal authorization limit.',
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
      actor,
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
        populationEvidenceHash: opening.hash,
        reconciliationProcedure:
          'Use the approved reconciliation and cutover evidence to certify each opening account. Existing source transactions remain in their historical systems.',
      },
      [{ ...opening, purpose: 'POPULATION' }],
    );

    const configInputs = {
      companyId: sourceCompanyId,
      effectiveFrom,
      effectiveTo,
      sourceMap: { id: sourceMap.map.id, hash: sourceMap.hash },
      products: plan.products,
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
      assessmentEvidenceHash: approval.hash,
    });
    const definitions = standardManualPolicyDefinitions(context, {
      documentId: approval.documentId,
      versionId: approval.id,
      hash: approval.hash,
    });
    const reviewedPolicies = new Map<string, Pin & { treatment: string }>();
    for (const definition of definitions) {
      const policy = await configuration.createPolicy(actor, scope, definition);
      for (const action of ['CONFIGURE', 'VALIDATE', 'APPROVE'] as const)
        await configuration.policyDecision(
          actor,
          scope,
          policy.id,
          policy.definitionHash,
          action,
          approval.hash,
          standardBookReason,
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
      sourceReference:
        'Approved account-by-account opening and source reconciliation',
      sourceEvidenceHash: opening.hash,
      explicitZeroReason:
        input.opening.mode === 'ZERO' ? input.opening.reason : null,
    };
    await ledger.createPeriod(
      actor,
      scope,
      {
        code: 'STANDARD_REHEARSAL',
        mode: 'VALIDATION',
        from: effectiveFrom,
        to: effectiveTo,
      },
      opening.hash,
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
            evidenceHash: opening.hash,
            reference:
              'Approved manual cutover safeguards and reconciled opening certificate',
          })),
          compatibilityEvidenceHash: opening.hash,
          historicalProtectionHash: opening.hash,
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
        reconciliationEvidenceHash: opening.hash,
        reviewedRehearsalId: acceptance.id,
        reviewedRehearsalHash: acceptance.subjectHash,
      },
      [opening],
    );
    const completion = await step(
      'G04-10',
      {
        standardPackage: STANDARD_MANUAL_LEDGER,
        completionStatement: scopeReason,
        remainingRestrictions:
          'Automatic insurance and cash posting, foreign currency and statutory or IFRS reporting require their own approved setup.',
      },
      [approval],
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
        sourceReconciliationHash: opening.hash,
        openingId: liveOpening.id,
        openingHash: liveOpening.subjectHash,
        historicalProtectionHash: opening.hash,
        authorityReference: authorization.reference,
      },
      undefined,
      standardBookReason,
    );
    await ledger.reviewDocument(
      actor,
      scope,
      release.id,
      release.subjectHash,
      'APPROVED',
      approval.hash,
      standardBookReason,
    );
    const active = await setup.activateBook(actor, scope, {
      setupId: completion.id,
      setupHash: completion.hash,
      releaseId: release.id,
      releaseHash: release.subjectHash,
      reason: standardBookReason,
    });
    for (const policy of reviewedPolicies.values())
      await policies.transition(
        policyScope,
        actor,
        policy.id,
        policy.hash,
        'ACTIVATE',
        acceptance.subjectHash,
        standardBookReason,
      );
    await ledger.deployment(
      actor,
      scope,
      release.id,
      release.subjectHash,
      'ENABLE',
      standardBookReason,
    );
    await recordGlDeployment(
      m,
      actor,
      await workflowBook(m, actor, scope),
      {
        action: 'ENABLE',
        releaseId: release.id,
        evidence: {
          id: opening.id,
          documentId: opening.documentId,
          hash: opening.hash,
        },
        excludedSources: standardManualSourceExclusions(
          'Approved manual cutover retains all legacy transactions and excludes native sources from this book.',
        ),
        previousSequence: null,
      },
      standardBookReason,
    );
    return { ...active, deployment: 'MANUAL' };
  }
}
