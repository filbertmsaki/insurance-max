import { lazy } from 'react';

export const CyclePage = lazy(() =>
  import('@/modules/tenant/finance/cycles/CyclePage').then((module) => ({
    default: module.CyclePage,
  })),
);

export const AppShell = lazy(() =>
  import('@/components/layout/AppShell').then((module) => ({
    default: module.AppShell,
  })),
);

export const ControlShowcase = lazy(() =>
  import('@/components/ui/control-showcase').then((module) => ({
    default: module.ControlShowcase,
  })),
);

export const PortalShell = lazy(() =>
  import('@/modules/portal/components/PortalShell').then((module) => ({
    default: module.PortalShell,
  })),
);

export const PortalDashboardPage = lazy(() =>
  import('@/modules/portal/pages/PortalDashboardPage').then((module) => ({
    default: module.PortalDashboardPage,
  })),
);

export const PortalBuyCoverPage = lazy(() =>
  import('@/modules/portal/pages/PortalBuyCoverPage').then((module) => ({
    default: module.PortalBuyCoverPage,
  })),
);

export const PortalBusinessListPage = lazy(() =>
  import('@/modules/portal/pages/PortalBusinessListPage').then((module) => ({
    default: module.PortalBusinessListPage,
  })),
);

export const IntermediarySettlementReportPage = lazy(() =>
  import('@/modules/portal/pages/IntermediarySettlementReportPage').then(
    (module) => ({ default: module.IntermediarySettlementReportPage }),
  ),
);

export const PortalBusinessDetailPage = lazy(() =>
  import('@/modules/portal/pages/PortalBusinessDetailPage').then((module) => ({
    default: module.PortalBusinessDetailPage,
  })),
);

export const IntermediaryCustomerFormPage = lazy(() =>
  import('@/modules/portal/pages/IntermediaryCustomerFormPage').then(
    (module) => ({ default: module.IntermediaryCustomerFormPage }),
  ),
);

export const IntermediaryQuotationFormPage = lazy(() =>
  import('@/modules/portal/pages/IntermediaryQuotationFormPage').then(
    (module) => ({ default: module.IntermediaryQuotationFormPage }),
  ),
);

export const IntermediaryRelationshipsPage = lazy(() =>
  import('@/modules/portal/pages/IntermediaryRelationshipsPage').then(
    (module) => ({ default: module.IntermediaryRelationshipsPage }),
  ),
);

export const PortalRequestsReviewPage = lazy(() =>
  import('@/modules/portal/pages/PortalRequestsReviewPage').then((module) => ({
    default: module.PortalRequestsReviewPage,
  })),
);

export const PortalInvitationsPage = lazy(() =>
  import('@/modules/portal/pages/PortalInvitationsPage').then((module) => ({
    default: module.PortalInvitationsPage,
  })),
);

export const SecurityPolicyPage = lazy(() =>
  import('@/modules/tenant/security-policy/pages/SecurityPolicyPage').then(
    (module) => ({ default: module.SecurityPolicyPage }),
  ),
);

export const PortalRequestReviewDetailPage = lazy(() =>
  import('@/modules/portal/pages/PortalRequestReviewDetailPage').then(
    (module) => ({ default: module.PortalRequestReviewDetailPage }),
  ),
);

export const PortalCoverCheckPage = lazy(() =>
  import('@/modules/portal/pages/PortalCoverCheckPage').then((module) => ({
    default: module.PortalCoverCheckPage,
  })),
);

export const PortalDocumentsPage = lazy(() =>
  import('@/modules/portal/pages/PortalDocumentsPage').then((module) => ({
    default: module.PortalDocumentsPage,
  })),
);

export const PortalMessageDetailPage = lazy(() =>
  import('@/modules/portal/pages/PortalMessageDetailPage').then((module) => ({
    default: module.PortalMessageDetailPage,
  })),
);

export const PortalMessagesPage = lazy(() =>
  import('@/modules/portal/pages/PortalMessagesPage').then((module) => ({
    default: module.PortalMessagesPage,
  })),
);

export const PortalNotificationsPage = lazy(() =>
  import('@/modules/portal/pages/PortalNotificationsPage').then((module) => ({
    default: module.PortalNotificationsPage,
  })),
);

