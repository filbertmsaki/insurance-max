import { Module } from '@nestjs/common';
import { CashBankController } from './cash-bank/cash-bank.controller';
import { CashBankService } from './cash-bank/cash-bank.service';
import { ExchangeController } from './integrations/exchange/exchange.controller';
import { ExchangeService } from './integrations/exchange/exchange.service';
import { CyclesController } from './cycles/cycles.controller';
import { CyclesService } from './cycles/cycles.service';
import { FiscalDeliveryService } from './cycles/fiscal-delivery';
import { PlanningController } from './planning/planning.controller';
import { AssuranceMonitorJob } from './planning/assurance-monitor.job';
import { PlanningService } from './planning/planning.service';
import { FinancialReportingController } from './financial-reporting/financial-reporting.controller';
import { FinancialReportingService } from './financial-reporting/financial-reporting.service';
import { FixedAssetsController } from './assets/fixed-assets/fixed-assets.controller';
import { FixedAssetsService } from './assets/fixed-assets/fixed-assets.service';
import { FinanceAccountingModule } from './accounting/finance-accounting.module';
import { FinanceIndependentAccessModule } from './accounting/general-ledger/independent-access/finance-independent-access.module';
import { FinanceFoundationController } from './foundation/finance-foundation.controller';
import { FinanceFoundationModule } from './foundation/finance-foundation.module';
import { FinanceSetupModule } from './foundation/finance-setup/finance-setup.module';
import { FinanceInsuranceIntegrationModule } from './integrations/finance-insurance-integration.module';
import { FinancePaymentProvidersModule } from './integrations/payment-providers/finance-payment-providers.module';
import { FinanceSourceEvidenceModule } from './integrations/source-evidence/finance-source-evidence.module';
import { FinancePayablesModule } from './payables/finance-payables.module';
import { TradePayablesController } from './payables/trade-payables/trade-payables.controller';
import { CustomerAccountsController } from './receivables/customer-accounts/customer-accounts.controller';
import { CustomerAccountsService } from './receivables/customer-accounts/customer-accounts.service';
import { CustomerReminderWorker } from './receivables/customer-accounts/customer-collections';
import { TradePayablesService } from './payables/trade-payables/trade-payables.service';
import { FinanceReceivablesModule } from './receivables/finance-receivables.module';
import { FinanceReconciliationModule } from './reconciliation/finance-reconciliation.module';

/**
 * Parent Finance module of the Insurance Portal Service. All Finance code runs in
 * this backend against the portal PostgreSQL database; there is no separate
 * Finance runtime or database. Importing it activates no posting, policy or worker:
 * those remain gated by their existing configuration and approvals.
 *
 * Dependency direction (no cycles inside Finance):
 *   Accounting <- Payables <- InsuranceIntegration <- Receivables <- PaymentProviders
 *   Accounting <- Reconciliation <- Receivables
 *   Foundation <- Setup <- IndependentAccess;  SourceEvidence is standalone.
 */
@Module({
  imports: [
    FinanceFoundationModule,
    FinanceSetupModule,
    FinanceAccountingModule,
    FinancePayablesModule,
    FinanceReconciliationModule,
    FinanceInsuranceIntegrationModule,
    FinanceReceivablesModule,
    FinancePaymentProvidersModule,
    FinanceSourceEvidenceModule,
    FinanceIndependentAccessModule,
  ],
  // Kept here, not in FinanceFoundationModule, which must expose no routes
  // (CF14/JC16 resolve that module standalone and assert it has no controllers).
  controllers: [
    FinanceFoundationController,
    TradePayablesController,
    CustomerAccountsController,
    FixedAssetsController,
    CashBankController,
    FinancialReportingController,
    ExchangeController,
    CyclesController,
    PlanningController,
  ],
  providers: [
    TradePayablesService,
    CustomerAccountsService,
    CustomerReminderWorker,
    FixedAssetsService,
    CashBankService,
    FinancialReportingService,
    ExchangeService,
    CyclesService,
    FiscalDeliveryService,
    { provide: 'FIN_CYCLE_POSTING', useExisting: CyclesService },
    PlanningService,
    AssuranceMonitorJob,
    { provide: 'FIN06_POSTING', useExisting: CashBankService },
    { provide: 'FIN05_POSTING', useExisting: FixedAssetsService },
    { provide: 'FIN04_POSTING', useExisting: CustomerAccountsService },
  ],
  exports: [
    FinancialReportingService,
    FinanceAccountingModule,
    FinanceReceivablesModule,
    FinanceInsuranceIntegrationModule,
  ],
})
export class FinanceModule {}
