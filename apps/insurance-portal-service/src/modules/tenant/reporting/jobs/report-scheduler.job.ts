import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { ReportScheduleService } from '../services/report-schedule.service';
import { FinancialReportDistribution } from '../../finance/financial-reporting/report-distribution.service';

@Injectable()
export class ReportSchedulerJob {
  constructor(
    private readonly reportScheduleService: ReportScheduleService,
    private readonly finance: FinancialReportDistribution,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async enqueueDueSchedules() {
    await Promise.all([
      this.reportScheduleService.createJobsForDueSchedules(),
      this.finance.run(),
    ]);
  }
}
