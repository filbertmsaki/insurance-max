import { companyRegulatoryAuthority } from './company-regulatory-authority';
import {
  RegulatoryFrequency as ContractRegulatoryFrequency,
  RegulatoryObligationStatus as ContractRegulatoryObligationStatus,
  RegulatoryObligationType,
} from '@insurance-max/contracts';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { CompanyType } from '@insurance-max/portal-shared/enums/company-type.enum';
import { createHash, randomUUID } from 'crypto';
import {
  compareRegulatoryBasis,
  regulatoryLedgerBasis,
  reportingPeriods,
} from './regulatory-ledger-basis';
import { FINANCE_UUID } from '../../finance/foundation/finance-configuration/finance-configuration.types';
import { DateTime } from 'luxon';
import { In, Repository } from 'typeorm';
import { isPagedRequest } from '@insurance-max/portal-shared/dto/table-query.dto';
import { paginateQueryBuilder } from '@insurance-max/portal-shared/utils/paginate-query.util';

import type { RegulatoryListQueryDto } from '../dto/regulatory-list-query.dto';
import { Company } from '../../../platform/companies/entities/company.entity';
import { CompanyRegulatoryProfile } from '../entities/company-regulatory-profile.entity';
import { RegulatoryAuthorityProfile } from '../entities/regulatory-authority-profile.entity';
import { RegulatoryLevyAssessment } from '../entities/regulatory-levy-assessment.entity';
import { RegulatoryObligationDefinition } from '../entities/regulatory-obligation-definition.entity';
import { RegulatoryObligationInstance } from '../entities/regulatory-obligation-instance.entity';
import { RegulatoryReturnSubmission } from '../entities/regulatory-return-submission.entity';
import { RegulatoryReturn } from '../entities/regulatory-return.entity';
import {
  RegulatoryFrequency,
  RegulatoryReturnStatus,
} from '../enums/regulatory.enums';
import { RegulatoryDueDateService } from './regulatory-due-date.service';

type DueDateRule = {
  type: string;
  day: number;
  monthsAfterPeriod: number;
  adjustForWeekend: boolean;
  weekendAdjustment: 'NEXT_WORKING_DAY' | 'PREVIOUS_WORKING_DAY';
};

@Injectable()
export class RegulatoryCalendarService {
  constructor(
    @InjectRepository(Company)
    private readonly companyRepository: Repository<Company>,
    @InjectRepository(CompanyRegulatoryProfile)
    private readonly profileRepository: Repository<CompanyRegulatoryProfile>,
    @InjectRepository(RegulatoryAuthorityProfile)
    private readonly authorityRepository: Repository<RegulatoryAuthorityProfile>,
    @InjectRepository(RegulatoryObligationDefinition)
    private readonly definitionRepository: Repository<RegulatoryObligationDefinition>,
    @InjectRepository(RegulatoryObligationInstance)
    private readonly instanceRepository: Repository<RegulatoryObligationInstance>,
    @InjectRepository(RegulatoryReturn)
    private readonly returnRepository: Repository<RegulatoryReturn>,
    @InjectRepository(RegulatoryReturnSubmission)
    private readonly submissionRepository: Repository<RegulatoryReturnSubmission>,
    @InjectRepository(RegulatoryLevyAssessment)
    private readonly assessmentRepository: Repository<RegulatoryLevyAssessment>,
    private readonly dueDateService: RegulatoryDueDateService,
    private readonly configService: ConfigService,
  ) {}