export const PortalProfilePage = lazy(() =>
  import('@/modules/portal/pages/PortalProfilePage').then((module) => ({
    default: module.PortalProfilePage,
  })),
);

export const PortalSignatureDetailPage = lazy(() =>
  import('@/modules/portal/pages/PortalSignatureDetailPage').then((module) => ({
    default: module.PortalSignatureDetailPage,
  })),
);

export const PortalSignaturesPage = lazy(() =>
  import('@/modules/portal/pages/PortalSignaturesPage').then((module) => ({
    default: module.PortalSignaturesPage,
  })),
);

export const PortalVehiclesPage = lazy(() =>
  import('@/modules/portal/pages/PortalVehiclesPage').then((module) => ({
    default: module.PortalVehiclesPage,
  })),
);

export const LoginPage = lazy(() =>
  import('@/modules/shared/auth/pages/LoginPage').then((module) => ({
    default: module.LoginPage,
  })),
);

export const RegisterPage = lazy(() =>
  import('@/modules/shared/auth/pages/RegisterPage').then((module) => ({
    default: module.RegisterPage,
  })),
);

export const ForgotPasswordPage = lazy(() =>
  import('@/modules/shared/auth/pages/ForgotPasswordPage').then((module) => ({
    default: module.ForgotPasswordPage,
  })),
);

export const ResetPasswordPage = lazy(() =>
  import('@/modules/shared/auth/pages/ResetPasswordPage').then((module) => ({
    default: module.ResetPasswordPage,
  })),
);

export const VerifyEmailPage = lazy(() =>
  import('@/modules/shared/auth/pages/VerifyEmailPage').then((module) => ({
    default: module.VerifyEmailPage,
  })),
);

export const PhoneLoginPage = lazy(() =>
  import('@/modules/shared/auth/pages/PhoneLoginPage').then((module) => ({
    default: module.PhoneLoginPage,
  })),
);

export const PasswordlessPage = lazy(() =>
  import('@/modules/shared/auth/pages/PasswordlessPage').then((module) => ({
    default: module.PasswordlessPage,
  })),
);

export const TwoFactorPage = lazy(() =>
  import('@/modules/shared/auth/pages/TwoFactorPage').then((module) => ({
    default: module.TwoFactorPage,
  })),
);

export const DashboardPage = lazy(() =>
  import('@/modules/shared/dashboard/pages/DashboardPage').then((module) => ({
    default: module.DashboardPage,
  })),
);

export const UsersListPage = lazy(() =>
  import('@/modules/tenant/users/pages/UsersListPage').then((module) => ({
    default: module.UsersListPage,
  })),
);

export const UserDetailPage = lazy(() =>
  import('@/modules/tenant/users/pages/UserDetailPage').then((module) => ({
    default: module.UserDetailPage,
  })),
);

export const UserFormPage = lazy(() =>
  import('@/modules/tenant/users/pages/UserFormPage').then((module) => ({
    default: module.UserFormPage,
  })),
);

export const CompaniesListPage = lazy(() =>
  import('@/modules/platform/companies/pages/CompaniesListPage').then(
    (module) => ({ default: module.CompaniesListPage }),
  ),
);

export const CompanyDetailPage = lazy(() =>
  import('@/modules/platform/companies/pages/CompanyDetailPage').then(
    (module) => ({ default: module.CompanyDetailPage }),
  ),
);

export const MyCompanyPage = lazy(() =>
  import('@/modules/platform/companies/pages/MyCompanyPage').then((module) => ({
    default: module.MyCompanyPage,
  })),
);

export const QuotationApprovalPolicyPage = lazy(() =>
  import('@/modules/tenant/quotations/approval-policy/QuotationApprovalPolicyPage').then(
    (module) => ({ default: module.QuotationApprovalPolicyPage }),
  ),
);

export const NumberFormatSettingsPage = lazy(() =>
  import('@/modules/platform/companies/pages/NumberFormatSettingsPage').then(
    (module) => ({ default: module.NumberFormatSettingsPage }),
  ),
);

