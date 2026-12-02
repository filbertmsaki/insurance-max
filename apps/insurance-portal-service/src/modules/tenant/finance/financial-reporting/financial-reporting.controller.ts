import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { TenantScoped } from '@insurance-max/portal-shared';
import { CurrentUser } from '@insurance-max/portal-shared/decorators/current-user.decorator';
import { Permissions } from '@insurance-max/portal-shared/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import type {
  ReportMapping,
  PeriodRequest,
  CustomDefinition,
  FileFormat,
} from '@insurance-max/contracts';
import type { FinanceBookSelection } from '../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import {
  FinancialReportingService,
  type ScheduleInput,
} from './financial-reporting.service';
import type { GroupInput } from './report-consolidation';
import { exportReport } from './report-export';
type Form<T> = { scope: FinanceBookSelection; input: T };
type Selection = FinanceBookSelection & {
  section: string;
  templateId?: string;
  dimension?: string;
  value?: string;
  format?: FileFormat;
};
@Controller('tenant/finance/financial-reporting')
@TenantScoped()
export class FinancialReportingController {
  constructor(private readonly service: FinancialReportingService) {}
  @Get('dashboard')
  @Permissions(P.FOUNDATION_READ)
  dashboard(
    @CurrentUser() u: AuthenticatedUser,
    @Query()
    s: FinanceBookSelection & {
      from: string;
      to: string;
      branch?: string;
      currency?: string;
      detail?: string;
    },
  ) {
    return this.service.dashboard(u, s, s);
  }
  @Get()
  @Permissions(P.FOUNDATION_READ)
  workspace(
    @CurrentUser() u: AuthenticatedUser,
    @Query() s: FinanceBookSelection,
  ) {
    return this.service.workspace(u, s);
  }
  @Post('mappings')
  @Permissions(P.FOUNDATION_PREPARE)
  mapping(@CurrentUser() u: AuthenticatedUser, @Body() b: Form<ReportMapping>) {
    return this.service.mapping(u, b.scope, b.input);
  }
  @Post('statements')
  @Permissions(P.FOUNDATION_PREPARE)
  statements(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form<PeriodRequest>,
  ) {
    return this.service.prepare(u, b.scope, b.input);
  }
  @Post('templates')
  @Permissions(P.FOUNDATION_PREPARE)
  template(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form<CustomDefinition>,
  ) {
    return this.service.definition(u, b.scope, b.input);
  }
  @Post('shares')
  @Permissions(P.FOUNDATION_PREPARE)
  share(
    @CurrentUser() u: AuthenticatedUser,
    @Body()
    b: Form<{ sourceReport: string; targetBook: string; label: string }>,
  ) {
    return this.service.share(u, b.scope, b.input);
  }
  @Post('groups')
  @Permissions(P.FOUNDATION_PREPARE)
  group(@CurrentUser() u: AuthenticatedUser, @Body() b: Form<GroupInput>) {
    return this.service.group(u, b.scope, b.input);
  }
  @Post('schedules')
  @Permissions(P.FOUNDATION_PREPARE)
  schedule(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form<ScheduleInput>,
  ) {
    return this.service.schedule(u, b.scope, b.input);
  }
  @Post('schedules/:id/inputs')
  @Permissions(P.FOUNDATION_PREPARE)
  scheduleInputs(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Form<PeriodRequest | GroupInput>,
  ) {
    return this.service.scheduleInputs(u, b.scope, id, b.input);
  }
  @Post('schedules/:id/stop')
  @Permissions(P.FOUNDATION_PREPARE)
  stop(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Form<never>,
  ) {
    return this.service.stop(u, b.scope, id);
  }
  @Post('deliveries/:id/resolve')
  @Permissions(P.FOUNDATION_REVIEW)
  delivery(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() b: Form<{ delivered: boolean; reason: string }>,
  ) {
    return this.service.resolveDelivery(u, b.scope, id, b.input);
  }
  @Get('versions/:id')
  @Permissions(P.FOUNDATION_READ)
  detail(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: FinanceBookSelection,
  ) {
    return this.service.detail(u, q, id);
  }
  @Post('versions/:id/review')
  @Permissions(P.FOUNDATION_REVIEW)
  review(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body()
    b: Form<{
      hash: string;
      decision: 'APPROVED' | 'REJECTED';
      reason: string;
    }>,
  ) {
    return this.service.review(u, b.scope, id, b.input);
  }
  @Get('versions/:id/report')
  @Permissions(P.FOUNDATION_READ)
  report(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: Selection,
  ) {
    return this.service.view(
      u,
      q,
      id,
      q.section ?? 'all',
      q.templateId,
      q.dimension,
      q.value,
    );
  }
  @Get('versions/:id/export')
  @Header('Cache-Control', 'private, no-store')
  @Permissions(P.FOUNDATION_READ)
  async download(
    @CurrentUser() u: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() q: Selection,
  ) {
    const data = await this.service.view(
      u,
      q,
      id,
      q.section ?? 'all',
      q.templateId,
      q.dimension,
      q.value,
    );
    const { bytes, filename, mime } = await exportReport(
      data,
      q.format ?? 'PDF',
    );
    return new StreamableFile(bytes, {
      type: mime,
      disposition: 'attachment; filename="' + filename + '"',
    });
  }
}
