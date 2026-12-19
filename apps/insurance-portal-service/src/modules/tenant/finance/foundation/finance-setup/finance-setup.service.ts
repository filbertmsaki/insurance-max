import {
  canSelfReviewBook,
  hasBookReviewConflict,
} from './finance-book-review';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { DataSource, EntityManager } from 'typeorm';
import { FinancePermissions } from '../../governance/finance-permissions/finance.permissions';
import {
  FinanceLedgerFoundationService,
  FoundationActor,
} from '../../accounting/general-ledger/finance-ledger-foundation.service';
import { FinanceBookSelection } from '../finance-configuration/finance-scope.service';
import {
  canonicalFinanceJson,
  CONFIGURATION_KINDS,
  financeConfigurationHash,
  isFinanceDate,
} from '../finance-configuration/finance-configuration.types';
import { FINANCE_SETUP_CATALOG } from './finance-setup.catalog';
import { validateSetupConfiguration } from './finance-setup-configuration';
import { operatingSettingsIssues } from './finance-operating-settings';
import {
  archiveHistoricalJournalBatch,
  historicalJournalArchiveStatus,
} from './finance-historical-journal-archive';
import {
  operatingInventory,
  releaseBook,
  withdrawBook,
} from './finance-operating-book';
import { tanzaniaProfileIssues } from './tanzania-profile-review';
import {
  prepareProductMap,
  productMapMatchesLegalScope,
} from './finance-setup-product-map';
import { ADMIN_ROLE_BY_COMPANY_TYPE } from '../../../../platform/companies/access-rules';
import { CompanyType } from '@insurance-max/portal-shared/enums/company-type.enum';
import { financeChartSourceMapHash } from '../chart-of-accounts/finance-chart.snapshot';
import type { FinanceLegalEntitySourceMap } from '../entities/finance-legal-entity-source-map.entity';
import {
  isManualBookkeepingBasis,
  MANUAL_BOOKKEEPING_TAX_CATALOGUE,
  readSetupTaxRules,
  selectSetupTaxRules,
} from './finance-setup-tax';
import {
  isStandardManualLedger,
  standardBookAssessmentReference,
  STANDARD_MANUAL_LEDGER,
} from './finance-standard-ledger';
import type { StandardBookInput } from './finance-standard-book-input';
import {
  setupLegalIdentifiers,
  setupProductCoversInterval,
  isDemonstrationIdentifier,
} from './finance-setup-legal';
import {
  DEFERRED_INSURANCE_PRODUCT_SCOPE,
  FINANCE_SETUP_STEPS,
  FinanceSetupAction,
  FinanceSetupInput,
  FinanceSetupState,
  FinanceSetupStep,
  SetupEvidence,
  completeSetupDefaults,
  defersInsuranceProductScope,
  setupAnswerIssues,
  setupHash,
  setupInput,
  setupObject,
  setupText,
  setupUuid,
} from './finance-setup.types';

type Access = 'READ' | 'PREPARE_CONFIG' | 'REVIEW_CONFIG' | 'RELEASE';
type SetupAppointment = Extract<Access, 'PREPARE_CONFIG' | 'REVIEW_CONFIG'>;
// Written by Standard Book Setup after confirming the package, outside the public setup input.
type StandardBookReview = {
  confirmationHash: string;
  opening?: StandardBookInput['opening'];
};
type Row = {
  id: string;
  step: string;
  version: number;
  subject: Record<string, any> & { standardBookReview?: StandardBookReview };
  subject_hash: string;
  canonical_subject: string;
  maker_subject_id: string;
  maker_natural_person_id: string;
  state: FinanceSetupState;
  events?: any[];
};
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Review and book activation use separate scoped authorities and evidence. */
@Injectable()
export class FinanceSetupService {
  constructor(
    @InjectDataSource() private readonly source: DataSource | EntityManager,
    private readonly ledger?: FinanceLedgerFoundationService,
  ) {}