export const BranchesListPage = lazy(() =>
  import('@/modules/tenant/branches/pages/BranchesListPage').then((module) => ({
    default: module.BranchesListPage,
  })),
);

export const BranchDetailPage = lazy(() =>
  import('@/modules/tenant/branches/pages/BranchDetailPage').then((module) => ({
    default: module.BranchDetailPage,
  })),
);

export const InsurancePartnersPage = lazy(() =>
  import('@/modules/tenant/InsurancePartnersPage').then((module) => ({
    default: module.InsurancePartnersPage,
  })),
);

export const CompanyFeaturesPage = lazy(() =>
  import('@/modules/tenant/company-features/pages/CompanyFeaturesPage').then(
    (module) => ({ default: module.CompanyFeaturesPage }),
  ),
);

export const DepartmentsPage = lazy(() =>
  import('@/modules/tenant/departments/pages/DepartmentsPage').then(
    (module) => ({ default: module.DepartmentsPage }),
  ),
);

export const DepartmentDetailPage = lazy(() =>
  import('@/modules/tenant/departments/pages/DepartmentDetailPage').then(
    (module) => ({ default: module.DepartmentDetailPage }),
  ),
);

export const RolesPage = lazy(() =>
  import('@/modules/platform/roles/pages/RolesPage').then((module) => ({
    default: module.RolesPage,
  })),
);

export const PermissionsPage = lazy(() =>
  import('@/modules/platform/permissions/pages/PermissionsPage').then(
    (module) => ({ default: module.PermissionsPage }),
  ),
);

export const ReferenceDataPage = lazy(() =>
  import('@/modules/platform/reference-data/pages/ReferenceDataPage').then(
    (module) => ({ default: module.ReferenceDataPage }),
  ),
);

export const AuditLogsPage = lazy(() =>
  import('@/modules/shared/audit/pages/AuditLogsPage').then((module) => ({
    default: module.AuditLogsPage,
  })),
);

export const SalePointsPage = lazy(() =>
  import('@/modules/tenant/sale-points/pages/SalePointsPage').then(
    (module) => ({ default: module.SalePointsPage }),
  ),
);

export const DevicesPage = lazy(() =>
  import('@/modules/shared/devices/pages/DevicesPage').then((module) => ({
    default: module.DevicesPage,
  })),
);

export const SessionsPage = lazy(() =>
  import('@/modules/shared/sessions/pages/SessionsPage').then((module) => ({
    default: module.SessionsPage,
  })),
);

export const ApiClientsPage = lazy(() =>
  import('@/modules/platform/api-clients/pages/ApiClientsPage').then(
    (module) => ({ default: module.ApiClientsPage }),
  ),
);

export const SaasBillingPage = lazy(() =>
  import('@/modules/platform/saas-billing/pages/SaasBillingPage').then(
    (module) => ({ default: module.SaasBillingPage }),
  ),
);

export const PlatformIntelligencePage = lazy(() =>
  import('@/modules/platform/intelligence/pages/PlatformIntelligencePage').then(
    (module) => ({ default: module.PlatformIntelligencePage }),
  ),
);

export const ProfilePage = lazy(() =>
  import('@/modules/shared/profile/pages/ProfilePage').then((module) => ({
    default: module.ProfilePage,
  })),
);

export const CategoriesPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/categories/CategoriesPage').then(
    (module) => ({ default: module.CategoriesPage }),
  ),
);

export const ProductsPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/products/ProductsPage').then(
    (module) => ({ default: module.ProductsPage }),
  ),
);

export const ProductDetailPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/products/ProductDetailPage').then(
    (module) => ({ default: module.ProductDetailPage }),
  ),
);

export const SubClassesPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/sub-classes/SubClassesPage').then(
    (module) => ({ default: module.SubClassesPage }),
  ),
);

export const RisksPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/risks/RisksPage').then(
    (module) => ({ default: module.RisksPage }),
  ),
);

export const RatingFactorsPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/rating-factors/RatingFactorsPage').then(
    (module) => ({ default: module.RatingFactorsPage }),
  ),
);

export const RatingRulesPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/rating-rules/RatingRulesPage').then(
    (module) => ({ default: module.RatingRulesPage }),
  ),
);

