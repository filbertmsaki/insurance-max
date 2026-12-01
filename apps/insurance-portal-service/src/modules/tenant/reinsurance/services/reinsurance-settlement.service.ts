import {
  documentDimensionFields,
  operatingDimensions,
} from '../../finance/foundation/finance-setup/finance-operating-dimensions';
import { activePostingBook } from '../../finance/accounting/general-ledger/finance-book-request';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { Brackets, DataSource, Repository, type EntityManager } from 'typeorm';
import Decimal from 'decimal.js';

import { financeConfigurationHash } from '../../finance/foundation/finance-configuration/finance-configuration.types';
import { FinanceJournalService } from '../../finance/accounting/journal-entries/finance-journal.service';
import { MoneyUtil } from '../../finance/common/utils/money.util';
import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import { AuditService } from '../../../shared/audit/audit.service';
import { BusinessReferenceService } from '../../../shared/identifiers/business-reference.service';
import {
  CreateReinsuranceSettlementDto,
  type ReinsuranceListQueryDto,
} from '../dto/reinsurance.dto';
import { listOrPage } from '../utils/list-query.util';
import { ReinsuranceSettlement } from '../entities/reinsurance-settlement.entity';
import { ReinsuranceSettlementStatus } from '../enums/reinsurance.enums';
import { ReinsurancePermissions } from '../reinsurance.permissions';

@Injectable()
export class ReinsuranceSettlementService {
  constructor(
    private readonly dataSource: DataSource,

    @InjectRepository(ReinsuranceSettlement)
    private readonly settlementRepository: Repository<ReinsuranceSettlement>,

    private readonly scopeService: DataAccessScopeService,
    private readonly referenceService: BusinessReferenceService,
    private readonly financeJournalService: FinanceJournalService,
    private readonly auditService: AuditService,
  ) {}

  async findAll(user: AuthenticatedUser, listQuery?: ReinsuranceListQueryDto) {
    const scope = this.scopeService.resolve(user, ReinsurancePermissions.READ);
    const qb = this.settlementRepository
      .createQueryBuilder('settlement')
      .where(
        new Brackets((party) =>
          party
            .where('settlement.company_id = :companyId', {
              companyId: scope.companyId,
            })
            .orWhere('settlement.counterparty_company_id = :companyId', {
              companyId: scope.companyId,
            }),
        ),
      )
      .andWhere('settlement.deleted_at IS NULL')
      .orderBy('settlement.created_at', 'DESC');

    if (!scope.canViewAllBranches) {
      qb.andWhere('settlement.company_id = :companyId');
      if (scope.allowedBranchIds.length) {
        qb.andWhere('settlement.branch_id IN (:...visibleBranches)', {
          visibleBranches: scope.allowedBranchIds,
        });
      } else {
        qb.andWhere('1 = 0');
      }
    }
    if (scope.ownRecordsOnly) {
      qb.andWhere('settlement.created_by = :viewer', { viewer: user.id });
    }
    return listOrPage(
      qb,
      listQuery,
      {
        sortable: {
          created_at: 'settlement.created_at',
          reference: 'settlement.settlement_no',
          status: 'settlement.status',
        },
        defaultSort: 'created_at',
        searchable: ['settlement.settlement_no', 'settlement.status'],
        tieBreaker: 'settlement.id',
        statusColumn: 'settlement.status',
      },
      (row) => row,
    );
  }

