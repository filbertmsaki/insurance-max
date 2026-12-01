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
import type { AuthenticatedUser as User } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import type { CycleArea } from '@insurance-max/contracts';
import type { FinanceBookSelection as Scope } from '../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../governance/finance-permissions/finance.permissions';
import { CyclesService } from './cycles.service';
type Form = { scope: Scope; input: Record<string, any>; reason: string };
@Controller('tenant/finance/cycles')
@TenantScoped()
export class CyclesController {
  constructor(private readonly cycles: CyclesService) {}
  @Get()
  @Permissions(P.FOUNDATION_READ)
  workspace(
    @CurrentUser() u: User,
    @Query() s: Scope,
    @Query('area') area: CycleArea,
  ) {
    return this.cycles.workspace(u, s, area);
  }
  @Get('periods/:id/checks')
  @Permissions(P.FOUNDATION_READ)
  checks(
    @CurrentUser() u: User,
    @Query() s: Scope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cycles.checks(u, s, id);
  }
  @Get('documents/:id')
  @Permissions(P.FOUNDATION_READ)
  history(
    @CurrentUser() u: User,
    @Query() s: Scope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.cycles.history(u, s, id);
  }
  @Post('documents')
  @Permissions(P.FOUNDATION_PREPARE)
  create(@CurrentUser() u: User, @Body() f: Form) {
    return this.cycles.create(u, f.scope, f.input);
  }
  @Post('documents/:id/review')
  @Permissions(P.FOUNDATION_REVIEW)
  review(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.review(u, f.scope, id, f.input.action, f.reason);
  }
  @Post('documents/:id/withdraw')
  @Permissions(P.FOUNDATION_PREPARE)
  withdraw(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.review(u, f.scope, id, 'WITHDRAW', f.reason);
  }
  @Post('documents/:id/release')
  @Permissions(P.FOUNDATION_RELEASE)
  release(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.review(u, f.scope, id, 'APPROVE', f.reason, true);
  }
  @Post('documents/:id/post')
  @Permissions(P.FOUNDATION_PREPARE)
  post(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.post(u, f.scope, id);
  }
  @Post('documents/:id/file')
  @Permissions(P.FOUNDATION_RELEASE)
  filing(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.filing(u, f.scope, id, f.input);
  }
  @Post('documents/:id/deliver')
  @Permissions(P.FOUNDATION_RELEASE)
  deliver(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() f: Form,
  ) {
    return this.cycles.deliver(u, f.scope, id);
  }
}