export const RateBooksPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/rate-books/RateBooksPage').then(
    (module) => ({ default: module.RateBooksPage }),
  ),
);

export const RateBookDetailPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/rate-books/RateBookDetailPage').then(
    (module) => ({ default: module.RateBookDetailPage }),
  ),
);

export const TaxesPage = lazy(() =>
  import('@/modules/tenant/taxes/TaxesPage').then((module) => ({
    default: module.TaxesPage,
  })),
);

export const CategoryAccessPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/access/categories/CategoryAccessPage').then(
    (module) => ({ default: module.CategoryAccessPage }),
  ),
);

export const ProductAccessPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/access/products/ProductAccessPage').then(
    (module) => ({ default: module.ProductAccessPage }),
  ),
);

export const CalculatorPage = lazy(() =>
  import('@/modules/tenant/product-engine/pages/calculator/CalculatorPage').then(
    (module) => ({ default: module.CalculatorPage }),
  ),
);

export const EndorsementTypesPage = lazy(() =>
  import('@/modules/tenant/policies/pages/EndorsementTypesPage').then(
    (module) => ({ default: module.EndorsementTypesPage }),
  ),
);

export const ComplaintsPage = lazy(() =>
  import('@/modules/tenant/complaints/pages/ComplaintsPage').then((module) => ({
    default: module.ComplaintsPage,
  })),
);

export const ComplaintDetailPage = lazy(() =>
  import('@/modules/tenant/complaints/pages/ComplaintDetailPage').then(
    (module) => ({ default: module.ComplaintDetailPage }),
  ),
);

export const TiramisSubmissionsPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisSubmissionsPage').then(
    (module) => ({ default: module.TiramisSubmissionsPage }),
  ),
);

export const TiramisSubmissionDetailPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisSubmissionDetailPage').then(
    (module) => ({ default: module.TiramisSubmissionDetailPage }),
  ),
);

export const TiramisDashboardPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisDashboardPage').then(
    (module) => ({ default: module.TiramisDashboardPage }),
  ),
);

export const TiramisHealthPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisHealthPage').then((module) => ({
    default: module.TiramisHealthPage,
  })),
);

export const TiramisTrackingPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisTrackingPage').then(
    (module) => ({ default: module.TiramisTrackingPage }),
  ),
);

export const TiramisFailedSubmissionsPage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisFailedSubmissionsPage').then(
    (module) => ({ default: module.TiramisFailedSubmissionsPage }),
  ),
);

export const TiramisRetryablePage = lazy(() =>
  import('@/modules/tenant/tiramis/pages/TiramisRetryablePage').then(
    (module) => ({ default: module.TiramisRetryablePage }),
  ),
);

export const PlatformTiramisIntegrationPage = lazy(() =>
  import('@/modules/platform/tiramis-integration/pages/PlatformTiramisIntegrationPage').then(
    (module) => ({ default: module.PlatformTiramisIntegrationPage }),
  ),
);

export const VerificationsPage = lazy(() =>
  import('@/modules/tenant/verifications/pages/VerificationsPage').then(
    (module) => ({ default: module.VerificationsPage }),
  ),
);

export const FinancialIntegrationPage = lazy(() =>
  import('@/modules/tenant/finance/integrations/FinancialIntegrationPage').then(
    (module) => ({ default: module.FinancialIntegrationPage }),
  ),
);

export const FinanceDashboardPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceDashboardPage').then(
    (module) => ({ default: module.FinanceDashboardPage }),
  ),
);

export const FinanceDirectoryPage = lazy(() =>
  import('@/modules/tenant/finance/FinanceDirectoryPage').then((module) => ({
    default: module.FinanceDirectoryPage,
  })),
);

export const GeneralLedgerWorkspace = lazy(() =>
  import('@/modules/tenant/finance/journals/GeneralLedgerWorkspace').then(
    (module) => ({ default: module.GeneralLedgerWorkspace }),
  ),
);

export const FinanceManualInvoicePage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceManualInvoicePage').then(
    (module) => ({ default: module.FinanceManualInvoicePage }),
  ),
);

export const FinanceFoundationPage = lazy(() =>
  import('@/modules/tenant/finance/foundation/FinanceFoundationPage').then(
    (module) => ({ default: module.FinanceFoundationPage }),
  ),
);