  async withAccess<T>(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    access: Access,
    permission: string,
    work: (m: EntityManager, authorityId: string) => Promise<T>,
  ): Promise<T> {
    if (
      actor?.kind !== 'USER' ||
      ![
        actor.tenantId,
        actor.subjectId,
        actor.naturalPersonId,
        actor.identityBindingId,
        actor.sourceCompanyId,
        actor.sourceUserId,
        scope?.legalEntityId,
        scope?.bookId,
      ].every(setupUuid)
    )
      throw new ForbiddenException(
        'A current, trusted company Finance identity is required.',
      );
    return this.source.transaction('REPEATABLE READ', async (m) => {
      if (access !== 'READ')
        await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          ['G04-SCOPE', actor.tenantId, scope.legalEntityId, scope.bookId].join(
            '/',
          ),
        ]);
      const ids = [
        actor.tenantId,
        scope.legalEntityId,
        scope.bookId,
        actor.subjectId,
        actor.naturalPersonId,
      ];
      const identity = await m.query(
        `SELECT i.id FROM finance_foundation_identity_bindings i
        JOIN users u ON u.id::text=i.source_user_id::text JOIN company_users cu ON cu.user_id::text=u.id::text AND cu.company_id::text=i.source_company_id::text
        JOIN companies c ON c.id::text=cu.company_id::text JOIN finance_accounting_books b ON b.tenant_id=i.tenant_id AND b.legal_entity_id=i.legal_entity_id AND b.id=i.book_id
        JOIN finance_legal_entities l ON l.tenant_id=b.tenant_id AND l.id=b.legal_entity_id
        WHERE i.tenant_id=$1 AND i.legal_entity_id=$2 AND i.book_id=$3 AND i.subject_id=$4 AND i.natural_person_id=$5 AND i.id=$6 AND i.source_company_id=$7 AND i.source_user_id=$8
        AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp() AND (i.valid_to IS NULL OR i.valid_to>statement_timestamp())
        AND u.status='active' AND cu.status='active' AND c.status='active' AND u.deleted_at IS NULL AND c.deleted_at IS NULL AND b.state<>'DISABLED' AND l.state<>'DISABLED'
        AND EXISTS(SELECT 1 FROM permissions p WHERE p.name=$9 AND p.is_deprecated=false AND
          (EXISTS(SELECT 1 FROM company_user_permissions d WHERE d.company_user_id::text=cu.id::text AND d.permission_id::text=p.id::text) OR
           EXISTS(SELECT 1 FROM company_user_roles cr JOIN roles r ON r.id::text=cr.role_id::text JOIN permission_role pr ON pr.roles_id::text=r.id::text WHERE cr.company_user_id::text=cu.id::text AND pr.permissions_id::text=p.id::text AND (r.company_id::text=cu.company_id::text OR (r.company_id IS NULL AND r.scope='tenant_template')) AND NOT EXISTS(SELECT 1 FROM company_user_permission_exclusions ex WHERE ex.company_user_id::text=cu.id::text AND ex.permission_id::text=p.id::text))))
        FOR SHARE OF i,u,cu,c,b,l`,
        [
          ...ids,
          actor.identityBindingId,
          actor.sourceCompanyId,
          actor.sourceUserId,
          permission,
        ],
      );
      if (identity.length !== 1)
        throw new ForbiddenException(
          'Current company membership, setup permission and exact book identity are required.',
        );
      if (access === 'RELEASE' && !(await this.isCompanyAdmin(m, actor)))
        throw new ForbiddenException(
          'A current company administrator must release or withdraw the book.',
        );
      const authorities =
        access === 'READ' || access === 'RELEASE'
          ? await m.query(
              `SELECT id FROM finance_foundation_authorities WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND subject_id=$4 AND natural_person_id=$5 AND capability=$6 AND revoked_at IS NULL AND valid_from<=statement_timestamp() AND (valid_to IS NULL OR valid_to>statement_timestamp()) FOR SHARE`,
              [...ids, access],
            )
          : await this.currentSetupAppointments(m, ids, [access]);
      if (authorities.length !== 1) {
        if (access === 'PREPARE_CONFIG' || access === 'REVIEW_CONFIG')
          throw new ForbiddenException({
            code:
              access === 'PREPARE_CONFIG'
                ? 'FINANCE_PREPARER_APPOINTMENT_REQUIRED'
                : 'FINANCE_REVIEWER_APPOINTMENT_REQUIRED',
            message:
              access === 'PREPARE_CONFIG'
                ? 'You need a current Finance preparer appointment for this book. Ask your company administrator to check your assignment.'
                : 'You need a current Finance reviewer appointment for this book. Ask your company administrator to check your assignment.',
          });
        throw new ForbiddenException(
          'Your account needs a current Finance appointment for this book.',
        );
      }
      const result = await work(m, authorities[0].id);
      const table =
        access === 'READ' || access === 'RELEASE'
          ? 'finance_foundation_authorities'
          : 'finance_configuration_authorities';
      const current = await m.query(
        `SELECT id FROM ${table} WHERE id=$1 AND revoked_at IS NULL AND valid_from<=statement_timestamp() AND (valid_to IS NULL OR valid_to>statement_timestamp())`,
        [authorities[0].id],
      );
      const binding = await m.query(
        `SELECT id FROM finance_foundation_identity_bindings WHERE id=$1 AND revoked_at IS NULL AND valid_from<=statement_timestamp() AND (valid_to IS NULL OR valid_to>statement_timestamp())`,
        [actor.identityBindingId],
      );
      if (current.length !== 1 || binding.length !== 1)
        throw new ForbiddenException({
          code: 'FINANCE_SETUP_ACCESS_EXPIRED',
          message:
            'Your book access expired while this request was running. Ask your company administrator to check your appointment.',
        });
      return result;
    });
  }

  private ids(actor: FoundationActor, scope: FinanceBookSelection) {
    return [actor.tenantId, scope.legalEntityId, scope.bookId];
  }

  private currentSetupAppointments(
    m: EntityManager,
    ids: string[],
    permissions: SetupAppointment[],
  ): Promise<{ id: string; permission: SetupAppointment }[]> {
    return m.query(
      `SELECT id, permission FROM finance_configuration_authorities
       WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3
         AND subject_id=$4 AND natural_person_id=$5 AND permission=ANY($6::text[])
         AND state='ENABLED' AND revoked_at IS NULL
         AND valid_from<=statement_timestamp()
         AND (valid_to IS NULL OR valid_to>statement_timestamp())
       FOR SHARE`,
      [...ids, permissions],
    );
  }

  async inventory(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
  ) {
    const [companyRow] = await m.query(
      `SELECT id,name,company_type,status,verification_status,tira_license_number,tira_license_status,license_issued_at::text,license_expires_at::text,tin,brela_registration_number,operating_timezone,default_currency,regulatory_metadata->'finance_legal_evidence' AS finance_legal_evidence,
       finance_profile_tz AS profile, address, settings#>>'{payment_details,vrn}' AS "mainlandVrn" FROM companies WHERE id=$1 AND deleted_at IS NULL`,
      [actor.sourceCompanyId],
    );
    if (!companyRow)
      throw new ForbiddenException('Source company is unavailable.');
    const { profile, address, mainlandVrn, ...company } = companyRow;
    await m.query(
      'SELECT id FROM insurance_product_versions WHERE company_id=$1 FOR SHARE',
      [actor.sourceCompanyId],
    );
    const products = await m.query(
      `SELECT p.id,p.product_code,p.product_name,p.business_line,p.supports_fleet,p.is_active,p.lifecycle_status,p.current_version_id,v.status AS version_status,v.effective_from::text,v.effective_to::text FROM insurance_products p LEFT JOIN insurance_product_versions v ON v.id=p.current_version_id AND v.company_id=p.company_id AND v.product_id=p.id WHERE p.company_id=$1 AND p.deleted_at IS NULL ORDER BY p.id FOR SHARE OF p`,
      [actor.sourceCompanyId],
    );
    // Presentation metadata is kept outside products: G04-01 hashes the
    // original product snapshot, so adding fields there would stale old reviews.
    const productCategories = await m.query(
      `SELECT p.id AS product_id,c.id AS category_id,c.name AS category_name FROM insurance_products p LEFT JOIN insurance_categories c ON c.id=p.category_id AND c.company_id=p.company_id AND c.deleted_at IS NULL WHERE p.company_id=$1 AND p.deleted_at IS NULL ORDER BY p.id`,
      [actor.sourceCompanyId],
    );
    const accounts = await m.query(
      `SELECT id,account_code,account_name,account_type,is_active,is_control_account FROM finance_accounts WHERE company_id=$1 ORDER BY id FOR SHARE`,
      [actor.sourceCompanyId],
    );
    const departments = await m.query(
      "SELECT id,name,code FROM departments WHERE company_id::text=$1 AND deleted_at IS NULL AND status='active' ORDER BY code FOR SHARE",
      [actor.sourceCompanyId],
    );
    const sourceMaps = await m.query(
      `SELECT id,source_system,source_company_id,legal_role,business_profile,mapping_version,valid_from::text,valid_to::text,state FROM finance_legal_entity_source_maps WHERE tenant_id=$1 AND legal_entity_id=$2 ORDER BY id FOR SHARE`,
      this.ids(actor, scope).slice(0, 2),
    );
    const people = await m.query(
      `SELECT i.id AS binding_id,i.subject_id,i.natural_person_id,i.source_user_id,u.first_name,u.last_name,u.status AS user_status,cu.status AS membership_status,i.valid_from,i.valid_to,i.revoked_at FROM finance_foundation_identity_bindings i JOIN users u ON u.id::text=i.source_user_id::text JOIN company_users cu ON cu.user_id::text=u.id::text AND cu.company_id::text=i.source_company_id::text WHERE i.tenant_id=$1 AND i.legal_entity_id=$2 AND i.book_id=$3 AND i.source_company_id=$4 ORDER BY i.id`,
      [...this.ids(actor, scope), actor.sourceCompanyId],
    );
    const documents = await m.query(
      `SELECT d.id,d.title,d.document_type,d.status,v.id AS version_id,v.version_number,v.sha256_hash,v.status AS version_status FROM documents d JOIN document_versions v ON v.id=d.current_version_id AND v.document_id=d.id AND v.company_id=d.company_id WHERE d.company_id=$1 AND ((d.owner_type='COMPANY' AND d.owner_id=$1) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$2)) ORDER BY d.id`,
      [actor.sourceCompanyId, scope.bookId],
    );
    const configurations = await m.query(
      `SELECT id,kind,configuration_key,version,release_hash,state,effective_from::text,effective_to::text FROM finance_configuration_releases WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 ORDER BY kind,configuration_key,version DESC`,
      this.ids(actor, scope),
    );
    const taxRules = await readSetupTaxRules(m, actor.sourceCompanyId!);
    const policies = await m.query(
      `SELECT p.id,p.policy_code,p.version,p.profile,p.definition_hash,p.definition,COALESCE(e.to_state,'DRAFT') AS state FROM finance_policy_versions p LEFT JOIN LATERAL(SELECT to_state FROM finance_policy_events WHERE policy_id=p.id ORDER BY sequence DESC LIMIT 1)e ON true WHERE p.tenant_id=$1 AND p.legal_entity_id=$2 AND p.book_id=$3 ORDER BY p.policy_code,p.version DESC FOR SHARE OF p`,
      this.ids(actor, scope),
    );
    const [book] = await m.query(
      `SELECT b.id,b.book_code,b.state,l.business_profile,l.jurisdiction_code FROM finance_accounting_books b JOIN finance_legal_entities l ON l.tenant_id=b.tenant_id AND l.id=b.legal_entity_id WHERE b.tenant_id=$1 AND b.legal_entity_id=$2 AND b.id=$3`,
      this.ids(actor, scope),
    );
    const [reportingEntity] = await m.query(
      'SELECT id,entity_code,legal_name FROM finance_legal_entities WHERE tenant_id=$1 AND id=$2',
      this.ids(actor, scope).slice(0, 2),
    );
    return json({
      company,
      reportingEntity,
      tanzaniaSource:
        book.jurisdiction_code === 'TZ'
          ? { profile, address, mainlandVrn }
          : null,
      legalIdentifiers: setupLegalIdentifiers(company, book.jurisdiction_code),
      products,
      productCategories,
      accounts,
      departments,
      sourceMaps: sourceMaps.map((map: any) => ({
        ...map,
        hash: financeChartSourceMapHash({
          ...map,
          tenant_id: actor.tenantId,
          legal_entity_id: scope.legalEntityId,
        } as FinanceLegalEntitySourceMap),
      })),
      people,
      documents,
      configurations,
      taxRules,
      policies,
      book,
    });
  }

  private sourceSnapshot(
    input: FinanceSetupInput,
    inventory: Awaited<ReturnType<FinanceSetupService['inventory']>>,
  ) {
    switch (input.step) {
      case 'G04-01':
        return {
          company: inventory.company,
          products: defersInsuranceProductScope(input.answers)
            ? []
            : inventory.products,
          ...(input.purpose === 'COMPANY_SETUP' && inventory.tanzaniaSource
            ? { tanzaniaSource: inventory.tanzaniaSource }
            : {}),
        };
      case 'G04-02':
        return { people: inventory.people };
      case 'G04-05':
        return {
          accounts: inventory.accounts,
          sourceMaps: inventory.sourceMaps,
        };
      case 'G04-06':
        return {
          accounts: inventory.accounts,
          sourceMaps: inventory.sourceMaps,
          ...(input.purpose === 'COMPANY_SETUP'
            ? {
                departments: inventory.departments.filter(
                  (d: any) =>
                    Array.isArray(input.answers.departmentIds) &&
                    input.answers.departmentIds.includes(d.id),
                ),
              }
            : {}),
        };
      case 'G04-07':
        return {
          configurations: inventory.configurations.filter(
            (c: any) =>
              Array.isArray(input.answers.configurationPins) &&
              input.answers.configurationPins.some((p: any) => p.id === c.id),
          ),
        };
      case 'G04-08':
        return { policies: inventory.policies };
      default:
        return { companyId: inventory.company.id, book: inventory.book };
    }
  }

  private async latest(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
  ): Promise<Row[]> {
    return m.query(
      `SELECT DISTINCT ON(v.step) v.*,e.to_state AS state FROM finance_setup_versions v JOIN LATERAL(SELECT to_state FROM finance_setup_events WHERE version_id=v.id ORDER BY sequence DESC LIMIT 1)e ON true WHERE v.tenant_id=$1 AND v.legal_entity_id=$2 AND v.book_id=$3 ORDER BY v.step,v.version DESC`,
      this.ids(actor, scope),
    );
  }

  async reviewedInputs(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    steps: readonly FinanceSetupStep[],
  ) {
    const inventory = await this.inventory(m, actor, scope);
    const latest = await this.latest(m, actor, scope);
    const inputs: FinanceSetupInput[] = [];
    const reviews: { id: string; hash: string }[] = [];
    for (const step of steps) {
      const row = latest.find((item) => item.step === step);
      if (row?.state !== 'REVIEWED_INACTIVE')
        throw new ConflictException(
          'Complete the company, accounting basis, and chart reviews before preparing premium posting.',
        );
      const reviewed = await this.exact(
        m,
        actor,
        scope,
        row.id,
        row.subject_hash,
      );
      const input = setupInput(reviewed.subject.input);
      if (
        input.purpose !== 'COMPANY_SETUP' ||
        financeConfigurationHash(this.sourceSnapshot(input, inventory)) !==
          reviewed.subject.sourceHash ||
        (
          await this.issues(
            m,
            actor,
            scope,
            input,
            inventory,
            reviewed.subject.standardBookReview,
          )
        ).length
      )
        throw new ConflictException(
          'Refresh the company, accounting basis, and chart reviews before preparing premium posting.',
        );
      inputs.push(input);
      reviews.push({ id: reviewed.id, hash: reviewed.subject_hash });
    }
    return { inventory, inputs, reviews };
  }

  private populationReviewHash(input: FinanceSetupInput) {
    const { sourceMapIds, cutoffDate, reconciliationProcedure } = input.answers;
    return financeConfigurationHash({
      sourceMapIds: sourceMapIds ?? null,
      cutoffDate: cutoffDate ?? null,
      reconciliationProcedure: reconciliationProcedure ?? null,
    });
  }

  private async reviewedOpeningHash(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: FinanceSetupInput,
  ): Promise<string | undefined> {
    const { reviewedOpeningId, reviewedOpeningHash } = input.answers;
    if (!setupUuid(reviewedOpeningId) || !setupHash(reviewedOpeningHash))
      return undefined;
    const [opening] = await m.query(
      `SELECT d.payload->>'sourceEvidenceHash' AS hash
       FROM finance_foundation_documents d
       JOIN finance_foundation_decisions e ON e.document_id=d.id AND e.subject_hash=d.subject_hash AND e.state='REVIEWED'
       WHERE d.tenant_id=$1 AND d.legal_entity_id=$2 AND d.book_id=$3
         AND d.kind='OPENING' AND d.mode='VALIDATION' AND d.id=$4 AND d.subject_hash=$5
         AND d.payload->>'date'=$6 FOR SHARE OF d,e`,
      [
        ...this.ids(actor, scope),
        reviewedOpeningId,
        reviewedOpeningHash,
        input.effectiveFrom,
      ],
    );
    return opening?.hash;
  }

  private async completeReviewReferences(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: FinanceSetupInput,
  ) {
    if (input.evidence.length) return;
    if (input.step === 'G04-05')
      input.answers.populationEvidenceHash = this.populationReviewHash(input);
    if (input.step === 'G04-09')
      input.answers.reconciliationEvidenceHash =
        (await this.reviewedOpeningHash(m, actor, scope, input)) ?? null;
  }

  private async issues(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: FinanceSetupInput,
    inventory: Awaited<ReturnType<FinanceSetupService['inventory']>>,
    standardBookReview?: StandardBookReview,
    checkDependencies = true,
  ) {
    const a = input.answers;
    const sameBinding =
      input.step === 'G04-02' && a.preparerBindingId === a.reviewerBindingId
        ? inventory.people.find(
            (p: any) => p.binding_id === a.preparerBindingId,
          )
        : undefined;
    const singleUserReview = Boolean(
      sameBinding &&
      (await canSelfReviewBook(m, scope.bookId, {
        subjectId: sameBinding.subject_id,
        naturalPersonId: sameBinding.natural_person_id,
      })),
    );
    const requireDocuments = !standardBookReview && input.evidence.length > 0;
    const issues = setupAnswerIssues(input, singleUserReview, requireDocuments);
    const need = (ok: unknown, message: string) => {
      if (!ok) issues.push(message);
    };
    for (const e of input.evidence) {
      need(
        await this.evidenceAvailable(m, actor, scope, e),
        `Evidence ${e.purpose} is unavailable, changed or belongs to another company.`,
      );
    }
    const latest = await this.latest(m, actor, scope),
      index = FINANCE_SETUP_STEPS.findIndex(([id]) => id === input.step);
    const required = checkDependencies
      ? FINANCE_SETUP_STEPS.slice(0, index).map(([step]) =>
          latest.find((r) => r.step === step),
        )
      : [];
    if (checkDependencies)
      need(
        required.every(Boolean) && input.dependencies.length === index,
        'Pin each preceding setup step to its latest independently reviewed version.',
      );
    for (const row of required)
      if (row) {
        need(
          row.state === 'REVIEWED_INACTIVE' &&
            input.dependencies.some(
              (p) => p.id === row.id && p.hash === row.subject_hash,
            ),
          `${row.step} needs current independent inactive review.`,
        );
        const previousInput = setupInput(row.subject.input);
        need(
          previousInput.purpose === input.purpose,
          `${row.step} has a different setup purpose; demonstration evidence cannot complete company setup.`,
        );
        need(
          financeConfigurationHash(
            this.sourceSnapshot(previousInput, inventory),
          ) === row.subject.sourceHash,
          `${row.step} source evidence changed; prepare a new version.`,
        );
        const priorIndex = FINANCE_SETUP_STEPS.findIndex(
          ([id]) => id === row.step,
        );
        need(
          previousInput.dependencies.length === priorIndex &&
            FINANCE_SETUP_STEPS.slice(0, priorIndex).every(([id]) => {
              const current = latest.find((r) => r.step === id);
              return (
                current?.state === 'REVIEWED_INACTIVE' &&
                previousInput.dependencies.some(
                  (p) => p.id === current.id && p.hash === current.subject_hash,
                )
              );
            }),
          `${row.step} has stale prerequisite versions.`,
        );
        need(
          (
            await this.issues(
              m,
              actor,
              scope,
              previousInput,
              inventory,
              row.subject.standardBookReview,
              false,
            )
          ).length === 0,
          `${row.step} supporting evidence or configuration is no longer complete.`,
        );
      }
    if (input.step === 'G04-01') {
      const localProfile =
        input.purpose === 'COMPANY_SETUP' &&
        inventory.book.jurisdiction_code === 'TZ';
      if (localProfile) {
        need(
          inventory.reportingEntity?.legal_name?.trim().toUpperCase() ===
            inventory.company.name.trim().toUpperCase(),
          'The finance legal entity must match the registered company name.',
        );
        if (inventory.tanzaniaSource)
          issues.push(
            ...tanzaniaProfileIssues(
              inventory.company,
              inventory.tanzaniaSource,
              input,
              requireDocuments,
            ),
          );
        else issues.push('The Tanzania company master is unavailable.');
      } else {
        const c = setupLegalIdentifiers(
          inventory.company,
          inventory.book.jurisdiction_code,
        );
        for (const [key, label] of [
          ['licenceNumber', 'Licence number'],
          ['taxIdentifier', 'Tax identifier'],
          ['registrationNumber', 'Company registration number'],
        ] as const)
          need(
            setupText(c[key], 100),
            `${label} is missing from the company master.`,
          );
        need(
          setupText(c.regulator, 100),
          'Provide the actual jurisdiction regulator.',
        );
        need(
          setupText(c.licenceStatus, 30) &&
            ['ACTIVE', 'VALID', 'LICENSED', 'LICENCED'].includes(
              c.licenceStatus.toUpperCase(),
            ),
          'Current licence status evidence is required.',
        );
        need(
          isFinanceDate(c.issuedOn) &&
            isFinanceDate(c.expiresOn) &&
            input.effectiveFrom &&
            c.issuedOn <= input.effectiveFrom &&
            c.expiresOn >= input.effectiveFrom,
          'Licence dates must cover the setup effective date.',
        );
        need(
          input.effectiveTo &&
            isFinanceDate(c.expiresOn) &&
            c.expiresOn >=
              new Date(Date.parse(input.effectiveTo + 'T00:00:00Z') - 86400000)
                .toISOString()
                .slice(0, 10),
          'Use a bounded setup interval covered by the licence evidence.',
        );
        if (input.purpose === 'COMPANY_SETUP')
          need(
            ![c.licenceNumber, c.taxIdentifier, c.registrationNumber].some(
              isDemonstrationIdentifier,
            ),
            'Demonstration identifiers cannot complete actual company setup.',
          );
        for (const purpose of ['LICENCE', 'TIN', 'REGISTRATION'])
          need(
            !requireDocuments ||
              input.evidence.some((e) => e.purpose === purpose),
            `Attach ${purpose.toLowerCase()} evidence.`,
          );
      }
      if (a.noOwnProducts === true)
        need(
          localProfile &&
            (inventory.tanzaniaSource?.profile?.licensing ===
              'FOREIGN_ACCREDITATION' ||
              !['INSURANCE_COMPANY', 'REINSURANCE_COMPANY'].includes(
                inventory.company.company_type,
              )) &&
            Array.isArray(a.productIds) &&
            a.productIds.length === 0,
          'An insurer or reinsurer must select its licensed products.',
        );
      if (a.productScope === DEFERRED_INSURANCE_PRODUCT_SCOPE)
        need(
          defersInsuranceProductScope(a) &&
            localProfile &&
            inventory.book.business_profile === 'GENERAL_INSURER' &&
            inventory.company.company_type === 'INSURANCE_COMPANY',
          'Product mapping can be deferred only for the standard general insurer manual ledger.',
        );
      need(
        a.jurisdictionCode === inventory.book.jurisdiction_code,
        'Jurisdiction must match the scoped legal entity.',
      );
      if (Array.isArray(a.productIds))
        for (const id of a.productIds) {
          const p = inventory.products.find((p: any) => p.id === id);
          need(
            setupProductCoversInterval(
              p,
              input.effectiveFrom,
              input.effectiveTo,
            ),
            'Every selected product must have a current active version owned by this company covering the full setup interval.',
          );
        }
    }
    if (input.step === 'G04-02') {
      const preparer = inventory.people.find(
          (p: any) => p.binding_id === a.preparerBindingId,
        ),
        reviewer = inventory.people.find(
          (p: any) => p.binding_id === a.reviewerBindingId,
        );
      need(
        preparer &&
          reviewer &&
          (singleUserReview ||
            (preparer.subject_id !== reviewer.subject_id &&
              preparer.natural_person_id !== reviewer.natural_person_id)),
        'Preparer and reviewer must be different real people, including across logins.',
      );
      for (const p of [preparer, reviewer])
        need(
          p &&
            p.user_status === 'active' &&
            p.membership_status === 'active' &&
            !p.revoked_at &&
            Date.parse(p.valid_from) <= Date.now() &&
            (!p.valid_to || Date.parse(p.valid_to) > Date.now()),
          'Appointments require current active company identities.',
        );
      need(
        reviewer &&
          (await this.isCompanyAdmin(m, {
            ...actor,
            sourceUserId: reviewer.source_user_id,
          })),
        'The company policy reviewer must hold the actual company-admin role.',
      );
    }
    if (input.step === 'G04-05' && Array.isArray(a.sourceMapIds))
      for (const id of a.sourceMapIds) {
        const map = inventory.sourceMaps.find((v: any) => v.id === id);
        need(
          map &&
            map.source_company_id === actor.sourceCompanyId &&
            map.business_profile === inventory.book.business_profile &&
            map.state === 'DRAFT' &&
            input.effectiveFrom &&
            map.valid_from <= input.effectiveFrom &&
            (!map.valid_to ||
              (input.effectiveTo && map.valid_to >= input.effectiveTo)),
          'Source maps must match this company, profile and full effective interval.',
        );
      }
    if (input.step === 'G04-06' && input.purpose === 'COMPANY_SETUP') {
      const departments = a.departmentIds ?? [],
        centres = a.costCentres ?? [];
      need(
        a.businessDimensionsReviewed === true,
        'Review the company departments and cost centres used in this book.',
      );
      need(
        Array.isArray(departments) &&
          departments.length <= 1000 &&
          new Set(departments).size === departments.length &&
          departments.every((d) =>
            inventory.departments.some((row: any) => row.id === d),
          ),
        'Select active departments owned by this company.',
      );
      need(
        Array.isArray(centres) &&
          centres.length <= 1000 &&
          centres.every(
            (c) =>
              setupObject(c) &&
              setupText(c.code, 50) &&
              /^[A-Z0-9_]+$/.test(c.code) &&
              setupText(c.name, 120),
          ) &&
          new Set(centres.map((c) => c.code)).size === centres.length,
        'Use unique cost-centre codes and descriptive names.',
      );
    }
    if (input.step === 'G04-06')
      for (const [kind, id, hash] of [
        ['ACCOUNT_ROLES', a.chartReleaseId, a.chartReleaseHash],
        ['DIMENSIONS', a.dimensionReleaseId, a.dimensionReleaseHash],
      ]) {
        const r = inventory.configurations.find(
          (r: any) =>
            r.id === id &&
            r.release_hash === hash &&
            r.kind === kind &&
            r.state === 'REVIEWED_INACTIVE',
        );
        need(
          r,
          'Chart and dimensions need exact reviewed inactive configuration versions.',
        );
        if (r && kind === 'ACCOUNT_ROLES') {
          const [chart] = await m.query(
            'SELECT payload FROM finance_configuration_releases WHERE id=$1',
            [r.id],
          );
          need(
            chart?.payload?.proposal?.legacy?.mode === 'SCOPED_INVENTORY',
            'An unbound chart does not certify actual legacy-account inventory.',
          );
        }
      }
    if (input.step === 'G04-07' && input.purpose === 'COMPANY_SETUP') {
      const basis = latest.find((r) => r.step === 'G04-03')?.subject.input
        .answers;
      const chart = latest.find((r) => r.step === 'G04-06')?.subject.input
        .answers;
      const [release] = chart?.chartReleaseId
        ? await m.query(
            "SELECT payload FROM finance_configuration_releases WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND id=$4 AND kind='ACCOUNT_ROLES' AND release_hash=$5",
            [
              ...this.ids(actor, scope),
              chart.chartReleaseId,
              chart.chartReleaseHash,
            ],
          )
        : [];
      const postingAccounts: string[] = (
        release?.payload?.proposal?.accounts ?? []
      )
        .filter((r: any) => r.posting && r.type === 'ASSET')
        .map((r: any) => r.code);
      issues.push(
        ...operatingSettingsIssues(
          a,
          basis?.transactionCurrencies ?? [],
          postingAccounts,
        ),
      );
      const roles = await m.query(
        "SELECT name FROM roles WHERE company_id::text=$1 OR (company_id IS NULL AND scope='tenant_template')",
        [actor.sourceCompanyId],
      );
      if (
        Array.isArray(a.approvalLimits) &&
        a.approvalLimits.some(
          (r) => !roles.some((v: any) => v.name === r?.role),
        )
      )
        issues.push(
          'Select existing company or tenant-template approval roles.',
        );
      for (const assignment of Array.isArray(a.termAssignments)
        ? a.termAssignments
        : []) {
        if (!setupUuid(assignment?.partyId)) continue;
        const matches =
          assignment.party === 'CUSTOMER'
            ? await m.query(
                'SELECT id FROM customers WHERE company_id=$1 AND id=$2 AND deleted_at IS NULL',
                [actor.sourceCompanyId, assignment.partyId],
              )
            : await m.query(
                "SELECT id FROM companies WHERE id=$1 AND status='active' AND deleted_at IS NULL",
                [assignment.partyId],
              );
        if (!matches.length)
          issues.push(
            'A party-specific term references an unavailable customer or supplier.',
          );
      }
    }
    if (input.step === 'G04-07' && Array.isArray(a.configurationPins)) {
      const legalScope = latest.find((step) => step.step === 'G04-01');
      const legalAnswers = legalScope?.subject?.input?.answers ?? {};
      const chart = latest.find((step) => step.step === 'G04-06')?.subject.input
        .answers;
      const basis = latest.find((step) => step.step === 'G04-03')?.subject.input
        .answers;
      const deferProducts = defersInsuranceProductScope(legalAnswers);
      if (deferProducts)
        need(
          a.standardPackage === STANDARD_MANUAL_LEDGER,
          'Select and review insurance products before setting up source posting.',
        );
      const selected = a.configurationPins.map((p: any) =>
        setupObject(p)
          ? inventory.configurations.find(
              (c: any) =>
                c.id === p.id &&
                c.release_hash === p.hash &&
                c.state === 'REVIEWED_INACTIVE',
            )
          : undefined,
      );
      if (input.purpose === 'COMPANY_SETUP') {
        need(
          selected.some((r: any) => r?.id === chart?.chartReleaseId) &&
            selected.some((r: any) => r?.id === chart?.dimensionReleaseId),
          'Use the same chart and dimensions in both reviewed steps.',
        );
      }
      need(
        selected.every(Boolean) &&
          new Set(selected.map((r: any) => r?.kind)).size ===
            CONFIGURATION_KINDS.length,
        'All 13 distinct configuration families require current inactive review.',
      );
      for (const r of selected.filter(Boolean))
        need(
          input.effectiveFrom &&
            r.effective_from <= input.effectiveFrom &&
            (!r.effective_to ||
              (input.effectiveTo && r.effective_to >= input.effectiveTo)),
          'Configuration must cover the entire proposed effective interval.',
        );
      for (const r of selected.filter(Boolean)) {
        const [full] = await m.query(
          'SELECT payload FROM finance_configuration_releases WHERE id=$1',
          [r.id],
        );
        try {
          validateSetupConfiguration({
            kind: r.kind,
            payload: full.payload,
          } as any);
        } catch {
          issues.push(`${r.kind} needs its complete typed setup contract.`);
        }
        if (
          r.kind === 'POSTING_RULES' &&
          input.purpose === 'COMPANY_SETUP' &&
          !deferProducts &&
          !full.payload?.productMapping
        ) {
          issues.push(
            'A reviewed complete product mapping is required for company setup.',
          );
        }
        if (r.kind === 'POSTING_RULES' && full.payload?.productMapping) {
          try {
            await prepareProductMap(
              m,
              actor.sourceCompanyId!,
              full.payload,
              r.effective_from,
              r.effective_to,
              false,
            );
            need(
              productMapMatchesLegalScope(
                legalAnswers.productIds,
                full.payload.productMapping.entries,
              ),
              'In-scope product mappings must match the independently reviewed legal perimeter.',
            );
          } catch {
            issues.push(
              'Product mapping source or version changed; prepare and review a new configuration.',
            );
          }
        }
        if (r.kind === 'POSTING_RULES' && full.payload?.premiumTemplate) {
          const template = full.payload.premiumTemplate;
          need(
            input.purpose === 'COMPANY_SETUP' &&
              basis?.accountingBasis === 'IFRS' &&
              chart &&
              chart.chartReleaseId === template.chartReleaseId &&
              chart.chartReleaseHash === template.chartReleaseHash,
            'Select the reviewed insurer chart used to prepare the premium posting template.',
          );
        }
        if (
          r.kind === 'POSTING_RULES' &&
          a.standardPackage === STANDARD_MANUAL_LEDGER
        ) {
          const rules = full.payload?.rules;
          need(
            Array.isArray(rules) &&
              rules.length === 1 &&
              rules[0]?.economicEffectKey === 'MANUAL' &&
              rules[0]?.sourceEvent === 'MANUAL' &&
              rules[0]?.enabled === false &&
              rules[0]?.financialPosting === true,
            'Standard bookkeeping requires the reviewed manual journal rule and holds all automatic posting.',
          );
        }
        if (r.kind === 'TAX_RULES') {
          const taxIds = full.payload.sourceTaxRuleIds;
          if (deferProducts)
            need(
              full.payload.sourceTaxCatalogue ===
                MANUAL_BOOKKEEPING_TAX_CATALOGUE,
              'Review insurance products before configuring source transaction taxes.',
            );
          if (
            full.payload.sourceTaxCatalogue === MANUAL_BOOKKEEPING_TAX_CATALOGUE
          ) {
            need(
              input.purpose === 'COMPANY_SETUP' &&
                a.standardPackage === STANDARD_MANUAL_LEDGER &&
                inventory.book.business_profile === 'GENERAL_INSURER' &&
                inventory.book.jurisdiction_code === 'TZ' &&
                inventory.company.company_type === 'INSURANCE_COMPANY' &&
                isManualBookkeepingBasis(basis),
              'Deferred source tax calculations require the standard TZS manual bookkeeping scope.',
            );
            continue;
          }
          const noSourceRules =
            full.payload.sourceTaxCatalogue === 'NO_SOURCE_TAX_RULES';
          if (noSourceRules) {
            const legal = latest.find((v) => v.step === 'G04-01');
            const profile = inventory.tanzaniaSource?.profile;
            need(
              legal?.subject.input.answers.noOwnProducts === true &&
                profile &&
                profile.mainlandVat !== 'REGISTERED' &&
                profile.zanzibarVat !== 'REGISTERED' &&
                (!requireDocuments ||
                  input.evidence.some(
                    (e) => e.purpose === 'TAX_APPLICABILITY',
                  )),
              'An empty source tax catalogue requires a reviewed company without own products or registered VAT.',
            );
          }
          try {
            const rows = selectSetupTaxRules(
              inventory.taxRules,
              full.payload.sourceTaxCatalogue,
              Array.isArray(taxIds) ? taxIds : [],
              input.effectiveFrom!,
              input.effectiveTo,
            );
            need(
              (noSourceRules || rows.length > 0) &&
                financeConfigurationHash(rows) === full.payload.sourceRuleHash,
              'Source tax rules changed or are not fully evidenced by the reviewed configuration.',
            );
          } catch {
            issues.push(
              'Source tax rules are unavailable or do not cover the approved interval.',
            );
          }
        }
        if (r.kind === 'CURRENCY_RULES') {
          const assessment = latest.find((r) => r.step === 'G04-03');
          const agreed = assessment?.subject.input.answers;
          need(
            assessment &&
              full.payload.assessmentReference ===
                assessment.id + '/' + assessment.subject_hash &&
              [
                'functionalCurrency',
                'presentationCurrencies',
                'transactionCurrencies',
                'currencyScales',
                'rateSources',
                'maximumRateAgeDays',
                'roundingMode',
              ].every(
                (k) =>
                  financeConfigurationHash(full.payload[k] ?? null) ===
                  financeConfigurationHash(agreed?.[k] ?? null),
              ),
            'Currency rules must exactly match the reviewed functional-currency assessment.',
          );
        }
      }
    }
    if (input.step === 'G04-08') {
      const assessment = latest.find(
        (row) =>
          row.step === 'G04-03' &&
          row.state === 'REVIEWED_INACTIVE' &&
          (!standardBookReview ||
            row.subject.standardBookReview?.confirmationHash ===
              standardBookReview.confirmationHash),
      );
      const assessmentReference =
        assessment &&
        standardBookAssessmentReference({
          id: assessment.id,
          hash: assessment.subject_hash,
        });
      if (Array.isArray(a.policyDecisions))
        for (const decision of a.policyDecisions.filter(setupObject)) {
          if (decision.disposition === 'DEFERRED') continue;
          const policy = inventory.policies.find(
            (p: any) =>
              p.id === decision.policyVersionId &&
              p.definition_hash === decision.policyVersionHash &&
              p.policy_code === decision.id,
          );
          const expected =
            decision.disposition === 'NOT_APPLICABLE'
              ? 'NOT_APPLICABLE'
              : 'APPROVED';
          const expectedProfile =
            inventory.book.business_profile === 'GENERAL_INSURER'
              ? 'INSURER'
              : inventory.book.business_profile;
          const latestPolicy = inventory.policies.find(
            (p: any) =>
              p.policy_code === decision.id && p.profile === policy?.profile,
          );
          need(
            policy &&
              latestPolicy?.id === policy.id &&
              policy.profile === expectedProfile &&
              policy.state === expected &&
              input.effectiveFrom &&
              policy.definition.effectiveFrom <= input.effectiveFrom &&
              (!policy.definition.effectiveTo ||
                (input.effectiveTo &&
                  policy.definition.effectiveTo >= input.effectiveTo)) &&
              (decision.disposition !== 'PROPOSED_TREATMENT' ||
                policy.definition.treatment === decision.selection),
            `${decision.id} needs its exact latest independently approved inactive policy treatment or approved nonapplicability. A setup declaration cannot replace native policy approval.`,
          );
          if (policy)
            for (const reference of policy.definition.evidenceReferences ??
              []) {
              if (assessmentReference && reference === assessmentReference)
                continue;
              const match = /^document:([^:]+):([^:]+):([a-f0-9]{64})$/.exec(
                reference,
              );
              need(
                match &&
                  (await this.evidenceAvailable(m, actor, scope, {
                    documentId: match[1],
                    id: match[2],
                    hash: match[3],
                    purpose: 'POLICY_REVIEW',
                  })),
                `${decision.id} policy evidence must remain owned and available.`,
              );
            }
        }
      for (const [field, catalog] of [
        ['policyDecisions', FINANCE_SETUP_CATALOG.policies],
        ['decisionSelections', FINANCE_SETUP_CATALOG.decisions],
      ] as const) {
        const rows = a[field];
        need(
          Array.isArray(rows) &&
            rows.length === catalog.length &&
            rows.every(setupObject) &&
            new Set(rows.map((r: any) => r?.id)).size === catalog.length &&
            catalog.every((c) => rows.some((r: any) => r?.id === c.id)),
          `Cover each baseline ${field === 'policyDecisions' ? 'policy' : 'decision'} exactly once.`,
        );
      }
    }
    if (
      input.step === 'G04-09' &&
      a.environment === 'ISOLATED_VALIDATION_LEDGER'
    ) {
      const [rehearsal] =
        setupUuid(a.reviewedRehearsalId) && setupHash(a.reviewedRehearsalHash)
          ? await m.query(
              `SELECT d.payload, context.payload AS context FROM finance_foundation_documents d
             JOIN finance_foundation_decisions decision ON decision.document_id=d.id AND decision.subject_hash=d.subject_hash AND decision.state='REVIEWED'
             JOIN finance_foundation_documents context ON context.id=d.parent_id AND context.subject_hash=d.payload->>'contextHash'
               AND context.tenant_id=d.tenant_id AND context.legal_entity_id=d.legal_entity_id AND context.book_id=d.book_id
             WHERE d.tenant_id=$1 AND d.legal_entity_id=$2 AND d.book_id=$3 AND d.id=$4 AND d.subject_hash=$5
               AND d.kind='B45_ACCEPTANCE' AND d.mode='VALIDATION' AND context.kind='CURRENCY_CONTEXT'
             FOR SHARE OF d,decision,context`,
              [
                ...this.ids(actor, scope),
                a.reviewedRehearsalId,
                a.reviewedRehearsalHash,
              ],
            )
          : [];
      need(
        input.purpose === 'COMPANY_SETUP' &&
          a.standardPackage === STANDARD_MANUAL_LEDGER &&
          a.checksPassed === 1 &&
          rehearsal &&
          isStandardManualLedger(rehearsal.context) &&
          rehearsal.payload.from === input.effectiveFrom &&
          rehearsal.payload.to === input.effectiveTo &&
          rehearsal.payload.scope === 'FOUNDATION_ONLY' &&
          rehearsal.payload.technicalFinancialEffects === 0 &&
          setupHash(rehearsal.payload.reportEvidenceHash) &&
          rehearsal.payload.historicalProtectionHash ===
            a.reconciliationEvidenceHash,
        'Use the exact reviewed validation report and reconciled opening evidence for the standard bookkeeping rehearsal.',
      );
    }
    if (['G04-05', 'G04-09'].includes(input.step)) {
      const hash =
        input.step === 'G04-05'
          ? a.populationEvidenceHash
          : a.reconciliationEvidenceHash;
      const recordedHash =
        standardBookReview?.confirmationHash ??
        (!input.evidence.length
          ? input.step === 'G04-05'
            ? this.populationReviewHash(input)
            : await this.reviewedOpeningHash(m, actor, scope, input)
          : undefined);
      need(
        input.evidence.some((e) => e.hash === hash) ||
          (!!recordedHash && recordedHash === hash),
        input.step === 'G04-05'
          ? 'Review the recorded population and reconciliation details.'
          : 'Select the reviewed rehearsal opening for this cutover.',
      );
    }
    if (input.step === 'G04-10') {
      need(
        inventory.book.state === 'DRAFT',
        'This workflow completes inactive setup review only.',
      );
      need(
        !inventory.policies.some((p: any) => p.state === 'ACTIVE'),
        'No policy may be activated by inactive setup review.',
      );
    }
    return [...new Set(issues)];
  }

  async overview(actor: FoundationActor, scope: FinanceBookSelection) {
    return this.withAccess(
      actor,
      scope,
      'READ',
      FinancePermissions.FOUNDATION_READ,
      async (m) => {
        const inventory = await this.inventory(m, actor, scope),
          latest = await this.latest(m, actor, scope);
        const steps: {
          id: string;
          title: string;
          latest: ReturnType<FinanceSetupService['summary']> | null;
          issues: string[];
          complete: boolean;
        }[] = [];
        for (const [id, title] of FINANCE_SETUP_STEPS) {
          const row = latest.find((r) => r.step === id);
          const input = row
            ? setupInput(row.subject.input)
            : setupInput({
                step: id,
                version: 1,
                effectiveFrom: null,
                effectiveTo: null,
                answers: {},
                dependencies: [],
                evidence: [],
              });
          const issues = await this.issues(
            m,
            actor,
            scope,
            input,
            inventory,
            row?.subject.standardBookReview,
          );
          if (
            row &&
            financeConfigurationHash(this.sourceSnapshot(input, inventory)) !==
              row.subject.sourceHash
          )
            issues.push('The source snapshot changed; create a new version.');
          steps.push({
            id,
            title,
            latest: row ? this.summary(row) : null,
            issues,
            complete: row?.state === 'REVIEWED_INACTIVE' && issues.length === 0,
          });
        }
        const demonstration = latest.some(
          (r) => r.subject.input.purpose === 'DEMONSTRATION',
        );
        const assessment = latest.find((row) => row.step === 'G04-03')?.subject
          .input.answers;
        const [dates]: {
          today: string;
          fallbackEnd: string;
          appointmentEnd: string | null;
        }[] = await m.query(
          `WITH company_zone AS (
             SELECT COALESCE((SELECT name FROM pg_timezone_names WHERE name=$4),$5) AS zone
           ), book_day AS (
             SELECT zone,(statement_timestamp() AT TIME ZONE zone)::date AS today FROM company_zone
           )
           SELECT today::text,(today + interval '1 year')::date::text AS "fallbackEnd",
             (SELECT min((LEAST(a.valid_to,i.valid_to) AT TIME ZONE book_day.zone)::date)::text
                FROM finance_configuration_authorities a
                JOIN finance_foundation_identity_bindings i USING (tenant_id,legal_entity_id,book_id,subject_id,natural_person_id)
                WHERE a.tenant_id=$1 AND a.legal_entity_id=$2 AND a.book_id=$3
                  AND a.state='ENABLED' AND a.permission IN ('PREPARE_CONFIG','REVIEW_CONFIG')
                  AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp()
                  AND (a.valid_to IS NULL OR a.valid_to>statement_timestamp())
                  AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp()
                  AND (i.valid_to IS NULL OR i.valid_to>statement_timestamp())
             ) AS "appointmentEnd"
           FROM book_day`,
          [
            ...this.ids(actor, scope),
            inventory.company.operating_timezone,
            inventory.book.jurisdiction_code === 'TZ'
              ? 'Africa/Dar_es_Salaam'
              : 'UTC',
          ],
        );
        const profile = inventory.tanzaniaSource?.profile;
        const inclusiveEnds =
          profile?.licensing === 'OUTSIDE_REGULATED_ACTIVITY'
            ? []
            : [
                inventory.legalIdentifiers.expiresOn,
                ...(profile?.licensing === 'REGULATED' &&
                profile.licenceCycle === 'ANNUAL_MAINTENANCE'
                  ? [profile.maintenanceThrough]
                  : []),
              ];
        const ends = [
          dates.appointmentEnd,
          ...inclusiveEnds
            .filter(isFinanceDate)
            .map((date) =>
              new Date(Date.parse(date + 'T00:00:00Z') + 86400000)
                .toISOString()
                .slice(0, 10),
            ),
        ].filter(isFinanceDate);
        const effectiveTo = ends.sort()[0] ?? dates.fallbackEnd;
        const appointments = ['INSURER', 'GENERAL_INSURER'].includes(
          inventory.book.business_profile,
        )
          ? await m.query(
              `SELECT i.id AS "bindingId", i.authority_reference AS reference, a.permission
               FROM finance_foundation_identity_bindings i
               JOIN finance_configuration_authorities a USING (tenant_id,legal_entity_id,book_id,subject_id,natural_person_id)
               JOIN users u ON u.id::text=i.source_user_id::text
               JOIN company_users cu ON cu.user_id::text=u.id::text AND cu.company_id::text=i.source_company_id::text
               WHERE i.tenant_id=$1 AND i.legal_entity_id=$2 AND i.book_id=$3 AND i.source_company_id=$4
                 AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp() AND (i.valid_to IS NULL OR i.valid_to>statement_timestamp())
                 AND a.revoked_at IS NULL AND a.valid_from<=statement_timestamp() AND (a.valid_to IS NULL OR a.valid_to>statement_timestamp())
                 AND a.state='ENABLED' AND a.permission IN ('PREPARE_CONFIG','REVIEW_CONFIG')
                 AND u.status='active' AND u.deleted_at IS NULL AND cu.status='active'`,
              [...this.ids(actor, scope), actor.sourceCompanyId],
            )
          : [];
        const journalApprovalRoles: { code: string; name: string }[] =
          await m.query(
            `SELECT DISTINCT a.role_code AS code, COALESCE(r.display_name, a.role_code) AS name
           FROM finance_approval_mandates a LEFT JOIN roles r ON r.name=a.role_code
             AND (r.company_id::text=$4 OR (r.company_id IS NULL AND r.scope='tenant_template'))
           WHERE a.tenant_id=$1 AND a.legal_entity_id=$2 AND a.book_id=$3
             AND a.state='ENABLED' AND a.revoked_at IS NULL
             AND a.valid_from<=statement_timestamp() AND a.valid_to>statement_timestamp()
           ORDER BY code, name`,
            [...this.ids(actor, scope), actor.sourceCompanyId],
          );
        const viewerAppointments = await this.currentSetupAppointments(
          m,
          [...this.ids(actor, scope), actor.subjectId, actor.naturalPersonId],
          ['PREPARE_CONFIG', 'REVIEW_CONFIG'],
        );
        return {
          scope: { tenantId: actor.tenantId, ...scope },
          viewerIdentity: {
            subjectId: actor.subjectId,
            naturalPersonId: actor.naturalPersonId,
            singleUserReview: await canSelfReviewBook(m, scope.bookId, actor),
            hasSetupPreparerAppointment:
              viewerAppointments.filter(
                (item) => item.permission === 'PREPARE_CONFIG',
              ).length === 1,
            hasSetupReviewerAppointment:
              viewerAppointments.filter(
                (item) => item.permission === 'REVIEW_CONFIG',
              ).length === 1,
          },
          inventory,
          suggestedSetupPeriod: {
            effectiveFrom: dates.today,
            effectiveTo: effectiveTo > dates.today ? effectiveTo : null,
          },
          appointments,
          journalApprovalRoles,
          bookRole: assessment?.bookRole ?? null,
          functionalCurrency: assessment?.functionalCurrency ?? null,
          accountingBasis: assessment?.accountingBasis ?? null,
          operating: await operatingInventory(
            m,
            this.ids(actor, scope),
            actor.sourceCompanyId!,
          ),
          steps,
          catalog: FINANCE_SETUP_CATALOG,
          configurationKinds: CONFIGURATION_KINDS,
          complete: steps.every((s) => s.complete),
          completionMeaning: demonstration
            ? 'DEMONSTRATION_ONLY'
            : 'INACTIVE_SETUP_REVIEW_ONLY',
          financialEffects: 0,
          activationAuthorized: false,
        };
      },
    );
  }

  async activateBook(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    request: Record<string, unknown>,
  ) {
    if (
      !setupUuid(request.setupId) ||
      !setupHash(request.setupHash) ||
      !setupUuid(request.releaseId) ||
      !setupHash(request.releaseHash) ||
      !setupText(request.reason, 2000)
    )
      throw new BadRequestException(
        'Select the exact reviewed setup and ledger release and record the activation reason.',
      );
    return this.withAccess(
      actor,
      scope,
      'RELEASE',
      FinancePermissions.FOUNDATION_RELEASE,
      async (m, authority) => {
        const rows = await this.latest(m, actor, scope);
        const final = rows.find((r) => r.step === 'G04-10');
        if (
          rows.length !== FINANCE_SETUP_STEPS.length ||
          !final ||
          final.id !== request.setupId ||
          final.subject_hash !== request.setupHash ||
          rows.some(
            (r) =>
              r.state !== 'REVIEWED_INACTIVE' ||
              r.subject.input.purpose !== 'COMPANY_SETUP',
          )
        )
          throw new ConflictException(
            'All ten current company setup reviews must be complete.',
          );
        if (await hasBookReviewConflict(m, scope.bookId, actor, final))
          throw new ForbiddenException(
            'An independent release officer must activate the reviewed setup.',
          );
        const inventory = await this.inventory(m, actor, scope);
        const issues = await this.issues(
          m,
          actor,
          scope,
          setupInput(final.subject.input),
          inventory,
          final.subject.standardBookReview,
        );
        for (const row of rows)
          await this.exact(m, actor, scope, row.id, row.subject_hash);
        if (issues.length) throw new ConflictException(issues);
        if (!this.ledger)
          throw new ConflictException(
            'Ledger release verification is unavailable.',
          );
        await this.ledger.verifyOperatingRelease(
          m,
          actor,
          scope,
          authority,
          inventory.book.business_profile,
          request.releaseId as string,
          request.releaseHash as string,
          request.reason as string,
        );
        return releaseBook(
          m,
          actor,
          this.ids(actor, scope),
          authority,
          rows,
          request,
        );
      },
    ).catch((error: unknown) => {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        ['40001', '40P01'].includes(String(error.code))
      ) {
        throw new ConflictException(
          'Another operator changed this book during activation. Refresh its current activation before retrying.',
        );
      }
      throw error;
    });
  }

  async withdrawBook(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: string,
    reason: unknown,
  ) {
    if (!setupUuid(id) || !setupText(reason, 2000))
      throw new BadRequestException(
        'Select the activation and supply a withdrawal reason.',
      );
    return this.withAccess(
      actor,
      scope,
      'RELEASE',
      FinancePermissions.FOUNDATION_RELEASE,
      (m) => withdrawBook(m, actor, this.ids(actor, scope), id, reason),
    );
  }

  historicalJournalStatus(actor: FoundationActor, scope: FinanceBookSelection) {
    return this.withAccess(
      actor,
      scope,
      'RELEASE',
      FinancePermissions.FOUNDATION_RELEASE,
      (m) =>
        historicalJournalArchiveStatus(m, {
          ...scope,
          companyId: actor.sourceCompanyId!,
          tenantId: actor.tenantId,
        }),
    );
  }

  archiveHistoricalJournals(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    request: Record<string, unknown>,
  ) {
    const { openingId, openingHash, reason } = request;
    if (
      !setupUuid(openingId) ||
      !setupHash(openingHash) ||
      !setupText(reason, 2000)
    )
      throw new BadRequestException(
        'Select the reviewed opening balances and record a reason for archiving the historical journals.',
      );
    return this.withAccess(
      actor,
      scope,
      'RELEASE',
      FinancePermissions.FOUNDATION_RELEASE,
      (m, authorityId) =>
        archiveHistoricalJournalBatch(
          m,
          {
            ...scope,
            companyId: actor.sourceCompanyId!,
            tenantId: actor.tenantId,
          },
          {
            openingId,
            openingHash,
            reason,
            authorityId,
            actorId: actor.subjectId,
          },
        ),
    ).catch((error: unknown) => {
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        ['40001', '40P01'].includes(String(error.code))
      )
        throw new ConflictException(
          'Another operator updated the journal archive. Refresh the book before retrying.',
        );
      throw error;
    });
  }

  async evidenceAvailable(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    e: SetupEvidence,
  ) {
    return (
      (
        await m.query(
          `SELECT v.id FROM document_versions v JOIN documents d ON d.id=v.document_id AND d.company_id=v.company_id WHERE v.id=$1 AND v.document_id=$2 AND v.sha256_hash=$3 AND v.company_id=$4 AND v.status='AVAILABLE' AND d.status='AVAILABLE' AND ((d.owner_type='COMPANY' AND d.owner_id=$4) OR (d.owner_type='FINANCE_SETUP' AND d.owner_id=$5)) FOR SHARE OF v,d`,
          [e.id, e.documentId, e.hash, actor.sourceCompanyId, scope.bookId],
        )
      ).length === 1
    );
  }

  private summary(row: Row) {
    return {
      id: row.id,
      step: row.step,
      version: row.version,
      subjectHash: row.subject_hash,
      state: row.state,
      makerSubjectId: row.maker_subject_id,
      makerNaturalPersonId: row.maker_natural_person_id,
    };
  }

  async detail(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: string,
    hash: string,
  ) {
    return this.withAccess(
      actor,
      scope,
      'READ',
      FinancePermissions.FOUNDATION_READ,
      async (m) => this.exact(m, actor, scope, id, hash),
    );
  }
  private async exact(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: string,
    hash: string,
  ): Promise<Row> {
    if (!setupUuid(id) || !setupHash(hash))
      throw new BadRequestException(
        'Exact setup version and hash are required.',
      );
    const [row] = await m.query(
      'SELECT * FROM finance_setup_versions WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND id=$4 FOR SHARE',
      [...this.ids(actor, scope), id],
    );
    if (
      !row ||
      row.subject_hash !== hash ||
      financeConfigurationHash(row.subject) !== hash ||
      canonicalFinanceJson(row.subject) !== row.canonical_subject
    )
      throw new ForbiddenException(
        'Exact setup version is unavailable in this book.',
      );
    const events = await m.query(
      'SELECT * FROM finance_setup_events WHERE version_id=$1 ORDER BY sequence',
      [id],
    );
    let previous: string | null = null,
      state: FinanceSetupState | null = null,
      sequence = 0;
    for (const e of events) {
      if (
        e.sequence !== ++sequence ||
        e.previous_hash !== previous ||
        e.from_state !== state ||
        financeConfigurationHash(e.event_subject) !== e.event_hash ||
        canonicalFinanceJson(e.event_subject) !== e.canonical_event
      )
        throw new ConflictException('Setup audit-chain evidence differs.');
      previous = e.event_hash;
      state = e.to_state;
    }
    if (!state) throw new ConflictException('Setup creation audit is missing.');
    return { ...row, state, events };
  }

  async preview(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    value: unknown,
  ) {
    const input = setupInput(value);
    return this.withAccess(
      actor,
      scope,
      'PREPARE_CONFIG',
      FinancePermissions.SETUP_PREPARE,
      async (m) => {
        const inventory = await this.inventory(m, actor, scope);
        completeSetupDefaults(input, inventory.book.jurisdiction_code);
        await this.completeReviewReferences(m, actor, scope, input);
        return { issues: await this.issues(m, actor, scope, input, inventory) };
      },
    );
  }

  async create(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    value: unknown,
    reason: unknown,
    submitReason?: unknown,
    standardBookReview?: StandardBookReview,
  ) {
    const input = setupInput(value);
    if (submitReason !== undefined && !setupText(submitReason))
      throw new BadRequestException('Enter a reason for submitting the setup.');
    if (reason != null && (typeof reason !== 'string' || reason.length > 4000))
      throw new BadRequestException('Enter a valid preparation reason.');
    const auditReason =
      typeof reason === 'string' && reason.trim()
        ? reason.trim()
        : 'Draft saved without a reason.';
    return this.withAccess(
      actor,
      scope,
      'PREPARE_CONFIG',
      FinancePermissions.SETUP_PREPARE,
      async (m, authority) => {
        if (input.purpose === 'DEMONSTRATION') {
          const [database] = await m.query(
            'SELECT current_database() AS name,inet_server_addr()::text AS host',
          );
          if (
            !database.name.startsWith('insurance_portal_test_') ||
            !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
              database.host.split('/')[0],
            )
          )
            throw new ConflictException(
              'Demonstration setup is restricted to an isolated local test database.',
            );
        }
        await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          [...this.ids(actor, scope), input.step].join('/'),
        ]);
        const [last] = await m.query(
          'SELECT COALESCE(max(version),0)::int AS version FROM finance_setup_versions WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND step=$4',
          [...this.ids(actor, scope), input.step],
        );
        if (input.version !== last.version + 1)
          throw new ConflictException(
            'The setup version changed; refresh before preparing the next version.',
          );
        const inventory = await this.inventory(m, actor, scope);
        completeSetupDefaults(input, inventory.book.jurisdiction_code);
        if (!standardBookReview)
          await this.completeReviewReferences(m, actor, scope, input);
        const sourceSnapshot = this.sourceSnapshot(input, inventory);
        const subject = {
          schema: 'FINANCE_SETUP_V1',
          step: input.step,
          version: input.version,
          scope: { tenantId: actor.tenantId, ...scope },
          makerSubjectId: actor.subjectId,
          makerNaturalPersonId: actor.naturalPersonId,
          input,
          ...(standardBookReview && { standardBookReview }),
          sourceSnapshot,
          sourceHash: financeConfigurationHash(sourceSnapshot),
        };
        const canonical = canonicalFinanceJson(subject),
          hash = financeConfigurationHash(subject),
          id = randomUUID();
        await m.query(
          `INSERT INTO finance_setup_versions(id,tenant_id,legal_entity_id,book_id,step,version,maker_subject_id,maker_natural_person_id,subject,canonical_subject,subject_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            id,
            ...this.ids(actor, scope),
            input.step,
            input.version,
            actor.subjectId,
            actor.naturalPersonId,
            subject,
            canonical,
            hash,
          ],
        );
        await this.event(
          m,
          actor,
          scope,
          id,
          'CREATE',
          null,
          'DRAFT',
          authority,
          auditReason,
        );
        const issues = await this.issues(
          m,
          actor,
          scope,
          input,
          inventory,
          standardBookReview,
        );
        const submitted = !issues.length && typeof submitReason === 'string';
        if (submitted) {
          await this.event(
            m,
            actor,
            scope,
            id,
            'SUBMIT',
            'DRAFT',
            'SUBMITTED',
            authority,
            submitReason,
          );
        }
        return {
          id,
          subjectHash: hash,
          state: submitted ? 'SUBMITTED' : 'DRAFT',
          issues,
          financialEffects: 0,
        };
      },
    );
  }

  async isCompanyAdmin(m: EntityManager, actor: FoundationActor) {
    const [company] = await m.query(
      'SELECT company_type FROM companies WHERE id=$1',
      [actor.sourceCompanyId],
    );
    const role =
      company &&
      ADMIN_ROLE_BY_COMPANY_TYPE[company.company_type as CompanyType];
    if (!role) return false;
    return (
      (
        await m.query(
          `SELECT r.id FROM company_users cu JOIN company_user_roles cr ON cr.company_user_id::text=cu.id::text JOIN roles r ON r.id::text=cr.role_id::text WHERE cu.company_id=$1 AND cu.user_id=$2 AND cu.status='active' AND r.name=$3 AND (r.company_id::text=cu.company_id::text OR (r.company_id IS NULL AND r.scope='tenant_template'))`,
          [actor.sourceCompanyId, actor.sourceUserId, role],
        )
      ).length > 0
    );
  }

  async transition(
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: string,
    hash: string,
    action: FinanceSetupAction,
    reason: string,
  ) {
    if (
      !['SUBMIT', 'REVIEW_INACTIVE', 'REJECT'].includes(action) ||
      !setupText(reason) ||
      !setupUuid(id) ||
      !setupHash(hash)
    )
      throw new BadRequestException(
        'A supported inactive decision, exact version and reason are required.',
      );
    const submit = action === 'SUBMIT';
    return this.withAccess(
      actor,
      scope,
      submit ? 'PREPARE_CONFIG' : 'REVIEW_CONFIG',
      submit
        ? FinancePermissions.SETUP_PREPARE
        : FinancePermissions.SETUP_REVIEW,
      async (m, authority) => {
        await m.query(
          'SELECT id FROM finance_setup_versions WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND id=$4 FOR UPDATE',
          [...this.ids(actor, scope), id],
        );
        const row = await this.exact(m, actor, scope, id, hash),
          latest = (await this.latest(m, actor, scope)).find(
            (r) => r.step === row.step,
          );
        if (latest?.id !== id || row.state !== (submit ? 'DRAFT' : 'SUBMITTED'))
          throw new ConflictException(
            'Only the latest version in the expected state may be decided.',
          );
        const maker =
          row.maker_subject_id === actor.subjectId ||
          row.maker_natural_person_id === actor.naturalPersonId;
        if (submit && !maker)
          throw new ForbiddenException({
            code: 'FINANCE_DRAFT_PREPARER_REQUIRED',
            message:
              'The preparer who saved this draft can submit it. To submit your own version, edit the step and save a new draft.',
          });
        if (
          !submit &&
          (await hasBookReviewConflict(m, scope.bookId, actor, row))
        )
          throw new ForbiddenException(
            'Preparation and independent review require different natural persons.',
          );
        if (
          !submit &&
          ['G04-01', 'G04-02', 'G04-03', 'G04-08', 'G04-10'].includes(
            row.step,
          ) &&
          !(await this.isCompanyAdmin(m, actor))
        )
          throw new ForbiddenException(
            'This setup decision requires the scoped company admin.',
          );
        const input = setupInput(row.subject.input),
          inventory = await this.inventory(m, actor, scope);
        if (action !== 'REJECT') {
          const issues = await this.issues(
            m,
            actor,
            scope,
            input,
            inventory,
            row.subject.standardBookReview,
          );
          if (
            financeConfigurationHash(this.sourceSnapshot(input, inventory)) !==
            row.subject.sourceHash
          )
            issues.push('Source records changed after preparation.');
          if (issues.length)
            throw new ConflictException({
              code: 'FINANCE_SETUP_INCOMPLETE',
              message: 'Resolve setup evidence before submitting or reviewing.',
              issues,
            });
        }
        const state = submit
          ? 'SUBMITTED'
          : action === 'REJECT'
            ? 'REJECTED'
            : 'REVIEWED_INACTIVE';
        await this.event(
          m,
          actor,
          scope,
          id,
          action,
          row.state,
          state,
          authority,
          reason,
        );
        const policyReviewMandates =
          action === 'REVIEW_INACTIVE' && row.step === 'G04-02'
            ? await this.appointPolicyReview(
                m,
                actor,
                scope,
                input,
                id,
                hash,
                authority,
              )
            : 0;
        return {
          id,
          subjectHash: hash,
          state,
          financialEffects: 0,
          activationAuthorized: false,
          policyReviewMandates,
        };
      },
    );
  }

  /** An authenticated, independent G04-02 appointment grants review capabilities, never policy approval or activation. */
  private async appointPolicyReview(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    input: FinanceSetupInput,
    id: string,
    hash: string,
    authorityId: string,
  ) {
    const rows = await m.query(
      `SELECT i.* FROM finance_foundation_identity_bindings i JOIN users u ON u.id::text=i.source_user_id::text JOIN company_users cu ON cu.user_id::text=u.id::text AND cu.company_id::text=i.source_company_id::text WHERE i.id=ANY($1::uuid[]) AND i.tenant_id=$2 AND i.legal_entity_id=$3 AND i.book_id=$4 AND i.source_company_id=$5 AND i.revoked_at IS NULL AND i.valid_from<=statement_timestamp() AND i.valid_to>statement_timestamp() AND u.status='active' AND cu.status='active' FOR SHARE OF i,u,cu`,
      [
        [input.answers.preparerBindingId, input.answers.reviewerBindingId],
        ...this.ids(actor, scope),
        actor.sourceCompanyId,
      ],
    );
    const preparer = rows.find(
        (r: any) => r.id === input.answers.preparerBindingId,
      ),
      reviewer = rows.find(
        (r: any) => r.id === input.answers.reviewerBindingId,
      );
    if (
      !preparer ||
      !reviewer ||
      (await hasBookReviewConflict(
        m,
        scope.bookId,
        {
          subjectId: reviewer.subject_id,
          naturalPersonId: reviewer.natural_person_id,
        },
        {
          maker_subject_id: preparer.subject_id,
          maker_natural_person_id: preparer.natural_person_id,
        },
      ))
    )
      throw new ConflictException(
        'Current independent, bounded appointment identities are required.',
      );
    if (
      !(await this.isCompanyAdmin(m, {
        ...actor,
        sourceUserId: reviewer.source_user_id,
      }))
    )
      throw new ConflictException(
        'The selected company policy reviewer must hold the actual company-admin role.',
      );
    const [authority] = await m.query(
      'SELECT valid_to FROM finance_configuration_authorities WHERE id=$1',
      [authorityId],
    );
    if (!authority.valid_to)
      throw new ConflictException(
        'A bounded company-admin review mandate is required.',
      );
    const expires = new Date(
      Math.min(
        Date.parse(preparer.valid_to),
        Date.parse(reviewer.valid_to),
        Date.parse(authority.valid_to),
      ),
    );
    let written = 0;
    for (const [who, capability, role] of [
      [preparer, 'PREPARE', 'FINANCE_POLICY_PREPARER'],
      [reviewer, 'VALIDATE', 'COMPANY_ADMIN'],
      [reviewer, 'APPROVE', 'COMPANY_ADMIN'],
    ] as const) {
      const existing = await m.query(
        `SELECT id,company_role,valid_to FROM finance_policy_authorities WHERE tenant_id=$1 AND legal_entity_id=$2 AND book_id=$3 AND subject_id=$4 AND natural_person_id=$5 AND capability=$6 AND revoked_at IS NULL AND valid_from<=statement_timestamp() AND (valid_to IS NULL OR valid_to>statement_timestamp()) FOR SHARE`,
        [
          ...this.ids(actor, scope),
          who.subject_id,
          who.natural_person_id,
          capability,
        ],
      );
      if (existing.length) {
        if (
          existing.length !== 1 ||
          existing[0].company_role !== role ||
          !existing[0].valid_to ||
          Date.parse(existing[0].valid_to) > expires.getTime()
        )
          throw new ConflictException(
            'Existing policy remit must be explicitly reconciled before the appointment changes.',
          );
        continue;
      }
      await m.query(
        `INSERT INTO finance_policy_authorities(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,company_role,capability,authority_reference,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8,statement_timestamp(),$9)`,
        [
          ...this.ids(actor, scope),
          who.subject_id,
          who.natural_person_id,
          role,
          capability,
          (input.purpose === 'DEMONSTRATION' ? 'DEMONSTRATION-' : '') +
            'G04-02:' +
            id +
            ':' +
            hash,
          expires,
        ],
      );
      written++;
    }
    return written;
  }

  private async event(
    m: EntityManager,
    actor: FoundationActor,
    scope: FinanceBookSelection,
    id: string,
    action: string,
    fromState: FinanceSetupState | null,
    toState: FinanceSetupState,
    authorityId: string,
    reason: string,
  ) {
    const [previous] = await m.query(
      'SELECT sequence,event_hash FROM finance_setup_events WHERE version_id=$1 ORDER BY sequence DESC LIMIT 1',
      [id],
    );
    const event = {
      versionId: id,
      sequence: (previous?.sequence ?? 0) + 1,
      action,
      fromState,
      toState,
      actorSubjectId: actor.subjectId,
      actorNaturalPersonId: actor.naturalPersonId,
      identityBindingId: actor.identityBindingId!,
      authorityId,
      reason,
      previousHash: previous?.event_hash ?? null,
    };
    await m.query(
      `INSERT INTO finance_setup_events(tenant_id,legal_entity_id,book_id,version_id,sequence,action,from_state,to_state,actor_subject_id,actor_natural_person_id,identity_binding_id,authority_id,reason,previous_hash,event_subject,canonical_event,event_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [
        ...this.ids(actor, scope),
        id,
        event.sequence,
        action,
        fromState,
        toState,
        actor.subjectId,
        actor.naturalPersonId,
        actor.identityBindingId,
        authorityId,
        reason,
        event.previousHash,
        event,
        canonicalFinanceJson(event),
        financeConfigurationHash(event),
      ],
    );
  }
}
