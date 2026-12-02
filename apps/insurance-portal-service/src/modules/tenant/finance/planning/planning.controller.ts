import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { TenantScoped } from '@insurance-max/portal-shared';
import { CurrentUser } from '@insurance-max/portal-shared/decorators/current-user.decorator';
import { Permissions } from '@insurance-max/portal-shared/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import type { FinanceBookSelection } from '../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import { PlanningService } from './planning.service';
type Form = { scope: FinanceBookSelection; input: Record<string, any> };
@Controller('tenant/finance/planning')
@TenantScoped()
export class PlanningController {
  constructor(private readonly service: PlanningService) {}
  @Get()
  @Permissions(P.FOUNDATION_READ)
  workspace(
    @CurrentUser() u: AuthenticatedUser,
    @Query()
    s: FinanceBookSelection & {
      asOf?: string;
      branch?: string;
      currency?: string;
    },
    @Query('area') area: string,
  ) {
    return this.service.workspace(u, s, area, s);
  }
  @Get('archives/:id')
  @Permissions(P.FOUNDATION_REVIEW)
  archive(
    @CurrentUser() u: AuthenticatedUser,
    @Query() s: FinanceBookSelection,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.archive(u, s, id);
  }
  @Get('cases/:id')
  @Permissions(P.FOUNDATION_READ)
  caseDetails(
    @CurrentUser() u: AuthenticatedUser,
    @Query() s: FinanceBookSelection,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.caseDetails(u, s, id);
  }
  @Get('engagements')
  @Permissions(P.FOUNDATION_READ)
  engagements(@CurrentUser() u: AuthenticatedUser) {
    return this.service.engagements(u);
  }
  @Get('lines/:id/preview')
  @Permissions(P.FOUNDATION_READ)
  preview(
    @CurrentUser() u: AuthenticatedUser,
    @Query() scope: FinanceBookSelection,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('date') date: string,
    @Query('amount') amount: string,
    @Query('branch') branch?: string,
  ) {
    return this.service.preview(u, scope, id, date, amount, branch);
  }
  @Get('lines/:id')
  @Permissions(P.FOUNDATION_READ)
  details(
    @CurrentUser() u: AuthenticatedUser,
    @Query() s: FinanceBookSelection & { asOf?: string },
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.details(u, s, id, s.asOf);
  }
  @Get('forecasts/:id')
  @Permissions(P.FOUNDATION_READ)
  projection(
    @CurrentUser() u: AuthenticatedUser,
    @Query() s: FinanceBookSelection,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.projection(
      u,
      s,
      id,
      (s as FinanceBookSelection & { asOf?: string }).asOf,
    );
  }
  @Post('documents')
  @Permissions(P.FOUNDATION_PREPARE)
  create(@CurrentUser() u: AuthenticatedUser, @Body() b: Form) {
    return this.service.prepare(u, b.scope, b.input);
  }
  @Post('documents/:id/amend')
  @Permissions(P.FOUNDATION_PREPARE)
  amend(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.prepare(u, b.scope, b.input, id);
  }
  @Post('documents/:id/submit')
  @Permissions(P.FOUNDATION_PREPARE)
  submit(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.submit(u, b.scope, id);
  }
  @Post('documents/:id/withdraw')
  @Permissions(P.FOUNDATION_PREPARE)
  withdraw(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.submit(u, b.scope, id, true);
  }
  @Post('documents/:id/review')
  @Permissions(P.FOUNDATION_REVIEW)
  review(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.review(u, b.scope, id, b.input);
  }
  @Post('journals/:id/review')
  @Permissions(P.FOUNDATION_REVIEW)
  journal(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.journalReview(u, b.scope, id, b.input);
  }
  @Post('cases')
  @Permissions(P.FOUNDATION_PREPARE)
  cases(@CurrentUser() u: AuthenticatedUser, @Body() b: Form) {
    return this.service.assurance(u, b.scope, 'create', null, b.input);
  }
  @Post('monitor')
  @Permissions(P.FOUNDATION_PREPARE)
  monitor(@CurrentUser() u: AuthenticatedUser, @Body() b: Form) {
    return this.service.assurance(u, b.scope, 'monitor', null, b.input);
  }
  @Post('cases/:id/resolve')
  @Permissions(P.FOUNDATION_PREPARE)
  resolve(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.assurance(u, b.scope, 'resolve', id, b.input);
  }
  @Post('cases/:id/assign-scope')
  @Permissions(P.FOUNDATION_REVIEW)
  assignCaseScope(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.assurance(u, b.scope, 'assign-scope', id, b.input);
  }
  @Post('cases/:id/verify')
  @Permissions(P.FOUNDATION_REVIEW)
  verify(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.assurance(u, b.scope, 'verify', id, b.input);
  }
  @Post('cases/:id/access')
  @Permissions(P.FOUNDATION_REVIEW)
  access(
    @CurrentUser() u: AuthenticatedUser,
    @Body() b: Form,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.assurance(u, b.scope, 'access', id, b.input);
  }
}