export const TrialBalancePage = lazy(() =>
  import('@/modules/tenant/finance/foundation/FinanceFoundationPage').then(
    (module) => ({ default: module.TrialBalancePage }),
  ),
);

export const FinanceSetupPage = lazy(() =>
  import('@/modules/tenant/finance/setup/FinanceSetupPage').then((module) => ({
    default: module.FinanceSetupPage,
  })),
);

export const FinanceInvoicesPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceInvoicesPage').then(
    (module) => ({ default: module.FinanceInvoicesPage }),
  ),
);

export const FinanceInvoiceDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceInvoiceDetailPage').then(
    (module) => ({ default: module.FinanceInvoiceDetailPage }),
  ),
);

export const FinancePaymentsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinancePaymentsPage').then(
    (module) => ({ default: module.FinancePaymentsPage }),
  ),
);

export const FinancePaymentDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinancePaymentDetailPage').then(
    (module) => ({ default: module.FinancePaymentDetailPage }),
  ),
);

export const FinanceReceiptsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceReceiptsPage').then(
    (module) => ({ default: module.FinanceReceiptsPage }),
  ),
);

export const FinanceReceiptDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceReceiptDetailPage').then(
    (module) => ({ default: module.FinanceReceiptDetailPage }),
  ),
);

export const FinanceRefundsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceRefundsPage').then(
    (module) => ({ default: module.FinanceRefundsPage }),
  ),
);

export const FinanceRefundDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceRefundDetailPage').then(
    (module) => ({ default: module.FinanceRefundDetailPage }),
  ),
);

export const FinanceReconciliationPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceReconciliationPage').then(
    (module) => ({ default: module.FinanceReconciliationPage }),
  ),
);

export const FinanceReconciliationDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceReconciliationDetailPage').then(
    (module) => ({ default: module.FinanceReconciliationDetailPage }),
  ),
);

export const FinanceCommissionAccrualsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceCommissionAccrualsPage').then(
    (module) => ({ default: module.FinanceCommissionAccrualsPage }),
  ),
);

export const FinanceCommissionAccrualDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceCommissionAccrualDetailPage').then(
    (module) => ({ default: module.FinanceCommissionAccrualDetailPage }),
  ),
);

export const FinanceCommissionPaymentsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceCommissionPaymentsPage').then(
    (module) => ({ default: module.FinanceCommissionPaymentsPage }),
  ),
);

export const FixedAssetsPage = lazy(() =>
  import('@/modules/tenant/finance/assets/FixedAssetsPage').then((module) => ({
    default: module.FixedAssetsPage,
  })),
);

export const CashBankPage = lazy(() =>
  import('@/modules/tenant/finance/cash-bank/CashBankPage').then((module) => ({
    default: module.CashBankPage,
  })),
);

export const AssignedAuditsPage = lazy(() =>
  import('@/modules/tenant/finance/planning/PlanningPage').then((module) => ({
    default: module.AssignedAuditsPage,
  })),
);

export const PlanningPage = lazy(() =>
  import('@/modules/tenant/finance/planning/PlanningPage').then((module) => ({
    default: module.PlanningPage,
  })),
);

export const FinancialReportingPage = lazy(() =>
  import('@/modules/tenant/finance/financial-reporting/FinancialReportingPage').then(
    (module) => ({ default: module.FinancialReportingPage }),
  ),
);

export const AccountsReceivablePage = lazy(() =>
  import('@/modules/tenant/finance/receivables/AccountsReceivablePage').then(
    (module) => ({ default: module.AccountsReceivablePage }),
  ),
);

export const AccountsPayablePage = lazy(() =>
  import('@/modules/tenant/finance/payables/AccountsPayablePage').then(
    (module) => ({ default: module.AccountsPayablePage }),
  ),
);

export const FinanceCommissionPaymentDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceCommissionPaymentDetailPage').then(
    (module) => ({ default: module.FinanceCommissionPaymentDetailPage }),
  ),
);

export const FinanceJournalsPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceJournalsPage').then(
    (module) => ({ default: module.FinanceJournalsPage }),
  ),
);

