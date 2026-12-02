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
import type { FinanceBookSelection as Scope } from '../../foundation/finance-configuration/finance-scope.service';
import { FinancePermissions as P } from '../../governance/finance-permissions/finance.permissions';
import { ExchangeService } from './exchange.service';
type Form<T> = { scope: Scope; input: T };
type Input<K extends 'source' | 'rule' | 'channel' | 'receive' | 'expected'> =
  Form<Parameters<ExchangeService[K]>[2]>;
@Controller('tenant/finance/integrations')
@TenantScoped()
export class ExchangeController {
  constructor(private readonly service: ExchangeService) {}
  @Get()
  @Permissions(P.FOUNDATION_READ)
  workspace(@CurrentUser() u: User, @Query() s: Scope) {
    return this.service.workspace(u, s);
  }
  @Get('reconciliation')
  @Permissions(P.FOUNDATION_READ)
  reconcile(
    @CurrentUser() u: User,
    @Query()
    s: Scope & { from: string; to: string; system: string; currency: string },
  ) {
    return this.service.reconciliation(
      u,
      s,
      s.from,
      s.to,
      s.system,
      s.currency,
    );
  }
  @Post('channels')
  @Permissions(P.FOUNDATION_PREPARE)
  channel(@CurrentUser() u: User, @Body() f: Input<'channel'>) {
    return this.service.channel(u, f.scope, f.input);
  }
  @Post('channels/:id/decision')
  @Permissions(P.FOUNDATION_REVIEW)
  channelDecision(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) key: string,
    @Body() f: Form<{ action: string; reason: string }>,
  ) {
    return this.service.decide(
      u,
      f.scope,
      'channel',
      key,
      f.input.action,
      f.input.reason,
    );
  }
  @Post('sources')
  @Permissions(P.FOUNDATION_PREPARE)
  source(@CurrentUser() u: User, @Body() f: Input<'source'>) {
    return this.service.source(u, f.scope, f.input);
  }
  @Post('rules')
  @Permissions(P.FOUNDATION_PREPARE)
  rule(@CurrentUser() u: User, @Body() f: Input<'rule'>) {
    return this.service.rule(u, f.scope, f.input);
  }
  @Post('sources/:id/decision')
  @Permissions(P.FOUNDATION_REVIEW)
  sourceDecision(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) key: string,
    @Body() f: Form<{ action: string; reason: string }>,
  ) {
    return this.service.decide(
      u,
      f.scope,
      'source',
      key,
      f.input.action,
      f.input.reason,
    );
  }
  @Post('rules/:id/decision')
  @Permissions(P.FOUNDATION_REVIEW)
  ruleDecision(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) key: string,
    @Body() f: Form<{ action: string; reason: string }>,
  ) {
    return this.service.decide(
      u,
      f.scope,
      'rule',
      key,
      f.input.action,
      f.input.reason,
    );
  }
  @Post('events')
  @Permissions(P.FOUNDATION_PREPARE)
  receive(@CurrentUser() u: User, @Body() f: Input<'receive'>) {
    return this.service.receive(u, f.scope, f.input);
  }
  @Post('expectations')
  @Permissions(P.FOUNDATION_PREPARE)
  expected(@CurrentUser() u: User, @Body() f: Input<'expected'>) {
    return this.service.expected(u, f.scope, f.input);
  }
  @Post('collections/:id/replay')
  @Permissions(P.FOUNDATION_REVIEW)
  replayCollection(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) key: string,
    @Body() f: Form<{ reason: string }>,
  ) {
    return this.service.replayCollection(u, f.scope, key, f.input.reason);
  }
  @Post('batches/:id/replay')
  @Permissions(P.FOUNDATION_REVIEW)
  replay(
    @CurrentUser() u: User,
    @Param('id', ParseUUIDPipe) key: string,
    @Body() f: Form<{ reason: string }>,
  ) {
    return this.service.replay(u, f.scope, key, f.input.reason);
  }
}
