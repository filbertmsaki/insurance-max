import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '@insurance-max/portal-shared/decorators/current-user.decorator';
import { Permissions } from '@insurance-max/portal-shared/decorators/permissions.decorator';
import type { AuthenticatedUser } from '@insurance-max/portal-shared/interfaces/authenticated-user.interface';
import { FilterBillingDto } from './dto/filter-billing.dto';
import { BillingCommissionService } from './billing-commission.service';
import { TenantScoped } from '@insurance-max/portal-shared';
import { DataAccessScopeService } from '../../../../shared/authorization/data-access-scope.service';
import { financeRecordAccess } from '../../common/finance-record-access';

@ApiTags('billing', 'commissions')
@ApiBearerAuth()
@Controller('tenant/billing')
@TenantScoped()
export class BillingCommissionController {
  constructor(
    private readonly billingCommissionService: BillingCommissionService,
    private readonly dataAccessScope: DataAccessScopeService,
  ) {}

  private billingReadAccess(user: AuthenticatedUser) {
    return financeRecordAccess(
      this.dataAccessScope.resolve(user, 'billing:read'),
    );
  }

  @Get('invoices')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'List invoices' })
  findInvoices(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FilterBillingDto,
  ) {
    return this.billingCommissionService.findInvoices(
      user.companyId!,
      query,
      this.billingReadAccess(user),
    );
  }

  @Get('invoices/:id')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'Get an invoice by ID' })
  findInvoice(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billingCommissionService.findInvoice(
      user.companyId!,
      id,
      this.billingReadAccess(user),
    );
  }

  @Get('receipts')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'List receipts' })
  findReceipts(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FilterBillingDto,
  ) {
    return this.billingCommissionService.findReceipts(
      user.companyId!,
      query,
      this.billingReadAccess(user),
    );
  }

  @Get('receipts/:id')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'Get a receipt by ID' })
  findReceipt(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billingCommissionService.findReceipt(
      user.companyId!,
      id,
      this.billingReadAccess(user),
    );
  }

  @Get('payment-transactions')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'List payment transactions' })
  findPaymentTransactions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FilterBillingDto,
  ) {
    return this.billingCommissionService.findPaymentTransactions(
      user.companyId!,
      query,
      this.billingReadAccess(user),
    );
  }

  @Get('payment-transactions/:id')
  @Permissions('billing:read')
  @ApiOperation({ summary: 'Get a payment transaction by ID' })
  findPaymentTransaction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billingCommissionService.findPaymentTransaction(
      user.companyId!,
      id,
      this.billingReadAccess(user),
    );
  }

  @Get('commission-transactions')
  @Permissions('commissions:read')
  @ApiOperation({ summary: 'List commission transactions' })
  findCommissionTransactions(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FilterBillingDto,
  ) {
    return this.billingCommissionService.findCommissionTransactions(
      user.companyId!,
      query,
    );
  }

  @Get('commission-transactions/:id')
  @Permissions('commissions:read')
  @ApiOperation({ summary: 'Get a commission transaction by ID' })
  findCommissionTransaction(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billingCommissionService.findCommissionTransaction(
      user.companyId!,
      id,
    );
  }

  @Get('commission-payments')
  @Permissions('commissions:read')
  @ApiOperation({ summary: 'List commission payments' })
  findCommissionPayments(
    @CurrentUser() user: AuthenticatedUser,
    @Query() query: FilterBillingDto,
  ) {
    return this.billingCommissionService.findCommissionPayments(
      user.companyId!,
      query,
    );
  }

  @Get('commission-payments/:id')
  @Permissions('commissions:read')
  @ApiOperation({ summary: 'Get a commission payment by ID' })
  findCommissionPayment(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.billingCommissionService.findCommissionPayment(
      user.companyId!,
      id,
    );
  }
}