export const FinanceJournalDetailPage = lazy(() =>
  import('@/modules/tenant/finance/pages/FinanceJournalDetailPage').then(
    (module) => ({ default: module.FinanceJournalDetailPage }),
  ),
);

export const FinanceEventMonitoringPage = lazy(() =>
  import('@/modules/tenant/finance/events/FinanceEventMonitoringPage').then(
    (module) => ({ default: module.FinanceEventMonitoringPage }),
  ),
);

export const ReinsuranceWorkbenchPage = lazy(() =>
  import('@/modules/tenant/reinsurance/pages/ReinsuranceWorkbenchPage').then(
    (module) => ({ default: module.ReinsuranceWorkbenchPage }),
  ),
);

export const AnalyticsMetricsPage = lazy(() =>
  import('@/modules/tenant/analytics/pages/AnalyticsMetricsPage').then(
    (module) => ({ default: module.AnalyticsMetricsPage }),
  ),
);

export const CommunicationsPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/CommunicationsPage').then(
    (module) => ({ default: module.CommunicationsPage }),
  ),
);

export const CommunicationDetailPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/CommunicationDetailPage').then(
    (module) => ({ default: module.CommunicationDetailPage }),
  ),
);

export const DocumentDetailPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/DocumentDetailPage').then(
    (module) => ({ default: module.DocumentDetailPage }),
  ),
);

export const DocumentTemplateDetailPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/DocumentTemplateDetailPage').then(
    (module) => ({ default: module.DocumentTemplateDetailPage }),
  ),
);

export const DocumentTemplatesPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/DocumentTemplatesPage').then(
    (module) => ({ default: module.DocumentTemplatesPage }),
  ),
);

export const DocumentsPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/DocumentsPage').then((module) => ({
    default: module.DocumentsPage,
  })),
);

export const NotificationPreferencesPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/NotificationPreferencesPage').then(
    (module) => ({ default: module.NotificationPreferencesPage }),
  ),
);

export const NotificationsPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/NotificationsPage').then(
    (module) => ({ default: module.NotificationsPage }),
  ),
);

export const PublicDocumentVerificationPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/PublicDocumentVerificationPage').then(
    (module) => ({ default: module.PublicDocumentVerificationPage }),
  ),
);

export const PublicSignaturePage = lazy(() =>
  import('@/modules/tenant/engagement/pages/PublicSignaturePage').then(
    (module) => ({ default: module.PublicSignaturePage }),
  ),
);

export const SignatureRequestDetailPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/SignatureRequestDetailPage').then(
    (module) => ({ default: module.SignatureRequestDetailPage }),
  ),
);

export const SignatureRequestsPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/SignatureRequestsPage').then(
    (module) => ({ default: module.SignatureRequestsPage }),
  ),
);

export const WorkItemDetailPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/WorkItemDetailPage').then(
    (module) => ({ default: module.WorkItemDetailPage }),
  ),
);

export const WorkItemsPage = lazy(() =>
  import('@/modules/tenant/engagement/pages/WorkItemsPage').then((module) => ({
    default: module.WorkItemsPage,
  })),
);

export const ReportsWorkbenchPage = lazy(() =>
  import('@/modules/tenant/reporting/pages/ReportsWorkbenchPage').then(
    (module) => ({ default: module.ReportsWorkbenchPage }),
  ),
);

export const RegulatoryWorkbenchPage = lazy(() =>
  import('@/modules/tenant/regulatory/pages/RegulatoryWorkbenchPage').then(
    (module) => ({ default: module.RegulatoryWorkbenchPage }),
  ),
);

export const AboutPage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.AboutPage,
  })),
);

export const ContactPage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.ContactPage,
  })),
);

export const InsurancePage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.InsurancePage,
  })),
);

export const BuyCoverPage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.BuyCoverPage,
  })),
);

export const MotorInsurancePurchasePage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.MotorInsurancePurchasePage,
  })),
);

export const ClaimsPage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.ClaimsPage,
  })),
);

export const FaqPage = lazy(() =>
  import('@/modules/public/PublicWebsite').then((module) => ({
    default: module.FaqPage,
  })),
);
