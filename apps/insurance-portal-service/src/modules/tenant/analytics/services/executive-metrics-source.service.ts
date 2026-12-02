import type { DashboardQueryDto } from '../../dashboard/dto/dashboard-query.dto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { Repository } from 'typeorm';

import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import { resolveCoverScope } from '../../../shared/authorization/underwrite-cover-scope';
import { Policy } from '../../policies/entities/policy.entity';
import { PremiumLedgerEntry } from '../../regulatory-compliance/entities/premium-ledger-entry.entity';
import { PremiumLedgerEntryStatus } from '../../regulatory-compliance/enums/regulatory.enums';
import { TiramisSubmissionTrackingEntity } from '../../../tiramis/entities/tiramis-submission-tracking.entity';
import { TiramisSubmissionStatus } from '../../../tiramis/enums/tiramis-submission-status.enum';

export type LiveMetricResult = {
  value: string;
  observationCount: number;
  currencyCode: string | null;
};

@Injectable()
export class ExecutiveMetricsSourceService {
  private static readonly LIVE_METRIC_CODES = new Set([
    'policy.issued_count',
    'premium.gross_written',
    'premium.commission',
    'tiramis.success_rate',
  ]);

  constructor(
    @InjectRepository(Policy)
    private readonly policyRepository: Repository<Policy>,
    @InjectRepository(PremiumLedgerEntry)
    private readonly premiumLedgerRepository: Repository<PremiumLedgerEntry>,
    @InjectRepository(TiramisSubmissionTrackingEntity)
    private readonly tiramisRepository: Repository<TiramisSubmissionTrackingEntity>,
    private readonly dataAccessScopeService: DataAccessScopeService,
  ) {}

  supports(metricCode: string): boolean {
    return ExecutiveMetricsSourceService.LIVE_METRIC_CODES.has(metricCode);
  }

  async compute(
    metricCode: string,
    user: AuthenticatedUser,
    periodStart: string,
    periodEnd: string,
    filters: DashboardQueryDto = {},
  ): Promise<LiveMetricResult | null> {
    if (filters.branch_id)
      this.dataAccessScopeService.assertRequestedBranchAllowed(
        this.dataAccessScopeService.resolve(user),
        filters.branch_id,
      );
    if (
      metricCode === 'tiramis.success_rate' &&
      (filters.branch_id ||
        filters.product_id ||
        filters.channel_type ||
        filters.currency)
    )
      return null;
    // Ledger and TIRAMIS aggregates below are company-wide. Do not expose
    // them to users whose data access is limited to a branch, department or user.
    if (
      [
        'premium.gross_written',
        'premium.commission',
        'tiramis.success_rate',
      ].includes(metricCode)
    ) {
      const scope = this.dataAccessScopeService.resolve(user);
      const covers = resolveCoverScope(
        new Set(user.permissions ?? []),
      ).policyCovers;
      const hasAllLines =
        !covers ||
        ['MOTOR', 'FLEET', 'NON_MOTOR'].every((line) => covers.includes(line));
      if (
        scope.quotationPolicyDataScope !== 'COMPANY' ||
        scope.ownRecordsOnly ||
        !hasAllLines
      ) {
        return null;
      }
    }
    switch (metricCode) {
      case 'policy.issued_count':
        return this.computeIssuedCount(user, periodStart, periodEnd, filters);
      case 'premium.gross_written':
        return this.computePremiumSum(
          user,
          periodStart,
          periodEnd,
          'gross_written_premium',
          filters,
        );
      case 'premium.commission':
        return this.computePremiumSum(
          user,
          periodStart,
          periodEnd,
          'commission_amount',
          filters,
        );
      case 'tiramis.success_rate':
        return this.computeTiramisSuccessRate(user, periodStart, periodEnd);
      default:
        return null;
    }
  }

