import { ForbiddenException, HttpException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { CompaniesService } from '../../../platform/companies/companies.service';
import { DataAccessScopeService } from '../../../shared/authorization/data-access-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import { FinancialReportingService } from './financial-reporting.service';

export const scheduleEnd =
  "(s.period_start+CASE s.frequency WHEN 'MONTHLY' THEN interval '1 month' WHEN 'QUARTERLY' THEN interval '3 months' ELSE interval '1 year' END)::date-1";
@Injectable()
export class FinancialReportAutomation {
  constructor(
    private readonly db: DataSource,
    private readonly companies: CompaniesService,
    private readonly reports: FinancialReportingService,
    private readonly access: DataAccessScopeService,
  ) {}
  private async actor(
    userId: string,
    companyId: string,
    scheduleId: string,
  ): Promise<AuthenticatedUser> {
    const [u] = await this.db.query(
      "SELECT email,user_type FROM users WHERE id=$1 AND status='active' AND deleted_at IS NULL",
      [userId],
    );
    if (!u) throw new ForbiddenException('The schedule user is inactive.');
    const c = await this.companies.getMembershipContext(userId, companyId);
    return {
      ...c,
      id: userId,
      companyId,
      email: u.email,
      userType: u.user_type,
      scope: 'company',
      companyMembershipId: c.membershipId,
      sessionId: 'schedule/' + scheduleId,
      accessTokenId: 'schedule/' + scheduleId,
    };
  }
  async canRead(
    user: string,
    company: string,
    schedule: string,
    kind: string,
    section: string,
  ) {
    try {
      const actor = await this.actor(user, company, schedule),
        scope = this.access.resolve(actor, P.FOUNDATION_READ);
      if (
        !actor.permissions.includes(P.FOUNDATION_READ) ||
        scope.ownRecordsOnly
      )
        return false;
      return (
        scope.quotationPolicyDataScope === 'COMPANY' ||
        (kind === 'PACK' &&
          ['BRANCH', 'DEPARTMENT'].includes(
            scope.quotationPolicyDataScope ?? '',
          ) &&
          [
            'profit',
            'cash',
            'equity',
            'position',
            'trial',
            'ledger',
            'branch',
            'department',
            'product',
            'costCentre',
            'custom',
            'receivables',
            'payables',
            'assets',
            'comparative',
            'tax',
            'insurance',
          ].includes(section))
      );
    } catch (error) {
      if (error instanceof HttpException && error.getStatus() < 500)
        return false;
      throw error;
    }
  }
  async prepareDue(now: Date) {
    const jobs = await this.db.transaction(async (m) => {
      const due = await m.query(
        `SELECT s.id,s.maker_user,s.company_id,s.book_id,b.legal_entity_id,s.period_start::text AS starts,(${scheduleEnd})::text AS ends
        FROM finance_fr_schedules s JOIN finance_accounting_books b ON b.id=s.book_id
        WHERE s.active AND s.auto_prepare AND s.prepared_period IS DISTINCT FROM s.period_start AND s.preparation_retry_at<=$1
          AND (${scheduleEnd})<($1::timestamptz AT TIME ZONE s.timezone)::date
          AND NOT EXISTS(SELECT 1 FROM finance_fr_documents d WHERE d.book_id=s.book_id AND d.kind=s.source_kind AND (s.group_name IS NULL OR d.payload#>>'{input,name}'=s.group_name)
            AND d.starts=s.period_start AND d.ends=(${scheduleEnd}) AND d.payload#>>'{pack,currency}'=s.currency AND d.state IN ('PENDING','APPROVED'))
        ORDER BY s.period_start,s.id LIMIT 25 FOR UPDATE OF s SKIP LOCKED`,
        [now],
      );
      for (const s of due)
        await m.query(
          "UPDATE finance_fr_schedules SET preparation_retry_at=$2::timestamptz+interval '15 minutes' WHERE id=$1",
          [s.id, now],
        );
      return due;
    });
    for (const s of jobs) {
      try {
        const actor = await this.actor(s.maker_user, s.company_id, s.id);
        if (
          !actor.permissions.includes(P.FOUNDATION_PREPARE) ||
          !actor.permissions.includes(P.FOUNDATION_READ)
        )
          throw new ForbiddenException(
            'Renew the preparer’s reporting authority.',
          );
        await this.reports.prepareScheduled(
          actor,
          { bookId: s.book_id, legalEntityId: s.legal_entity_id },
          s.id,
          s.starts,
          s.ends,
        );
      } catch (error) {
        const msg =
          error instanceof HttpException
            ? error.message
            : 'Statement preparation could not finish. The scheduler will retry.';
        await this.db.query(
          'UPDATE finance_fr_schedules SET preparation_error=$3 WHERE id=$1 AND period_start=$2',
          [s.id, s.starts, msg.slice(0, 500)],
        );
      }
    }
  }
}