  private async atomic<T>(
    companyId: string,
    work: (s: RegulatoryCalendarService) => Promise<T>,
  ): Promise<T> {
    return this.returnRepository.manager.transaction(async (m) => {
      await m.query(
        "SELECT b.id FROM finance_operating_setups s JOIN finance_accounting_books b ON b.id=s.book_id WHERE s.company_id=$1 AND s.book_role='PRIMARY' AND s.withdrawn_at IS NULL FOR SHARE OF b",
        [companyId],
      );
      await m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        'regulatory/' + companyId,
      ]);
      const scoped = new RegulatoryCalendarService(
        m.getRepository(Company),
        m.getRepository(CompanyRegulatoryProfile),
        m.getRepository(RegulatoryAuthorityProfile),
        m.getRepository(RegulatoryObligationDefinition),
        m.getRepository(RegulatoryObligationInstance),
        m.getRepository(RegulatoryReturn),
        m.getRepository(RegulatoryReturnSubmission),
        m.getRepository(RegulatoryLevyAssessment),
        this.dueDateService,
        this.configService,
      );
      return work(scoped);
    });
  }

  async getProfile(companyId: string) {
    return this.ensureProfile(companyId);
  }

  async updateProfile(
    companyId: string,
    dto: Partial<CompanyRegulatoryProfile>,
    userId?: string | null,
  ) {
    const profile = await this.ensureProfile(companyId);
    Object.assign(profile, {
      financial_year_start_month:
        dto.financial_year_start_month ?? profile.financial_year_start_month,
      regulator_name: dto.regulator_name ?? profile.regulator_name,
      regulator_code: dto.regulator_code ?? profile.regulator_code,
      timezone: dto.timezone ?? profile.timezone,
      levy_frequency: dto.levy_frequency ?? profile.levy_frequency,
      levy_rate: dto.levy_rate ?? profile.levy_rate,
      metadata: dto.metadata ?? profile.metadata,
      updated_by: userId ?? profile.updated_by,
    });

    const saved = await this.profileRepository.save(profile);
    await this.syncDefaultAuthorityFromProfile(saved);
    return saved;
  }

  async listAuthorities(companyId: string) {
    await this.ensureDefaultAuthorityProfile(companyId);
    return this.authorityRepository.find({
      where: { company_id: companyId },
      order: { authority_name: 'ASC' },
    });
  }

  async listDefinitions(companyId: string) {
    await this.ensureCanonicalSetup(companyId);
    return this.definitionRepository.find({
      where: { company_id: companyId, active: true },
      order: {
        obligation_name: 'ASC',
        version_number: 'DESC',
      },
    });
  }

  async listCalendar(companyId: string, query?: RegulatoryListQueryDto) {
    await this.ensureCanonicalSetup(companyId);
    await this.refreshObligationStatuses(companyId);

    if (query && isPagedRequest(query)) {
      const qb = this.instanceRepository
        .createQueryBuilder('instance')
        .where('instance.company_id = :companyId', { companyId });
      if (query.status) {
        qb.andWhere('instance.status = :status', { status: query.status });
      }
      const page = await paginateQueryBuilder(qb, query, {
        sortable: {
          due_at: 'instance.due_at',
          period: 'instance.period_start',
          status: 'instance.status',
          obligation: 'instance.obligation_reference',
          created_at: 'instance.created_at',
        },
        defaultSort: 'due_at',
        defaultOrder: 'ASC',
        searchable: ['instance.obligation_reference', 'instance.status'],
        tieBreaker: 'instance.id',
      });
      return {
        ...page,
        data: await this.enrichInstances(companyId, page.data),
      };
    }

    const instances = await this.instanceRepository.find({
      where: { company_id: companyId },
      order: { due_at: 'ASC', created_at: 'DESC' },
      take: 500,
    });
    return this.enrichInstances(companyId, instances);
  }

  private async enrichInstances(
    companyId: string,
    instances: RegulatoryObligationInstance[],
  ) {
    const returnIds = instances
      .map((instance) => instance.active_return_id)
      .filter((id): id is string => Boolean(id));
    const assessmentIds = instances
      .map((instance) => instance.active_levy_assessment_id)
      .filter((id): id is string => Boolean(id));
    const [definitions, authorities, returns, assessments] = await Promise.all([
      this.definitionRepository.find({ where: { company_id: companyId } }),
      this.authorityRepository.find({ where: { company_id: companyId } }),
      returnIds.length
        ? this.returnRepository.find({
            where: { company_id: companyId, id: In(returnIds) },
          })
        : Promise.resolve([] as RegulatoryReturn[]),
      assessmentIds.length
        ? this.assessmentRepository.find({
            where: { company_id: companyId, id: In(assessmentIds) },
          })
        : Promise.resolve([] as RegulatoryLevyAssessment[]),
    ]);

    const definitionsById = new Map(definitions.map((item) => [item.id, item]));
    const authoritiesById = new Map(authorities.map((item) => [item.id, item]));
    const returnsById = new Map(returns.map((item) => [item.id, item]));
    const assessmentsById = new Map(assessments.map((item) => [item.id, item]));

    return instances.map((instance) => {
      const definition = definitionsById.get(instance.definition_id) ?? null;
      const authority = definition
        ? (authoritiesById.get(definition.authority_profile_id) ?? null)
        : null;
      const activeReturn = instance.active_return_id
        ? (returnsById.get(instance.active_return_id) ?? null)
        : null;
      const activeAssessment = instance.active_levy_assessment_id
        ? (assessmentsById.get(instance.active_levy_assessment_id) ?? null)
        : null;

      return {
        ...instance,
        definition,
        authority,
        active_return: activeReturn,
        active_levy_assessment: activeAssessment,
        days_remaining: Math.ceil(
          DateTime.fromJSDate(instance.due_at).diffNow('days').days,
        ),
        allowed_actions: this.resolveAllowedActions(
          instance,
          activeReturn,
          activeAssessment,
        ),
      };
    });
  }

  async listReturns(companyId: string, query?: RegulatoryListQueryDto) {
    await this.ensureCanonicalSetup(companyId);

    if (query && isPagedRequest(query)) {
      const qb = this.returnRepository
        .createQueryBuilder('return')
        .where('return.company_id = :companyId', { companyId });
      if (query.status) {
        qb.andWhere('return.status = :status', { status: query.status });
      }
      const page = await paginateQueryBuilder(qb, query, {
        sortable: {
          created_at: 'return.created_at',
          return_no: 'return.return_no',
          status: 'return.status',
          period: 'return.period_end',
        },
        defaultSort: 'created_at',
        searchable: ['return.return_no', 'return.status'],
        tieBreaker: 'return.id',
      });
      return {
        ...page,
        data: await Promise.all(
          page.data.map((record) => this.enrichReturn(companyId, record)),
        ),
      };
    }

    const returns = await this.returnRepository.find({
      where: { company_id: companyId },
      order: { created_at: 'DESC' },
      take: 500,
    });

    return Promise.all(
      returns.map((record) => this.enrichReturn(companyId, record)),
    );
  }

  async getReturn(companyId: string, returnId: string) {
    await this.ensureCanonicalSetup(companyId);
    const record = await this.returnRepository.findOne({
      where: { id: returnId, company_id: companyId },
    });

    if (!record) {
      throw new NotFoundException('Regulatory return was not found');
    }

    return this.enrichReturn(companyId, record);
  }

  async getObligation(companyId: string, obligationId: string) {
    await this.ensureCanonicalSetup(companyId);
    await this.refreshObligationStatuses(companyId);

    const instance = await this.instanceRepository.findOne({
      where: { id: obligationId, company_id: companyId },
    });

    if (!instance) {
      throw new NotFoundException('Regulatory obligation was not found');
    }

    const [record] = await this.enrichInstances(companyId, [instance]);
    return record;
  }

  async generateForCompany(companyId: string, year: number, userId?: string) {
    return this.atomic(companyId, (s) =>
      s.applyGenerateForCompany(companyId, year, userId),
    );
  }

  private async applyGenerateForCompany(
    companyId: string,
    year: number,
    userId?: string,
  ) {
    const company = await this.companyRepository.findOne({
      where: { id: companyId },
    });
    if (!company) {
      throw new NotFoundException('Company was not found');
    }

    const { profile, definitions } = await this.ensureCanonicalSetup(
      companyId,
      company,
      userId,
    );

    const timezone =
      profile.timezone ??
      this.configService.get<string>('REGULATORY_DEFAULT_TIMEZONE') ??
      'Africa/Dar_es_Salaam';

    let generatedInstances = 0;
    let generatedReturns = 0;

    const authorities = new Map(
      (
        await this.authorityRepository.findBy({
          company_id: companyId,
          active: true,
        })
      ).map((a) => [a.id, a]),
    );
    for (const definition of definitions) {
      const authority = authorities.get(definition.authority_profile_id);
      if (!authority) continue;
      const periods = reportingPeriods(
        year,
        definition.frequency,
        timezone,
        profile.financial_year_start_month,
      );

      if (['EVENT_DRIVEN', 'AD_HOC'].includes(definition.frequency)) {
        const details = definition.definition_snapshot;
        if (
          typeof details?.periodStart === 'string' &&
          typeof details?.periodEnd === 'string'
        ) {
          const start = DateTime.fromISO(details.periodStart, {
              zone: timezone,
            }),
            end = DateTime.fromISO(details.periodEnd, { zone: timezone }).endOf(
              'day',
            );
          const fiscal = DateTime.fromObject(
            { year, month: profile.financial_year_start_month, day: 1 },
            { zone: timezone },
          );
          if (start >= fiscal && start < fiscal.plus({ years: 1 }))
            periods.push({ start, end });
        }
      }
      for (const period of periods) {
        const day = period.start.toISODate()!;
        if (
          day < definition.effective_from ||
          (definition.effective_to && day > definition.effective_to)
        )
          continue;
        const existing = await this.instanceRepository.findOne({
          where: {
            definition_id: definition.id,
            period_start: period.start.toISODate() ?? '',
            period_end: period.end.toISODate() ?? '',
          },
        });

        let instance = existing;
        if (!instance) {
          const obligationReference = `${authority.authority_code}-${definition.obligation_code}-${period.start.toFormat('yyyyLLdd')}`;
          instance = await this.instanceRepository.save(
            this.instanceRepository.create({
              company_id: companyId,
              definition_id: definition.id,
              obligation_reference: obligationReference,
              period_start: period.start.toISODate() ?? '',
              period_end: period.end.toISODate() ?? '',
              due_at: this.dueDateService.calculateDueDateFromRule(
                definition.due_date_rule as DueDateRule,
                period.end,
                timezone,
              ),
              status: ContractRegulatoryObligationStatus.UPCOMING,
            }),
          );
          generatedInstances += 1;
        }

        const activeReturn = await this.ensureActiveReturn(
          companyId,
          instance,
          definition,
          year,
          userId,
        );
        if (activeReturn.created) {
          generatedReturns += 1;
        }
      }
    }

    return {
      company_id: companyId,
      year,
      generated_instances: generatedInstances,
      generated_returns: generatedReturns,
    };
  }

  async validateReturn(companyId: string, returnId: string, userId: string) {
    return this.atomic(companyId, (s) =>
      s.applyValidateReturn(companyId, returnId, userId),
    );
  }

  private async applyValidateReturn(
    companyId: string,
    returnId: string,
    userId: string,
  ) {
    const record = await this.requireReturn(companyId, returnId);
    this.assertEditable(record);
    const errors: string[] = [];

    if (!record.report_definition_code?.trim()) {
      errors.push('Report definition code is required');
    }

    if (!record.period_start || !record.period_end) {
      errors.push('Return period is required');
    }

    if (!record.source_cutoff_at) {
      record.source_cutoff_at = new Date();
    }

    const snapshot = this.buildReturnSnapshot(record);
    const snapshotHash = this.hashPayload(snapshot);
    record.return_snapshot = snapshot;
    record.return_snapshot_hash = snapshotHash;
    record.validation_results = {
      validatedBy: userId,
      validatedAt: new Date().toISOString(),
      errors,
    };
    record.status =
      errors.length > 0
        ? RegulatoryReturnStatus.VALIDATION_FAILED
        : RegulatoryReturnStatus.GENERATED;

    await this.returnRepository.save(record);
    return {
      return_id: record.id,
      valid: errors.length === 0,
      errors,
      snapshot_hash: snapshotHash,
    };
  }

  async reconcileReturn(companyId: string, returnId: string, userId: string) {
    return this.atomic(companyId, (s) =>
      s.applyReconcileReturn(companyId, returnId, userId),
    );
  }

  private async applyReconcileReturn(
    companyId: string,
    returnId: string,
    userId: string,
  ) {
    const record = await this.requireReturn(companyId, returnId);
    this.assertEditable(record);
    return this.measure(record, userId);
  }

  private async measure(record: RegulatoryReturn, userId: string) {
    const tolerance = String(
      this.configService.get<string>('REGULATORY_RECONCILIATION_TOLERANCE') ??
        '0.01',
    );
    const assessment =
      record.return_code === 'PREMIUM_LEVY' && record.obligation_instance_id
        ? await this.assessmentRepository.findOne({
            where: {
              company_id: record.company_id,
              obligation_instance_id: record.obligation_instance_id,
              period_start: record.period_start,
              period_end: record.period_end,
              currency_code: record.currency_code ?? record.currency,
            },
            order: { created_at: 'DESC' },
          })
        : null;
    const reported =
      assessment?.basis_amount ??
      (record.data?.basisEvidence ? record.data?.reportedBasis : null);
    const ledger = await regulatoryLedgerBasis(
      this.returnRepository.manager,
      record,
    );
    const comparison = compareRegulatoryBasis(
      typeof reported === 'string' ? reported : null,
      ledger?.amount ?? null,
      tolerance,
    );
    record.reconciliation_status = comparison.status;
    record.reconciliation_summary = {
      ...comparison,
      reconciledBy: userId,
      reconciledAt: new Date().toISOString(),
      ledger,
      reportedSource: assessment?.id ?? record.data?.basisEvidence ?? null,
    };
    await this.returnRepository.save(record);
    return record.reconciliation_summary;
  }

  private assertEditable(record: RegulatoryReturn) {
    if (
      ![
        'DRAFT',
        'CALCULATED',
        'GENERATED',
        'VALIDATION_FAILED',
        'PENDING_REVIEW',
        'CHANGES_REQUESTED',
        'REOPENED',
        'SUBMITTED_FOR_APPROVAL',
      ].includes(record.status)
    )
      throw new BadRequestException(
        'Create a correction to change a finalized return.',
      );
  }

  async declareBasis(
    company: string,
    id: string,
    user: string,
    input: { amount: string; documentId: string },
  ) {
    return this.atomic(company, (s) =>
      s.applyDeclareBasis(company, id, user, input),
    );
  }

  private async applyDeclareBasis(
    company: string,
    id: string,
    user: string,
    input: { amount: string; documentId: string },
  ) {
    const record = await this.requireReturn(company, id);
    this.assertEditable(record);
    if (
      !input ||
      typeof input.amount !== 'string' ||
      !/^-?\d{1,20}(\.\d{1,6})?$/.test(input.amount) ||
      !FINANCE_UUID.test(input.documentId)
    )
      throw new BadRequestException(
        'Enter the reported amount and a supporting company document.',
      );
    const [proof] = await this.returnRepository.query(
      "SELECT id FROM documents WHERE id=$1 AND company_id=$2 AND status='AVAILABLE'",
      [input.documentId, company],
    );
    if (!proof)
      throw new BadRequestException(
        'Select an available document in this company.',
      );
    record.data = {
      ...record.data,
      reportedBasis: input.amount,
      basisEvidence: proof.id,
    };
    record.prepared_by = user;
    record.status = RegulatoryReturnStatus.DRAFT;
    record.validation_results = null;
    record.reconciliation_status = 'NOT_CHECKED';
    record.reconciliation_summary = null;
    return this.returnRepository.save(record);
  }

  async submitForReview(companyId: string, returnId: string, userId: string) {
    return this.atomic(companyId, (s) =>
      s.applySubmitForReview(companyId, returnId, userId),
    );
  }

  private async applySubmitForReview(
    companyId: string,
    returnId: string,
    userId: string,
  ) {
    const record = await this.requireReturn(companyId, returnId);

    this.assertEditable(record);
    if (!record.validation_results)
      throw new BadRequestException(
        'Validate the return before submitting it.',
      );
    const validationErrors = this.extractValidationErrors(
      record.validation_results,
    );
    if (validationErrors.length > 0) {
      throw new BadRequestException(
        `Return validation failed: ${validationErrors.join(', ')}`,
      );
    }

    record.status = RegulatoryReturnStatus.PENDING_REVIEW;
    if (record.obligation_instance_id)
      await this.instanceRepository.update(
        { id: record.obligation_instance_id, company_id: companyId },
        { status: ContractRegulatoryObligationStatus.PENDING_REVIEW },
      );
    record.submitted_for_review_by = userId;
    record.submitted_for_review_at = new Date();
    await this.returnRepository.save(record);
    return record;
  }

  async approveReturn(companyId: string, returnId: string, userId: string) {
    return this.atomic(companyId, (s) =>
      s.applyApproveReturn(companyId, returnId, userId),
    );
  }

  private async applyApproveReturn(
    companyId: string,
    returnId: string,
    userId: string,
  ) {
    const record = await this.requireReturn(companyId, returnId);

    if (
      record.status !== RegulatoryReturnStatus.PENDING_REVIEW ||
      !record.validation_results
    )
      throw new BadRequestException(
        'Submit a validated return for independent review.',
      );
    const [same] = record.prepared_by
      ? await this.returnRepository.query(
          `SELECT 1 FROM finance_foundation_identity_bindings u JOIN finance_foundation_identity_bindings p
      ON u.book_id=p.book_id AND u.natural_person_id=p.natural_person_id WHERE u.source_company_id=$1 AND p.source_company_id=$1 AND u.source_user_id=$2 AND p.source_user_id=$3 LIMIT 1`,
          [companyId, userId, record.prepared_by],
        )
      : [];
    if (record.prepared_by === userId || same) {
      throw new BadRequestException(
        'Maker-checker rule prevents preparer approval',
      );
    }

    const validationErrors = this.extractValidationErrors(
      record.validation_results,
    );
    if (validationErrors.length > 0) {
      throw new BadRequestException(
        `Return validation failed: ${validationErrors.join(', ')}`,
      );
    }

    await this.measure(record, userId);
    if (record.reconciliation_status !== 'IN_BALANCE') {
      throw new BadRequestException(
        'Return reconciliation must be in balance before approval',
      );
    }

    record.source_cutoff_at = new Date();
    record.return_snapshot = {
      ...this.buildReturnSnapshot(record),
      reconciliation: record.reconciliation_summary,
    };
    record.return_snapshot_hash = this.hashPayload(record.return_snapshot);

    record.status = RegulatoryReturnStatus.APPROVED;
    if (record.obligation_instance_id)
      await this.instanceRepository.update(
        { id: record.obligation_instance_id, company_id: companyId },
        { status: ContractRegulatoryObligationStatus.APPROVED },
      );
    record.approved_by = userId;
    record.approved_at = new Date();
    await this.returnRepository.save(record);
    return record;
  }

  async createCorrection(companyId: string, returnId: string, userId: string) {
    return this.atomic(companyId, (s) =>
      s.applyCreateCorrection(companyId, returnId, userId),
    );
  }

  private async applyCreateCorrection(
    companyId: string,
    returnId: string,
    userId: string,
  ) {
    const current = await this.requireReturn(companyId, returnId);
    if (
      ![
        'APPROVED',
        'ACCEPTED',
        'ACKNOWLEDGED',
        'SUBMITTED',
        'REJECTED',
      ].includes(current.status)
    )
      throw new BadRequestException(
        'Select the current finalized return to correct.',
      );
    const instanceId = current.obligation_instance_id;

    if (!instanceId) {
      throw new BadRequestException(
        'Only canonical regulatory returns can create corrections',
      );
    }

    const latestVersion = await this.returnRepository.find({
      where: {
        company_id: companyId,
        obligation_instance_id: instanceId,
      },
      order: { version_number: 'DESC' },
      take: 1,
    });

    const versionNumber = (latestVersion[0]?.version_number ?? 0) + 1;
    const correction = await this.returnRepository.save(
      this.returnRepository.create({
        company_id: current.company_id,
        definition_id: current.definition_id,
        obligation_id: current.obligation_id,
        obligation_instance_id: current.obligation_instance_id,
        return_no: this.buildReturnNumber(
          current.company_id,
          current.period_start,
          versionNumber,
        ),
        return_code: current.return_code,
        version_number: versionNumber,
        report_definition_code: current.report_definition_code,
        report_definition_version: current.report_definition_version,
        status: RegulatoryReturnStatus.DRAFT,
        period_start: current.period_start,
        period_end: current.period_end,
        due_at: current.due_at,
        currency: current.currency,
        currency_code: current.currency_code ?? current.currency,
        parameters: current.parameters ?? {},
        parameters_hash:
          current.parameters_hash ?? this.hashPayload(current.parameters ?? {}),
        source_cutoff_at: new Date(),
        reconciliation_status: 'NOT_CHECKED',
        prepared_by: userId,
        prepared_at: new Date(),
        supersedes_return_id: current.id,
        state_version: 1,
      }),
    );

    current.status = RegulatoryReturnStatus.SUPERSEDED;
    await this.returnRepository.save(current);

    const instance = await this.instanceRepository.findOne({
      where: { id: instanceId, company_id: companyId },
    });
    if (instance) {
      instance.active_return_id = correction.id;
      instance.status =
        ContractRegulatoryObligationStatus.PREPARATION_IN_PROGRESS;
      instance.completed_at = null;
      await this.instanceRepository.save(instance);
    }

    return correction;
  }

  async recordSubmission(
    companyId: string,
    returnId: string,
    userId: string,
    dto: {
      submission_channel: string;
      submission_reference?: string;
      evidence_document_id?: string;
      acknowledgement_reference?: string;
      acknowledgement_code?: string;
      acknowledgement_message?: string;
      acknowledged_at?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    return this.atomic(companyId, (s) =>
      s.applyRecordSubmission(companyId, returnId, userId, dto),
    );
  }

  private async applyRecordSubmission(
    companyId: string,
    returnId: string,
    userId: string,
    dto: {
      submission_channel: string;
      submission_reference?: string;
      evidence_document_id?: string;
      acknowledgement_reference?: string;
      acknowledgement_code?: string;
      acknowledgement_message?: string;
      acknowledged_at?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    const record = await this.requireReturn(companyId, returnId);

    const submissionHash = this.hashPayload({ returnId, companyId, ...dto });
    if (
      [
        RegulatoryReturnStatus.SUBMITTED,
        RegulatoryReturnStatus.ACKNOWLEDGED,
      ].some((state) => state === record.status)
    ) {
      const prior = await this.submissionRepository.findOne({
        where: {
          company_id: companyId,
          regulatory_return_id: returnId,
          submitted_payload_hash: submissionHash,
          submitted_by: userId,
        },
      });
      if (prior) return prior;
    }
    if (
      record.status !== RegulatoryReturnStatus.APPROVED ||
      !record.reconciliation_summary?.ledger
    )
      throw new BadRequestException(
        'Submit a return approved with independent ledger evidence.',
      );
    if (dto.evidence_document_id) {
      const [proof] = await this.submissionRepository.query(
        "SELECT id FROM documents WHERE id=$1 AND company_id=$2 AND status='AVAILABLE'",
        [dto.evidence_document_id, companyId],
      );
      if (!proof)
        throw new BadRequestException(
          'Select an available company submission document.',
        );
    }
    const definition = await this.definitionRepository.findOne({
      where: { id: record.definition_id, company_id: companyId },
    });
    const requireEvidence =
      definition?.requires_submission_evidence ||
      String(
        this.configService.get<string>(
          'REGULATORY_REQUIRE_SUBMISSION_EVIDENCE',
        ) ?? 'true',
      ) === 'true';

    if (requireEvidence && !dto.evidence_document_id?.trim()) {
      throw new BadRequestException('Submission evidence is required');
    }

    const reference = dto.acknowledgement_reference?.trim() || null;
    const code = dto.acknowledgement_code?.trim() || null;
    const message = dto.acknowledgement_message?.trim() || null;
    const acknowledged = Boolean(reference || code || message);
    if (dto.acknowledged_at && !acknowledged)
      throw new BadRequestException(
        'Enter the regulator acknowledgment details for this timestamp.',
      );
    const submittedAt = new Date();
    const status = acknowledged
      ? RegulatoryReturnStatus.ACKNOWLEDGED
      : RegulatoryReturnStatus.SUBMITTED;
    const submission = await this.submissionRepository.save(
      this.submissionRepository.create({
        company_id: companyId,
        regulatory_return_id: returnId,
        submission_no: this.buildSubmissionNumber(companyId),
        submission_channel: dto.submission_channel.trim(),
        submission_reference: dto.submission_reference?.trim() ?? null,
        status,
        submitted_payload_hash: submissionHash,
        acknowledgement_reference: reference,
        acknowledgement_code: code,
        acknowledgement_message: message,
        submitted_by: userId,
        submitted_at: submittedAt,
        acknowledged_at: acknowledged
          ? dto.acknowledged_at
            ? new Date(dto.acknowledged_at)
            : submittedAt
          : null,
        evidence_document_id: dto.evidence_document_id?.trim() ?? null,
        metadata: dto.metadata ?? null,
      }),
    );

    record.submitted_at = submission.submitted_at;
    record.submission_reference = submission.submission_reference;
    record.status = status;

    await this.returnRepository.save(record);

    if (record.obligation_instance_id) {
      const instance = await this.instanceRepository.findOne({
        where: { id: record.obligation_instance_id, company_id: companyId },
      });
      if (instance) {
        instance.status = acknowledged
          ? ContractRegulatoryObligationStatus.ACKNOWLEDGED
          : ContractRegulatoryObligationStatus.SUBMITTED;
        instance.completed_at = submission.acknowledged_at;
        await this.instanceRepository.save(instance);
      }
    }

    return submission;
  }

  async acknowledgeSubmission(
    companyId: string,
    submissionId: string,
    dto: {
      acknowledgement_reference?: string;
      acknowledgement_code?: string;
      acknowledgement_message?: string;
    },
    returnId?: string,
  ) {
    return this.atomic(companyId, async (service) => {
      const submission = await service.submissionRepository.findOne({
        where: { company_id: companyId, id: submissionId },
      });
      if (
        !submission ||
        (returnId && returnId !== submission.regulatory_return_id)
      )
        throw new NotFoundException(
          'Submission was not found for this return.',
        );
      const record = await service.requireReturn(
        companyId,
        submission.regulatory_return_id,
      );
      const instance = record.obligation_instance_id
        ? await service.instanceRepository.findOneBy({
            company_id: companyId,
            id: record.obligation_instance_id,
          })
        : null;
      if (
        (instance && instance.active_return_id !== record.id) ||
        ![
          RegulatoryReturnStatus.SUBMITTED,
          RegulatoryReturnStatus.ACKNOWLEDGED,
        ].some((state) => state === record.status)
      )
        throw new BadRequestException(
          'Acknowledge the submitted active version of this filing.',
        );
      const reference = dto.acknowledgement_reference?.trim(),
        code = dto.acknowledgement_code?.trim(),
        message = dto.acknowledgement_message?.trim();
      if (
        !(
          reference ||
          code ||
          message ||
          submission.acknowledgement_reference ||
          submission.acknowledgement_code ||
          submission.acknowledgement_message
        )
      )
        throw new BadRequestException(
          'Enter the regulator acknowledgment reference, code or message.',
        );
      if (
        submission.status === RegulatoryReturnStatus.ACKNOWLEDGED &&
        ((reference && reference !== submission.acknowledgement_reference) ||
          (code && code !== submission.acknowledgement_code) ||
          (message && message !== submission.acknowledgement_message))
      )
        throw new BadRequestException(
          'An acknowledgment with different details is already recorded.',
        );
      submission.acknowledgement_reference =
        reference || submission.acknowledgement_reference;
      submission.acknowledgement_code = code || submission.acknowledgement_code;
      submission.acknowledgement_message =
        message || submission.acknowledgement_message;
      submission.acknowledged_at ??= new Date();
      submission.status = RegulatoryReturnStatus.ACKNOWLEDGED;
      await service.submissionRepository.save(submission);
      record.status = RegulatoryReturnStatus.ACKNOWLEDGED;
      await service.returnRepository.save(record);
      if (instance) {
        instance.status = ContractRegulatoryObligationStatus.ACKNOWLEDGED;
        instance.completed_at ??= submission.acknowledged_at;
        await service.instanceRepository.save(instance);
      }
      return submission;
    });
  }

  async waiveObligation(
    companyId: string,
    instanceId: string,
    userId: string,
    reason: string,
  ) {
    if (!reason.trim()) {
      throw new BadRequestException('Waiver reason is required');
    }

    const instance = await this.instanceRepository.findOne({
      where: { id: instanceId, company_id: companyId },
    });

    if (!instance) {
      throw new NotFoundException('Regulatory obligation was not found');
    }

    instance.status = ContractRegulatoryObligationStatus.WAIVED;
    instance.waived_by = userId;
    instance.waived_at = new Date();
    instance.waiver_reason = reason.trim();
    await this.instanceRepository.save(instance);
    return instance;
  }

  async assignObligation(
    companyId: string,
    instanceId: string,
    dto: {
      assigned_user_id?: string | null;
      assigned_role_id?: string | null;
    },
  ) {
    const instance = await this.instanceRepository.findOne({
      where: { id: instanceId, company_id: companyId },
    });

    if (!instance) {
      throw new NotFoundException('Regulatory obligation was not found');
    }

    instance.assigned_user_id = dto.assigned_user_id ?? null;
    instance.assigned_role_id = dto.assigned_role_id ?? null;
    return this.instanceRepository.save(instance);
  }

  async markNotApplicable(
    companyId: string,
    instanceId: string,
    userId: string,
    reason: string,
  ) {
    if (!reason.trim()) {
      throw new BadRequestException('Reason is required');
    }

    const instance = await this.instanceRepository.findOne({
      where: { id: instanceId, company_id: companyId },
    });

    if (!instance) {
      throw new NotFoundException('Regulatory obligation was not found');
    }

    instance.status = ContractRegulatoryObligationStatus.NOT_APPLICABLE;
    instance.waived_by = userId;
    instance.waived_at = new Date();
    instance.waiver_reason = reason.trim();
    instance.completed_at = new Date();
    return this.instanceRepository.save(instance);
  }

  private async ensureCanonicalSetup(
    companyId: string,
    providedCompany?: Company,
    userId?: string,
  ): Promise<{
    company: Company;
    profile: CompanyRegulatoryProfile;
    authority: RegulatoryAuthorityProfile;
    definitions: RegulatoryObligationDefinition[];
  }> {
    if (!this.returnRepository.manager.queryRunner?.isTransactionActive)
      return this.atomic(companyId, (service) =>
        service.ensureCanonicalSetup(companyId, providedCompany, userId),
      );
    const company =
      providedCompany ??
      (await this.companyRepository.findOne({ where: { id: companyId } }));
    if (!company) {
      throw new NotFoundException('Company was not found');
    }

    const profile = await this.ensureProfile(companyId);
    const authority = await this.ensureDefaultAuthorityProfile(
      companyId,
      profile,
    );
    await this.ensureDefaultDefinitions(companyId, company, authority, userId);

    const definitions = await this.definitionRepository.find({
      where: { company_id: companyId, active: true },
      order: { version_number: 'ASC' },
    });
    return { company, profile, authority, definitions };
  }

  private async ensureProfile(
    companyId: string,
  ): Promise<CompanyRegulatoryProfile> {
    if (!this.returnRepository.manager.queryRunner?.isTransactionActive)
      return this.atomic(companyId, (service) =>
        service.ensureProfile(companyId),
      );
    let profile = await this.profileRepository.findOne({
      where: { company_id: companyId },
    });

    if (!profile) {
      profile = await this.profileRepository.save(
        this.profileRepository.create({
          company_id: companyId,
          financial_year_start_month: 1,
          regulator_name: 'TIRA',
          timezone:
            this.configService.get<string>('REGULATORY_DEFAULT_TIMEZONE') ??
            'Africa/Dar_es_Salaam',
          levy_frequency: RegulatoryFrequency.MONTHLY,
          levy_rate: String(
            this.configService.get<string>('PREMIUM_LEVY_DEFAULT_RATE') ??
              '1.5',
          ),
        }),
      );
    }

    return profile;
  }

  private async syncDefaultAuthorityFromProfile(
    profile: CompanyRegulatoryProfile,
  ) {
    const existing = await this.authorityRepository.findOne({
      where: { company_id: profile.company_id, authority_code: 'TIRA' },
    });

    if (!existing) {
      return;
    }

    existing.authority_name = profile.regulator_name;
    existing.jurisdiction_code = profile.regulator_code ?? 'TZ';
    await this.authorityRepository.save(existing);
  }

  private async ensureDefaultAuthorityProfile(
    companyId: string,
    existingProfile?: CompanyRegulatoryProfile,
  ) {
    const profile = existingProfile ?? (await this.ensureProfile(companyId));
    return companyRegulatoryAuthority(
      this.authorityRepository.manager,
      companyId,
      profile,
    );
  }

  private async ensureDefaultDefinitions(
    companyId: string,
    company: Company,
    authority: RegulatoryAuthorityProfile,
    userId?: string,
  ) {
    const actorId = userId ?? company.id;
    const defaults = [
      {
        obligation_code: 'PREMIUM_LEVY_MONTHLY',
        obligation_name: 'Monthly premium levy return',
        obligation_type: RegulatoryObligationType.LEVY,
        frequency: ContractRegulatoryFrequency.MONTHLY,
        report_code: 'PREMIUM_LEVY',
        due_date_rule: this.defaultDueDateRule(),
      },
      {
        obligation_code: 'REGULATORY_RETURN_QUARTERLY',
        obligation_name: 'Quarterly regulatory return',
        obligation_type: RegulatoryObligationType.RETURN,
        frequency: ContractRegulatoryFrequency.QUARTERLY,
        report_code: 'PRODUCT_PERFORMANCE',
        due_date_rule: this.defaultDueDateRule(),
      },
    ] as const;

    const definitions: RegulatoryObligationDefinition[] = [];
    for (const item of defaults) {
      let definition = await this.definitionRepository.findOne({
        where: {
          company_id: companyId,
          obligation_code: item.obligation_code,
          version_number: 1,
        },
      });

      const snapshot = {
        authority_profile_id: authority.id,
        company_type: company.company_type ?? CompanyType.INSURANCE_COMPANY,
        ...item,
      };

      if (!definition) {
        definition = this.definitionRepository.create({
          company_id: companyId,
          authority_profile_id: authority.id,
          obligation_code: item.obligation_code,
          obligation_name: item.obligation_name,
          obligation_type: item.obligation_type,
          frequency: item.frequency,
          effective_from: '2020-01-01',
          effective_to: null,
          due_date_rule: item.due_date_rule,
          report_code: item.report_code,
          requires_approval: true,
          requires_submission_evidence: true,
          requires_reconciliation: true,
          active: true,
          version_number: 1,
          definition_snapshot: snapshot,
          definition_snapshot_hash: this.hashPayload(snapshot),
          created_by: actorId,
        });
        definition = await this.definitionRepository.save(definition);
      }
      definitions.push(definition);
    }

    return definitions;
  }

  private async ensureActiveReturn(
    companyId: string,
    instance: RegulatoryObligationInstance,
    definition: RegulatoryObligationDefinition,
    year: number,
    userId?: string,
  ) {
    let record = await this.returnRepository.findOne({
      where: {
        company_id: companyId,
        obligation_instance_id: instance.id,
        version_number: 1,
      },
    });

    let created = false;
    if (!record) {
      record = await this.returnRepository.save(
        this.returnRepository.create({
          company_id: companyId,
          definition_id: instance.definition_id,
          obligation_id: instance.id,
          obligation_instance_id: instance.id,
          return_no: this.buildReturnNumber(
            companyId,
            instance.period_start,
            1,
          ),
          return_code: definition.report_code ?? definition.obligation_code,
          version_number: 1,
          status: RegulatoryReturnStatus.DRAFT,
          report_definition_code:
            definition.report_code ?? definition.obligation_code,
          report_definition_version: definition.version_number,
          period_start: instance.period_start,
          period_end: instance.period_end,
          due_at: instance.due_at,
          currency: 'TZS',
          currency_code: 'TZS',
          parameters: {
            company_id: companyId,
            year,
            period_start: instance.period_start,
            period_end: instance.period_end,
          },
          parameters_hash: this.hashPayload({
            company_id: companyId,
            year,
            period_start: instance.period_start,
            period_end: instance.period_end,
          }),
          source_cutoff_at: new Date(),
          reconciliation_status: 'NOT_CHECKED',
          prepared_by: userId ?? null,
          prepared_at: new Date(),
        }),
      );
      created = true;
    }

    if (!instance.active_return_id) {
      instance.active_return_id = record.id;
      await this.instanceRepository.save(instance);
    }

    return { record, created };
  }

  private async enrichReturn(companyId: string, record: RegulatoryReturn) {
    const [submissions, instance, siblingVersions, assessment] =
      await Promise.all([
        this.submissionRepository.find({
          where: { company_id: companyId, regulatory_return_id: record.id },
          order: { created_at: 'DESC' },
        }),
        record.obligation_instance_id
          ? this.instanceRepository.findOne({
              where: {
                id: record.obligation_instance_id,
                company_id: companyId,
              },
            })
          : null,
        record.obligation_instance_id
          ? this.returnRepository.find({
              where: {
                company_id: companyId,
                obligation_instance_id: record.obligation_instance_id,
              },
              order: { version_number: 'DESC' },
            })
          : [],
        record.obligation_instance_id
          ? this.assessmentRepository.findOne({
              where: {
                company_id: companyId,
                obligation_instance_id: record.obligation_instance_id,
              },
              order: { created_at: 'DESC' },
            })
          : null,
      ]);

    return {
      ...record,
      submissions,
      active_levy_assessment: assessment,
      obligation_instance: instance,
      versions: siblingVersions.map((item) => ({
        id: item.id,
        return_no: item.return_no,
        version_number: item.version_number,
        status: item.status,
        created_at: item.created_at,
      })),
      read_only: [
        RegulatoryReturnStatus.SUBMITTED,
        RegulatoryReturnStatus.ACKNOWLEDGED,
        RegulatoryReturnStatus.ACCEPTED,
      ].includes(record.status),
    };
  }

  private async refreshObligationStatuses(companyId: string) {
    const records = await this.instanceRepository.find({
      where: {
        company_id: companyId,
        status: In([
          ContractRegulatoryObligationStatus.UPCOMING,
          ContractRegulatoryObligationStatus.DUE,
          ContractRegulatoryObligationStatus.OVERDUE,
        ]),
      },
    });

    const now = DateTime.now();
    for (const record of records) {
      if (
        (
          [
            ContractRegulatoryObligationStatus.COMPLETED,
            ContractRegulatoryObligationStatus.ACKNOWLEDGED,
            ContractRegulatoryObligationStatus.WAIVED,
            ContractRegulatoryObligationStatus.NOT_APPLICABLE,
          ] as ContractRegulatoryObligationStatus[]
        ).includes(record.status)
      ) {
        continue;
      }

      const dueAt = DateTime.fromJSDate(record.due_at);
      let nextStatus: ContractRegulatoryObligationStatus =
        ContractRegulatoryObligationStatus.UPCOMING;

      if (dueAt < now) {
        nextStatus = ContractRegulatoryObligationStatus.OVERDUE;
      } else if (dueAt.startOf('day').equals(now.startOf('day'))) {
        nextStatus = ContractRegulatoryObligationStatus.DUE;
      }

      if (record.status !== nextStatus) {
        record.status = nextStatus;
        await this.instanceRepository.save(record);
      }
    }
  }

  private defaultDueDateRule(): DueDateRule {
    return {
      type: 'DAY_OF_MONTH_AFTER_PERIOD',
      day: 15,
      monthsAfterPeriod: 1,
      adjustForWeekend: true,
      weekendAdjustment: 'NEXT_WORKING_DAY',
    };
  }

  private resolveAllowedActions(
    instance: RegulatoryObligationInstance,
    activeReturn: RegulatoryReturn | null,
    activeAssessment: RegulatoryLevyAssessment | null,
  ) {
    const actions = ['ASSIGN'];

    if (!activeReturn) {
      actions.push('GENERATE_RETURN');
    } else {
      actions.push('OPEN_RETURN');
      if (
        !(
          [
            RegulatoryReturnStatus.SUBMITTED,
            RegulatoryReturnStatus.ACKNOWLEDGED,
            RegulatoryReturnStatus.ACCEPTED,
          ] as RegulatoryReturnStatus[]
        ).includes(activeReturn.status)
      ) {
        actions.push('VALIDATE_RETURN', 'RECONCILE_RETURN', 'SUBMIT_REVIEW');
      }
      if (activeReturn.status === RegulatoryReturnStatus.APPROVED) {
        actions.push('RECORD_SUBMISSION');
      }
    }

    if (!activeAssessment) {
      actions.push('CALCULATE_LEVY');
    }

    if (
      !(
        [
          ContractRegulatoryObligationStatus.COMPLETED,
          ContractRegulatoryObligationStatus.ACKNOWLEDGED,
          ContractRegulatoryObligationStatus.WAIVED,
        ] as ContractRegulatoryObligationStatus[]
      ).includes(instance.status)
    ) {
      actions.push('WAIVE', 'MARK_NOT_APPLICABLE');
    }

    return actions;
  }

  private buildReturnSnapshot(record: RegulatoryReturn) {
    return {
      return_no: record.return_no,
      return_code: record.return_code,
      version_number: record.version_number,
      period_start: record.period_start,
      period_end: record.period_end,
      currency_code: record.currency_code ?? record.currency,
      parameters: record.parameters ?? {},
      source_cutoff_at: record.source_cutoff_at?.toISOString() ?? null,
      data: record.data,
      calculated_at: new Date().toISOString(),
    };
  }

  private extractValidationErrors(payload: Record<string, unknown> | null) {
    const value = payload?.errors;
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  }

  private requireReturn(companyId: string, returnId: string) {
    return this.returnRepository
      .findOne({
        where: { id: returnId, company_id: companyId },
      })
      .then((record) => {
        if (!record) {
          throw new NotFoundException('Regulatory return was not found');
        }
        return record;
      });
  }

  private buildReturnNumber(
    companyId: string,
    periodStart: string,
    versionNumber: number,
  ) {
    return `RET-${periodStart.replace(/-/g, '')}-${versionNumber}-${randomUUID().slice(0, 18)}`;
  }

  private buildSubmissionNumber(companyId: string) {
    return `SUB-${DateTime.utc().toFormat('yyyyLLddHHmmss')}-${randomUUID().slice(0, 18)}`;
  }

  private hashPayload(payload: unknown) {
    return createHash('sha256')
      .update(this.stableStringify(payload))
      .digest('hex');
  }

  private stableStringify(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableStringify(item)).join(',')}]`;
    }

    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map(
          (key) =>
            `${JSON.stringify(key)}:${this.stableStringify(record[key])}`,
        )
        .join(',')}}`;
    }

    return JSON.stringify(value);
  }
}