  async options(user: AuthenticatedUser) {
    const scope = this.scopeService.resolve(
      user,
      ReinsurancePermissions.SETTLEMENT_CREATE,
    );
    const { companyId } = scope;
    return this.dataSource.transaction(async (m) => {
      const book = await activePostingBook(m, companyId, 'SHARE');
      if (!book)
        throw new ConflictException(
          'Activate the primary finance book to select payment routes.',
        );
      const counterparties = await m.query(
        `SELECT c.id,c.name FROM companies c WHERE c.id<>$1 AND c.deleted_at IS NULL AND c.id IN (
          SELECT CASE WHEN p.company_id=$1 THEN p.participant_company_id ELSE p.company_id END FROM reinsurance_treaty_participants p JOIN reinsurance_treaties t ON t.id=p.treaty_id AND t.deleted_at IS NULL
            WHERE p.deleted_at IS NULL AND $1 IN (p.company_id,p.participant_company_id) AND ($2 OR (p.company_id=$1 AND t.branch_id=ANY($3::uuid[]))) AND (NOT $4 OR p.created_by=$5)
          UNION SELECT CASE WHEN a.company_id=$1 THEN a.participant_company_id ELSE a.company_id END FROM reinsurance_premium_accounts a
            WHERE a.deleted_at IS NULL AND $1 IN (a.company_id,a.participant_company_id) AND ($2 OR (a.company_id=$1 AND a.branch_id=ANY($3::uuid[]))) AND (NOT $4 OR a.created_by=$5)
          UNION SELECT CASE WHEN r.company_id=$1 THEN r.participant_company_id ELSE r.company_id END FROM reinsurance_claim_recoveries r
            WHERE r.deleted_at IS NULL AND $1 IN (r.company_id,r.participant_company_id) AND ($2 OR (r.company_id=$1 AND r.branch_id=ANY($3::uuid[]))) AND (NOT $4 OR r.created_by=$5)
          UNION SELECT s.counterparty_company_id FROM reinsurance_settlements s WHERE s.company_id=$1 AND s.deleted_at IS NULL AND ($2 OR s.branch_id=ANY($3::uuid[])) AND (NOT $4 OR s.created_by=$5)
        ) ORDER BY c.name,c.id`,
        [
          companyId,
          scope.canViewAllBranches,
          scope.allowedBranchIds,
          scope.ownRecordsOnly,
          user.id,
        ],
      );
      const fields = await documentDimensionFields(m, companyId, book.book_id);
      const dimensions = fields.map((field) =>
        field.code === 'BRANCH'
          ? {
              ...field,
              required: true,
              options: (field.options ?? []).filter(
                (r) =>
                  scope.canViewAllBranches ||
                  scope.allowedBranchIds.includes(r.value),
              ),
            }
          : field,
      );
      return {
        counterparties,
        dimensions,
        activeBranch: user.activeBranchId ?? null,
        methods: book.controls.paymentMethods,
        currencies: Object.keys(book.context.currencyScales),
        functionalCurrency: book.context.functionalCurrency,
      };
    });
  }