  private async computeIssuedCount(
    user: AuthenticatedUser,
    periodStart: string,
    periodEnd: string,
    filters: DashboardQueryDto,
  ): Promise<LiveMetricResult> {
    const scope = this.dataAccessScopeService.resolve(user);

    const queryBuilder = this.policyRepository
      .createQueryBuilder('policy')
      .andWhere('policy.deleted_at IS NULL')
      .andWhere("policy.policy_status NOT IN ('CANCELLED', 'VOID')")
      .andWhere('policy.issue_date >= :periodStart', { periodStart })
      .andWhere('policy.issue_date <= :periodEnd', { periodEnd });

    this.dataAccessScopeService.applyPolicyReadScope(
      queryBuilder,
      'policy',
      scope,
    );

    if (filters.branch_id)
      queryBuilder.andWhere('policy.branch_id=:branch', {
        branch: filters.branch_id,
      });
    if (filters.product_id)
      queryBuilder.andWhere('policy.product_id=:product', {
        product: filters.product_id,
      });
    if (filters.channel_type)
      queryBuilder.andWhere('policy.channel_type=:channel', {
        channel: filters.channel_type,
      });
    if (filters.currency)
      queryBuilder.andWhere('policy.currency=:currency', {
        currency: filters.currency,
      });
    const total = await queryBuilder.getCount();

    return {
      value: String(total),
      observationCount: total,
      currencyCode: null,
    };
  }

  private async computePremiumSum(
    user: AuthenticatedUser,
    periodStart: string,
    periodEnd: string,
    column: 'gross_written_premium' | 'commission_amount',
    filters: DashboardQueryDto,
  ): Promise<LiveMetricResult> {
    const scope = this.dataAccessScopeService.resolve(user);

    const currency = filters.currency ?? 'TZS';
    const entries = this.premiumLedgerRepository
      .createQueryBuilder('entry')
      .select(`COALESCE(SUM(entry.${column}), 0)`, 'total')
      .addSelect('COUNT(*)', 'entry_count')
      .where('entry.company_id = :companyId', { companyId: scope.companyId })
      .andWhere('entry.status = :status', {
        status: PremiumLedgerEntryStatus.POSTED,
      })
      .andWhere('entry.transaction_date >= :periodStart', { periodStart })
      .andWhere('entry.transaction_date <= :periodEnd', { periodEnd })
      .andWhere('entry.currency=:currency', { currency });
    if (filters.branch_id)
      entries.andWhere('entry.branch_id=:branch', {
        branch: filters.branch_id,
      });
    if (filters.product_id || filters.channel_type) {
      entries.innerJoin(
        Policy,
        'policy',
        'policy.id=entry.policy_id AND policy.company_id=entry.company_id',
      );
      if (filters.product_id)
        entries.andWhere('policy.product_id=:product', {
          product: filters.product_id,
        });
      if (filters.channel_type)
        entries.andWhere('policy.channel_type=:channel', {
          channel: filters.channel_type,
        });
    }
    const result = await entries.getRawOne<{
      total: string;
      entry_count: string;
    }>();

    return {
      value: String(result?.total ?? '0'),
      observationCount: Number(result?.entry_count ?? 0),
      currencyCode: currency,
    };
  }

  private async computeTiramisSuccessRate(
    user: AuthenticatedUser,
    periodStart: string,
    periodEnd: string,
  ): Promise<LiveMetricResult> {
    const scope = this.dataAccessScopeService.resolve(user);

    const queryBuilder = this.tiramisRepository
      .createQueryBuilder('tracking')
      .andWhere('tracking.deleted_at IS NULL')
      .andWhere('tracking.source_company_id = :companyId', {
        companyId: scope.companyId,
      })
      .andWhere('tracking.created_at >= :periodStart', {
        periodStart: `${periodStart}T00:00:00.000Z`,
      })
      .andWhere('tracking.created_at <= :periodEnd', {
        periodEnd: `${periodEnd}T23:59:59.999Z`,
      });

    const total = await queryBuilder.getCount();

    if (total === 0) {
      return {
        value: '0',
        observationCount: 0,
        currencyCode: null,
      };
    }

    const success = await queryBuilder
      .clone()
      .andWhere('tracking.status = :successStatus', {
        successStatus: TiramisSubmissionStatus.FINAL_SUCCESS,
      })
      .getCount();

    const rate = (success / total) * 100;

    return {
      value: rate.toFixed(2),
      observationCount: total,
      currencyCode: null,
    };
  }
}