  async create(user: AuthenticatedUser, dto: CreateReinsuranceSettlementDto) {
    const scope = this.scopeService.resolve(
      user,
      ReinsurancePermissions.SETTLEMENT_CREATE,
    );

    const direction =
      dto.cash_direction ??
      (dto.settlement_type === 'CLAIM_RECOVERY'
        ? 'IN'
        : dto.settlement_type === 'PREMIUM'
          ? 'OUT'
          : null);
    if (!direction)
      throw new BadRequestException(
        'Specify incoming or outgoing cash for a net, commission or adjustment settlement.',
      );
    const grossAmount = this.money(dto.gross_amount);
    const deductionAmount = this.money(dto.deduction_amount ?? 0);
    const net = new Decimal(grossAmount).minus(deductionAmount);
    if (net.lte(0))
      throw new BadRequestException(
        'The net cash settlement must be positive. Record a fully offset account through reinsurance net settlement.',
      );
    const netAmount = net.toFixed(2);

    if (
      new Decimal(grossAmount).lte(0) ||
      new Decimal(deductionAmount).isNegative()
    )
      throw new BadRequestException(
        'Enter a positive gross amount and a non-negative deduction.',
      );
    if (dto.period_from && dto.period_to && dto.period_from > dto.period_to)
      throw new BadRequestException(
        'The settlement period end must follow its start.',
      );
    const branch =
      dto.finance_dimensions?.BRANCH ?? user.activeBranchId ?? null;
    if (!scope.canViewAllBranches && !branch)
      throw new ForbiddenException('Select one of your assigned branches.');
    this.scopeService.assertRequestedBranchAllowed(scope, branch);
    const terms = {
      finance_dimensions: dto.finance_dimensions ?? {},
      company_id: scope.companyId,
      branch_id: branch,
      counterparty_company_id: dto.counterparty_company_id,
      settlement_type:
        dto.settlement_type as ReinsuranceSettlement['settlement_type'],
      period_from: dto.period_from ?? null,
      period_to: dto.period_to ?? null,
      currency: dto.currency,
      gross_amount: grossAmount,
      deduction_amount: deductionAmount,
      net_amount: netAmount,
      cash_direction: direction,
      payment_method: dto.payment_method ?? null,
      created_by: user.id,
    };
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ReinsuranceSettlement);
      const requestHash = dto.request_key
        ? financeConfigurationHash(terms)
        : null;
      if (dto.request_key) {
        await manager.query(
          'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
          [scope.companyId + '/reinsurance/' + dto.request_key],
        );
        const existing = await repository.findOne({
          where: { company_id: scope.companyId, request_key: dto.request_key },
          withDeleted: true,
        });
        if (existing) {
          if (existing.deleted_at || existing.request_hash !== requestHash)
            throw new ConflictException(
              'This settlement request key already belongs to a different or withdrawn draft.',
            );
          return existing;
        }
      }
      if (dto.finance_dimensions) {
        const book = await activePostingBook(manager, scope.companyId, 'SHARE');
        if (!book || !branch)
          throw new ConflictException(
            'Select a branch in the active primary finance book.',
          );
        const [clock] = await manager.query(
          'SELECT (statement_timestamp() AT TIME ZONE $1)::date::text AS day',
          [book.timezone],
        );
        await operatingDimensions(
          manager,
          book,
          clock.day,
          dto.currency,
          null,
          branch,
          dto.finance_dimensions,
        );
        const route = book.controls.paymentMethods.find(
          (r) =>
            r.method === dto.payment_method &&
            (r.direction === 'BOTH' ||
              r.direction === (direction === 'IN' ? 'INCOMING' : 'OUTGOING')),
        );
        if (!route)
          throw new ConflictException(
            'Select an approved payment method for this settlement direction.',
          );
      }
      const settlement_no = await this.referenceService.next({
        companyId: scope.companyId,
        documentType: 'REINSURANCE_SETTLEMENT',
        prefix: `RIS-${new Date().getFullYear()}-`,
        manager,
      });
      const settlement = await repository.save(
        repository.create({
          ...terms,
          settlement_no,
          request_key: dto.request_key ?? null,
          request_hash: requestHash,
          paid_amount: '0.00',
          balance_amount: netAmount,
          status: ReinsuranceSettlementStatus.DRAFT,
        }),
      );
      await this.auditTransition(
        user,
        settlement,
        'reinsurance.settlement.create',
        manager,
      );
      return settlement;
    });
  }

  async submit(user: AuthenticatedUser, settlementId: string) {
    return this.updateStatus(user, settlementId, 'submit', (settlement) => {
      if (settlement.status !== ReinsuranceSettlementStatus.DRAFT)
        throw new ConflictException('Only a draft settlement can be submitted');
      settlement.status = ReinsuranceSettlementStatus.SUBMITTED;
      settlement.submitted_by = user.id;
      settlement.submitted_at = new Date();
    });
  }

  async approve(user: AuthenticatedUser, settlementId: string) {
    return this.updateStatus(user, settlementId, 'approve', (settlement) => {
      if (settlement.status !== ReinsuranceSettlementStatus.SUBMITTED)
        throw new ConflictException(
          'Only a submitted settlement can be approved',
        );
      if (settlement.submitted_by === user.id)
        throw new ForbiddenException(
          'The user who submitted a settlement cannot also approve it',
        );
      settlement.status = ReinsuranceSettlementStatus.APPROVED;
      settlement.approved_by = user.id;
      settlement.approved_at = new Date();
    });
  }

  async reject(user: AuthenticatedUser, settlementId: string, reason?: string) {
    return this.updateStatus(user, settlementId, 'reject', (settlement) => {
      if (
        ![
          ReinsuranceSettlementStatus.SUBMITTED,
          ReinsuranceSettlementStatus.APPROVED,
        ].includes(settlement.status)
      )
        throw new ConflictException(
          'Only a submitted or approved settlement can be rejected',
        );
      settlement.status = ReinsuranceSettlementStatus.REJECTED;
      settlement.rejection_reason = reason ?? null;
    });
  }

  /**
   * Confirms payment and posts a finance journal entry. The approver
   * already had to be someone other than the submitter (see `approve`) —
   * this step additionally requires the confirming user not be the original
   * submitter, so a single user can never carry a settlement start-to-finish.
   */
  async confirmPayment(
    user: AuthenticatedUser,
    settlementId: string,
    paymentReference?: string,
    bankLineId?: string,
  ) {
    const scope = this.scopeService.resolve(
      user,
      ReinsurancePermissions.SETTLEMENT_PAY,
    );
    const { companyId } = scope;
    const reference = paymentReference?.trim();
    if (reference && reference.length > 150)
      throw new BadRequestException(
        'Enter a bank reference of up to 150 characters.',
      );
    const sourceEventId = `reinsurance-settlement:${settlementId}`;
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ReinsuranceSettlement);
      const updated = await repository.findOne({
        where: { id: settlementId, company_id: companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!updated)
        throw new NotFoundException('Reinsurance settlement not found');
      if (
        (!scope.canViewAllBranches && !updated.branch_id) ||
        (scope.ownRecordsOnly && updated.created_by !== user.id)
      )
        throw new ForbiddenException(
          'This settlement is outside your assigned scope.',
        );
      this.scopeService.assertRequestedBranchAllowed(scope, updated.branch_id);
      if (updated.submitted_by === user.id)
        throw new ForbiddenException(
          'The user who submitted a settlement cannot also confirm its payment',
        );
      if (
        updated.status === ReinsuranceSettlementStatus.PAID &&
        updated.finance_event_id === sourceEventId
      ) {
        if (
          (reference &&
            reference.toUpperCase() !==
              updated.payment_reference?.trim().toUpperCase()) ||
          (bankLineId && bankLineId !== updated.bank_statement_line_id)
        )
          throw new ConflictException(
            'The posted settlement has a different bank reference.',
          );
        return updated;
      }
      if (updated.status !== ReinsuranceSettlementStatus.APPROVED)
        throw new ConflictException('Only an approved settlement can be paid');
      if (new Decimal(updated.net_amount).lte(0))
        throw new ConflictException(
          'This settlement has no cash to confirm. Reject it and record the correct settlement.',
        );
      if (reference) updated.payment_reference = reference;
      if (bankLineId) updated.bank_statement_line_id = bankLineId;
      updated.status = ReinsuranceSettlementStatus.PAID;
      updated.paid_amount = updated.net_amount;
      updated.balance_amount = '0.00';
      updated.settled_by = user.id;
      updated.settled_at = new Date();
      updated.finance_event_id = sourceEventId;

      const saved = await repository.save(updated);
      const booked = await repository.findOneOrFail({
        where: { id: saved.id, company_id: saved.company_id },
        select: {
          id: true,
          settlement_account_code: true,
          bank_statement_line_id: true,
        },
      });
      saved.settlement_account_code = booked.settlement_account_code;
      saved.bank_statement_line_id = booked.bank_statement_line_id;
      await this.financeJournalService.postReinsuranceSettlement(
        manager,
        {
          companyId: saved.company_id,
          settlementId: saved.id,
          settlementNo: saved.settlement_no,
          counterpartyCompanyId: saved.counterparty_company_id,
          settlementType: saved.settlement_type,
          cashDirection: saved.cash_direction,
          amount: saved.net_amount,
          currencyCode: saved.currency,
          settlementAccountCode: saved.settlement_account_code,
        },
        sourceEventId,
        user.id,
      );

      await this.auditTransition(
        user,
        saved,
        'reinsurance.settlement.pay',
        manager,
      );
      return saved;
    });
  }

  private async updateStatus(
    user: AuthenticatedUser,
    settlementId: string,
    action: 'submit' | 'approve' | 'reject',
    change: (settlement: ReinsuranceSettlement) => void,
  ) {
    const scope = this.scopeService.resolve(
      user,
      action === 'submit'
        ? ReinsurancePermissions.SETTLEMENT_CREATE
        : ReinsurancePermissions.SETTLEMENT_APPROVE,
    );
    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(ReinsuranceSettlement);
      const settlement = await repository.findOne({
        where: { id: settlementId, company_id: scope.companyId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!settlement)
        throw new NotFoundException('Reinsurance settlement not found');
      if (
        (!scope.canViewAllBranches && !settlement.branch_id) ||
        (scope.ownRecordsOnly && settlement.created_by !== user.id)
      )
        throw new ForbiddenException(
          'This settlement is outside your assigned scope.',
        );
      this.scopeService.assertRequestedBranchAllowed(
        scope,
        settlement.branch_id,
      );
      change(settlement);
      const saved = await repository.save(settlement);
      await this.auditTransition(
        user,
        saved,
        'reinsurance.settlement.' + action,
        manager,
      );
      return saved;
    });
  }

  private money(value: string | number) {
    return MoneyUtil.fromMinor(MoneyUtil.toMinor(value ?? 0));
  }

  private async auditTransition(
    user: AuthenticatedUser,
    settlement: ReinsuranceSettlement,
    action: string,
    manager?: EntityManager,
  ) {
    await this.auditService.log(
      {
        userId: user.id,
        companyId: user.companyId ?? settlement.company_id,
        action,
        eventCategory: 'REINSURANCE',
        resource: 'reinsurance_settlements',
        resourceId: settlement.id,
        afterState: {
          status: settlement.status,
          net_amount: settlement.net_amount,
          counterparty_company_id: settlement.counterparty_company_id,
        },
        metadata: { owner_company_id: settlement.company_id },
      },
      manager,
    );
  }
}
