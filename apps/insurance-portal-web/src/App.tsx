import { Suspense } from 'react';
import { TableSkeleton } from '@/components/shared/ContentStates';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ProtectedRoute } from '@/modules/shared/auth/components/ProtectedRoute';
import { GuestRoute } from '@/modules/shared/auth/components/GuestRoute';
import { AuthLayout } from '@/modules/shared/auth/components/AuthLayout';
import { DefaultLandingPage } from '@/modules/shared/auth/components/DefaultLandingPage';
import { ForbiddenPage } from '@/modules/shared/auth/pages/ForbiddenPage';
import { AuthBootstrap } from '@/modules/shared/auth/components/AuthBootstrap';
import { SessionGate } from '@/modules/shared/auth/components/SessionGate';
import { NumberFormatProvider } from '@/modules/shared/formatting/NumberFormatProvider';
import { DocumentTitle } from '@/modules/shared/meta/DocumentTitle';

import { USER_EDIT_PERMISSIONS } from '@/modules/tenant/users/permissions';
import { renderClaimsRoutes } from '@/modules/tenant/claims/routes';
import { renderUnderwriteRoutes } from '@/modules/tenant/underwrite/routes';
import { renderMotorInsuranceRoutes } from '@/modules/tenant/motor-insurance/routes';
import { financeDirectory } from '@/modules/tenant/finance/finance-navigation';

import {
  CyclePage,
  AppShell,
  ControlShowcase,
  PortalShell,
  PortalDashboardPage,
  PortalBuyCoverPage,
  PortalBusinessListPage,
  IntermediarySettlementReportPage,
  PortalBusinessDetailPage,
  IntermediaryCustomerFormPage,
  IntermediaryQuotationFormPage,
  IntermediaryRelationshipsPage,
  PortalRequestsReviewPage,
  PortalInvitationsPage,
  SecurityPolicyPage,
  PortalRequestReviewDetailPage,
  PortalCoverCheckPage,
  PortalDocumentsPage,
  PortalMessageDetailPage,
  PortalMessagesPage,
  PortalNotificationsPage,
  PortalProfilePage,
  PortalSignatureDetailPage,
  PortalSignaturesPage,
  PortalVehiclesPage,
  LoginPage,
  RegisterPage,
  ForgotPasswordPage,
  ResetPasswordPage,
  VerifyEmailPage,
  PhoneLoginPage,
  PasswordlessPage,
  TwoFactorPage,
  DashboardPage,
  UsersListPage,
  UserDetailPage,
  UserFormPage,
  CompaniesListPage,
  CompanyDetailPage,
  MyCompanyPage,
  QuotationApprovalPolicyPage,
  NumberFormatSettingsPage,
  BranchesListPage,
  BranchDetailPage,
  InsurancePartnersPage,
  CompanyFeaturesPage,
  DepartmentsPage,
  DepartmentDetailPage,
  RolesPage,
  PermissionsPage,
  ReferenceDataPage,
  AuditLogsPage,
  SalePointsPage,
  DevicesPage,
  SessionsPage,
  ApiClientsPage,
  SaasBillingPage,
  PlatformIntelligencePage,
  ProfilePage,
  CategoriesPage,
  ProductsPage,
  ProductDetailPage,
  SubClassesPage,
  RisksPage,
  RatingFactorsPage,
  RatingRulesPage,
  RateBooksPage,
  RateBookDetailPage,
  TaxesPage,
  CategoryAccessPage,
  ProductAccessPage,
  CalculatorPage,
  EndorsementTypesPage,
  ComplaintsPage,
  ComplaintDetailPage,
  TiramisSubmissionsPage,
  TiramisSubmissionDetailPage,
  TiramisDashboardPage,
  TiramisHealthPage,
  TiramisTrackingPage,
  TiramisFailedSubmissionsPage,
  TiramisRetryablePage,
  PlatformTiramisIntegrationPage,
  VerificationsPage,
  FinancialIntegrationPage,
  FinanceDashboardPage,
  FinanceDirectoryPage,
  GeneralLedgerWorkspace,
  FinanceManualInvoicePage,
  FinanceFoundationPage,
  TrialBalancePage,
  FinanceSetupPage,
  FinanceInvoicesPage,
  FinanceInvoiceDetailPage,
  FinancePaymentsPage,
  FinancePaymentDetailPage,
  FinanceReceiptsPage,
  FinanceReceiptDetailPage,
  FinanceRefundsPage,
  FinanceRefundDetailPage,
  FinanceReconciliationPage,
  FinanceReconciliationDetailPage,
  FinanceCommissionAccrualsPage,
  FinanceCommissionAccrualDetailPage,
  FinanceCommissionPaymentsPage,
  FixedAssetsPage,
  CashBankPage,
  AssignedAuditsPage,
  PlanningPage,
  FinancialReportingPage,
  AccountsReceivablePage,
  AccountsPayablePage,
  FinanceCommissionPaymentDetailPage,
  FinanceJournalsPage,
  FinanceJournalDetailPage,
  FinanceEventMonitoringPage,
  ReinsuranceWorkbenchPage,
  AnalyticsMetricsPage,
  CommunicationsPage,
  CommunicationDetailPage,
  DocumentDetailPage,
  DocumentTemplateDetailPage,
  DocumentTemplatesPage,
  DocumentsPage,
  NotificationPreferencesPage,
  NotificationsPage,
  PublicDocumentVerificationPage,
  PublicSignaturePage,
  SignatureRequestDetailPage,
  SignatureRequestsPage,
  WorkItemDetailPage,
  WorkItemsPage,
  ReportsWorkbenchPage,
  RegulatoryWorkbenchPage,
  AboutPage,
  ContactPage,
  InsurancePage,
  BuyCoverPage,
  MotorInsurancePurchasePage,
  ClaimsPage,
  FaqPage,
} from './route-pages';

export default function App() {
  return (
    <NumberFormatProvider>
      <AuthBootstrap />
      <DocumentTitle>
        <Suspense fallback={<div className="mx-auto max-w-lg p-6"><TableSkeleton columns={1} /></div>}>
        <Routes>
          {/* Guest-only routes */}
          <Route element={<AuthLayout />}>
            <Route element={<GuestRoute />}>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/reset-password" element={<ResetPasswordPage />} />
              <Route path="/verify-email" element={<VerifyEmailPage />} />
              <Route path="/phone-login" element={<PhoneLoginPage />} />
              <Route path="/passwordless" element={<PasswordlessPage />} />
              <Route
                path="/passwordless/complete"
                element={<PasswordlessPage />}
              />
            </Route>

            {/* 2FA (needs tempToken, no full auth) */}
            <Route path="/2fa" element={<TwoFactorPage />} />
          </Route>
          <Route path="/apps/forbidden" element={<ForbiddenPage />} />
          <Route
            path="/documents/verify/:code"
            element={<PublicDocumentVerificationPage />}
          />
          <Route
            path="/signatures/respond/:token"
            element={<PublicSignaturePage />}
          />

          {/* Authenticated routes */}
          <Route element={<ProtectedRoute />}>
            <Route element={<SessionGate />}>
            <Route
              path="/apps/customer"
              element={<PortalShell audience="customer" />}
            >
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route
                path="dashboard"
                element={<PortalDashboardPage audience="customer" />}
              />
              <Route
                path="profile"
                element={<PortalProfilePage audience="customer" />}
              />
              <Route path="buy-cover" element={<PortalBuyCoverPage />} />
              <Route path="check-cover" element={<PortalCoverCheckPage />} />
              <Route path="vehicles" element={<PortalVehiclesPage />} />
              <Route
                path="quotations"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="quotations"
                  />
                }
              />
              <Route
                path="quotations/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="quotations"
                  />
                }
              />
              <Route
                path="policies"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="policies"
                  />
                }
              />
              <Route
                path="policies/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="policies"
                  />
                }
              />
              <Route
                path="invoices"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="invoices"
                  />
                }
              />
              <Route
                path="invoices/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="invoices"
                  />
                }
              />
              <Route
                path="receipts"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="receipts"
                  />
                }
              />
              <Route
                path="claims"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="claims"
                  />
                }
              />
              <Route
                path="claims/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="claims"
                  />
                }
              />
              <Route
                path="complaints"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="complaints"
                  />
                }
              />
              <Route
                path="complaints/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="complaints"
                  />
                }
              />
              <Route
                path="requests"
                element={
                  <PortalBusinessListPage
                    audience="customer"
                    resource="requests"
                  />
                }
              />
              <Route
                path="requests/:id"
                element={
                  <PortalBusinessDetailPage
                    audience="customer"
                    resource="requests"
                  />
                }
              />
              <Route
                path="documents"
                element={<PortalDocumentsPage audience="customer" />}
              />
              <Route
                path="notifications"
                element={<PortalNotificationsPage audience="customer" />}
              />
              <Route
                path="messages"
                element={<PortalMessagesPage audience="customer" />}
              />
              <Route
                path="messages/:id"
                element={<PortalMessageDetailPage audience="customer" />}
              />
              <Route
                path="signatures"
                element={<PortalSignaturesPage audience="customer" />}
              />
              <Route
                path="signatures/:id"
                element={<PortalSignatureDetailPage audience="customer" />}
              />
            </Route>

            <Route
              element={
                <ProtectedRoute
                  anyPermissions={['portal:intermediary-access']}
                />
              }
            >
              <Route
                path="/apps/intermediary"
                element={<PortalShell audience="intermediary" />}
              >
                <Route index element={<Navigate to="dashboard" replace />} />
                <Route
                  path="dashboard"
                  element={<PortalDashboardPage audience="intermediary" />}
                />
                <Route
                  path="profile"
                  element={<PortalProfilePage audience="intermediary" />}
                />
                <Route
                  path="insurer-connections"
                  element={<IntermediaryRelationshipsPage />}
                />
                <Route
                  path="customers"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="customers"
                    />
                  }
                />
                <Route
                  path="customers/new"
                  element={<IntermediaryCustomerFormPage />}
                />
                <Route
                  path="customers/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="customers"
                    />
                  }
                />
                <Route
                  path="customers/:id/edit"
                  element={<IntermediaryCustomerFormPage />}
                />
                <Route
                  path="quotations"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="quotations"
                    />
                  }
                />
                <Route
                  path="quotations/new"
                  element={<IntermediaryQuotationFormPage />}
                />
                <Route
                  path="quotations/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="quotations"
                    />
                  }
                />
                <Route
                  path="quotations/:id/edit"
                  element={<IntermediaryQuotationFormPage />}
                />
                <Route
                  path="policies"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="policies"
                    />
                  }
                />
                <Route
                  path="policies/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="policies"
                    />
                  }
                />
                <Route
                  path="invoices"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="invoices"
                    />
                  }
                />
                <Route
                  path="invoices/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="invoices"
                    />
                  }
                />
                <Route
                  path="receipts"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="receipts"
                    />
                  }
                />
                <Route
                  path="claims"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="claims"
                    />
                  }
                />
                <Route
                  path="claims/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="claims"
                    />
                  }
                />
                <Route
                  path="complaints"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="complaints"
                    />
                  }
                />
                <Route
                  path="complaints/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="complaints"
                    />
                  }
                />
                <Route
                  path="commissions"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="commissions"
                    />
                  }
                />
                <Route
                  path="commission-settlement-report"
                  element={<IntermediarySettlementReportPage />}
                />
                <Route
                  path="requests"
                  element={
                    <PortalBusinessListPage
                      audience="intermediary"
                      resource="requests"
                    />
                  }
                />
                <Route
                  path="requests/:id"
                  element={
                    <PortalBusinessDetailPage
                      audience="intermediary"
                      resource="requests"
                    />
                  }
                />
                <Route
                  path="documents"
                  element={<PortalDocumentsPage audience="intermediary" />}
                />
                <Route
                  path="notifications"
                  element={<PortalNotificationsPage audience="intermediary" />}
                />
                <Route
                  path="messages"
                  element={<PortalMessagesPage audience="intermediary" />}
                />
                <Route
                  path="messages/:id"
                  element={<PortalMessageDetailPage audience="intermediary" />}
                />
                <Route
                  path="signatures"
                  element={<PortalSignaturesPage audience="intermediary" />}
                />
                <Route
                  path="signatures/:id"
                  element={
                    <PortalSignatureDetailPage audience="intermediary" />
                  }
                />
              </Route>
            </Route>

            <Route element={<AppShell />}>
              {import.meta.env.DEV && (
                <Route
                  path="/apps/control-showcase"
                  element={<ControlShowcase />}
                />
              )}
              <Route path="/apps/forbidden" element={<ForbiddenPage />} />
              <Route path="/apps/dashboard" element={<DashboardPage />} />
              <Route path="/apps/dashboard/:tab" element={<DashboardPage />} />

              {renderUnderwriteRoutes()}
              {renderMotorInsuranceRoutes()}
              {renderClaimsRoutes()}

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={[
                      'analytics:metrics:read',
                      'analytics:read',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/analytics/metrics"
                  element={<AnalyticsMetricsPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={['documents:read', 'documents:register']}
                  />
                }
              >
                <Route path="/apps/documents" element={<DocumentsPage />} />
                <Route
                  path="/apps/documents/:id"
                  element={<DocumentDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="document-templates:read" />
                }
              >
                <Route
                  path="/apps/document-templates"
                  element={<DocumentTemplatesPage />}
                />
                <Route
                  path="/apps/document-templates/:id"
                  element={<DocumentTemplateDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="signatures:read" />
                }
              >
                <Route
                  path="/apps/signatures"
                  element={<SignatureRequestsPage />}
                />
                <Route
                  path="/apps/signatures/:id"
                  element={<SignatureRequestDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="notifications:read" />
                }
              >
                <Route
                  path="/apps/notifications"
                  element={<NotificationsPage />}
                />
                <Route
                  path="/apps/notification-preferences"
                  element={<NotificationPreferencesPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="communications:read" />
                }
              >
                <Route
                  path="/apps/communications"
                  element={<CommunicationsPage />}
                />
                <Route
                  path="/apps/communications/:id"
                  element={<CommunicationDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="work-items:read" />
                }
              >
                <Route path="/apps/work-items" element={<WorkItemsPage />} />
                <Route
                  path="/apps/work-items/:id"
                  element={<WorkItemDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={[
                      'portal:request-read',
                      'portal:request-review',
                      'portal:request-complete',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/portal-requests"
                  element={<PortalRequestsReviewPage />}
                />
                <Route
                  path="/apps/portal-requests/:id"
                  element={<PortalRequestReviewDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={[
                      'portal:account-read',
                      'portal:account-invite',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/portal-invitations"
                  element={<PortalInvitationsPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="security-policies:read" />
                }
              >
                <Route
                  path="/apps/security-policy"
                  element={<SecurityPolicyPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={[
                      'reports:definition-read',
                      'reports:run',
                      'reports:job-read',
                      'reports:schedule-read',
                      'reports:definitions:read',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/reports"
                  element={<ReportsWorkbenchPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermissions={[
                      'regulatory:calendar-read',
                      'regulatory:return-read',
                      'regulatory:levy-read',
                      'regulatory-authorities:read',
                      'regulatory-obligations:read',
                      'regulatory-returns:read',
                      'regulatory-levies:read',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/regulatory"
                  element={<RegulatoryWorkbenchPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="users:read"
                    allowedScopes={['company']}
                  />
                }
              >
                <Route path="/apps/users" element={<UsersListPage />} />
                <Route
                  element={
                    <ProtectedRoute
                      requiredPermission="users:create"
                      allowedScopes={['company']}
                    />
                  }
                >
                  <Route path="/apps/users/new" element={<UserFormPage />} />
                </Route>
                <Route
                  element={
                    <ProtectedRoute
                      anyPermissions={USER_EDIT_PERMISSIONS}
                      allowedScopes={['company']}
                    />
                  }
                >
                  <Route
                    path="/apps/users/:id/edit"
                    element={<UserFormPage />}
                  />
                </Route>
                <Route path="/apps/users/:id" element={<UserDetailPage />} />
              </Route>

              {/* Owner-only: manage all companies */}
              <Route
                element={<ProtectedRoute anyRole={['OWNER', 'SUPER_ADMIN']} />}
              >
                <Route path="/apps/companies" element={<CompaniesListPage />} />
                <Route
                  path="/apps/companies/:id"
                  element={<CompanyDetailPage />}
                />
              </Route>

              {/* Company-scoped users: view/edit their own company */}
              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="insurance-partners:read"
                    hideForStandardUser
                  />
                }
              >
                <Route
                  path="/apps/insurance-partners"
                  element={<InsurancePartnersPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="view_company_data"
                    hideForStandardUser
                  />
                }
              >
                <Route path="/apps/my-company" element={<MyCompanyPage />} />
              </Route>

              {/* Branches: accessible to users with branches:read permission */}
              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="branches:read"
                    hideForStandardUser
                  />
                }
              >
                <Route path="/apps/branches" element={<BranchesListPage />} />
                <Route
                  path="/apps/branches/:id"
                  element={<BranchDetailPage />}
                />
                <Route path="/apps/sale-points" element={<SalePointsPage />} />
                <Route
                  path="/apps/company-features"
                  element={<CompanyFeaturesPage />}
                />
              </Route>

              <Route
                element={<ProtectedRoute requiredPermission="audit:read" />}
              >
                <Route path="/apps/audit-logs" element={<AuditLogsPage />} />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="departments:read"
                    hideForStandardUser
                  />
                }
              >
                <Route path="/apps/departments" element={<DepartmentsPage />} />
                <Route
                  path="/apps/departments/:id"
                  element={<DepartmentDetailPage />}
                />
              </Route>

              <Route
                element={<ProtectedRoute requiredPermission="roles:read" />}
              >
                <Route path="/apps/roles" element={<RolesPage />} />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="permissions:read" />
                }
              >
                <Route path="/apps/permissions" element={<PermissionsPage />} />
              </Route>

              <Route path="/apps/devices" element={<DevicesPage />} />
              <Route path="/apps/sessions" element={<SessionsPage />} />
              <Route
                element={<ProtectedRoute anyRole={['OWNER', 'SUPER_ADMIN']} />}
              >
                <Route
                  path="/apps/reference-data"
                  element={<ReferenceDataPage />}
                />
                <Route
                  path="/apps/saas-billing"
                  element={<SaasBillingPage />}
                />
                <Route
                  path="/apps/platform-intelligence"
                  element={<PlatformIntelligencePage />}
                />
              </Route>
              <Route
                element={<ProtectedRoute anyRole={['SUPER_ADMIN', 'OWNER']} />}
              >
                <Route path="/apps/api-clients" element={<ApiClientsPage />} />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    anyRole={['OWNER', 'SUPER_ADMIN']}
                    requiredPermission="platform:tiramis-integration:read"
                  />
                }
              >
                <Route
                  path="/apps/platform/tiramis-integration"
                  element={<PlatformTiramisIntegrationPage />}
                />
              </Route>
              <Route path="/apps/settings/profile" element={<ProfilePage />} />
              <Route
                element={
                  <ProtectedRoute requiredPermission="quotations:approval-policy:manage" />
                }
              >
                <Route
                  path="/apps/settings/quotation-approval"
                  element={<QuotationApprovalPolicyPage />}
                />
              </Route>
              <Route
                path="/apps/settings/number-format"
                element={<NumberFormatSettingsPage />}
              />

              <Route
                element={
                  <ProtectedRoute
                    requiredPermission="endorsements:create"
                    hideForStandardUser
                  />
                }
              >
                <Route
                  path="/apps/endorsement-types"
                  element={<EndorsementTypesPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="complaints:read" />
                }
              >
                <Route path="/apps/complaints" element={<ComplaintsPage />} />
                <Route
                  path="/apps/complaints/:id"
                  element={<ComplaintDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="tiramis-submissions:read" />
                }
              >
                <Route
                  path="/apps/tiramis/submissions"
                  element={<TiramisSubmissionsPage />}
                />
                <Route
                  path="/apps/tiramis/submissions/:id"
                  element={<TiramisSubmissionDetailPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    anyPermission={[
                      'verifications:motor:submit',
                      'verifications:cover-note:submit',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/verifications"
                  element={<VerificationsPage />}
                />
              </Route>

              {/* Product Engine */}
              <Route element={<ProtectedRoute hideForStandardUser />}>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="insurance-categories:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/categories"
                    element={<CategoriesPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="insurance-products:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/products"
                    element={<ProductsPage />}
                  />
                  <Route
                    path="/apps/product-engine/products/:productId"
                    element={<ProductDetailPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="insurance-sub-classes:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/sub-classes"
                    element={<SubClassesPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="insurance-risks:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/risks"
                    element={<RisksPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="rating-factors:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/rating-factors"
                    element={<RatingFactorsPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="pricing.manage_rules" />
                  }
                >
                  <Route
                    path="/apps/product-engine/rating-rules"
                    element={<RatingRulesPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="pricing.manage_rate_books" />
                  }
                >
                  <Route
                    path="/apps/product-engine/rate-books"
                    element={<RateBooksPage />}
                  />
                  <Route
                    path="/apps/product-engine/rate-books/:rateBookId"
                    element={<RateBookDetailPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="product-distribution:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/taxes"
                    element={<TaxesPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="category-access:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/access/categories"
                    element={<CategoryAccessPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="product-access:read" />
                  }
                >
                  <Route
                    path="/apps/product-engine/access/products"
                    element={<ProductAccessPage />}
                  />
                </Route>
                <Route
                  element={
                    <ProtectedRoute requiredPermission="pricing.calculate" />
                  }
                >
                  <Route
                    path="/apps/product-engine/calculator"
                    element={<CalculatorPage />}
                  />
                </Route>
              </Route>

              <Route
                element={
                  <ProtectedRoute
                    allowedScopes={['company']}
                    allPermissions={['finance-foundation:read']}
                  />
                }
              >
                <Route
                  path="/apps/finance/general-ledger"
                  element={<GeneralLedgerWorkspace />}
                />
                <Route
                  path="/apps/finance/trial-balance"
                  element={<TrialBalancePage />}
                />
                <Route
                  path="/apps/finance/foundation"
                  element={<FinanceFoundationPage />}
                />
                <Route
                  path="/apps/finance/setup"
                  element={<FinanceSetupPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    allowedScopes={['company']}
                    anyPermission={[
                      'finance:dashboard',
                      'finance-foundation:read',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/finance/dashboard"
                  element={<FinanceDashboardPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    allowedScopes={['company']}
                    requiredPermission="finance-foundation:read"
                  />
                }
              >
                <Route
                  path="/apps/finance/integrations"
                  element={<FinancialIntegrationPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    anyPermission={financeDirectory.anyPermission}
                  />
                }
              >
                <Route
                  path="/apps/finance"
                  element={<FinanceDirectoryPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    allowedScopes={['company']}
                    requiredPermission="invoices:create-manual"
                  />
                }
              >
                <Route
                  path="/apps/finance/invoices/new"
                  element={<FinanceManualInvoicePage />}
                />
              </Route>
              <Route
                element={<ProtectedRoute requiredPermission="invoices:read" />}
              >
                <Route
                  path="/apps/finance/invoices"
                  element={<FinanceInvoicesPage />}
                />
                <Route
                  path="/apps/finance/invoices/:id"
                  element={<FinanceInvoiceDetailPage />}
                />
              </Route>
              <Route
                element={<ProtectedRoute requiredPermission="payments:read" />}
              >
                <Route
                  path="/apps/finance/payments"
                  element={<FinancePaymentsPage />}
                />
                <Route
                  path="/apps/finance/payments/:id"
                  element={<FinancePaymentDetailPage />}
                />
              </Route>
              <Route
                element={<ProtectedRoute requiredPermission="receipts:read" />}
              >
                <Route
                  path="/apps/finance/receipts"
                  element={<FinanceReceiptsPage />}
                />
                <Route
                  path="/apps/finance/receipts/:id"
                  element={<FinanceReceiptDetailPage />}
                />
              </Route>
              <Route
                element={<ProtectedRoute requiredPermission="refunds:read" />}
              >
                <Route
                  path="/apps/finance/refunds"
                  element={<FinanceRefundsPage />}
                />
                <Route
                  path="/apps/finance/refunds/:id"
                  element={<FinanceRefundDetailPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="reconciliation:read" />
                }
              >
                <Route
                  path="/apps/finance/reconciliation"
                  element={<FinanceReconciliationPage />}
                />
                <Route
                  path="/apps/finance/reconciliation/:id"
                  element={<FinanceReconciliationDetailPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="finance-foundation:read" />
                }
              >
                <Route
                  path="/apps/finance/fixed-assets"
                  element={<FixedAssetsPage />}
                />
                <Route
                  path="/apps/finance/insurance-accounting"
                  element={<CyclePage area="insurance" />}
                />
                <Route
                  path="/apps/finance/tax-and-statutory"
                  element={<CyclePage area="statutory" />}
                />
                <Route
                  path="/apps/finance/period-closing"
                  element={<CyclePage area="closing" />}
                />
                <Route
                  path="/apps/finance/budgeting"
                  element={<PlanningPage />}
                />
                <Route
                  path="/apps/finance/audit-engagements"
                  element={<AssignedAuditsPage />}
                />
                <Route
                  path="/apps/finance/assurance"
                  element={<PlanningPage assurance />}
                />
                <Route
                  path="/apps/finance/financial-reporting"
                  element={<FinancialReportingPage />}
                />
                <Route
                  path="/apps/finance/cash-bank"
                  element={<CashBankPage />}
                />
                <Route
                  path="/apps/finance/receivables"
                  element={<AccountsReceivablePage />}
                />
                <Route
                  path="/apps/finance/payables"
                  element={<AccountsPayablePage />}
                />
              </Route>
              <Route
                path="/apps/finance/my-expenses"
                element={<AccountsPayablePage employee />}
              />
              <Route
                element={
                  <ProtectedRoute requiredPermission="commissions:read" />
                }
              >
                <Route
                  path="/apps/finance/commission-accruals"
                  element={<FinanceCommissionAccrualsPage />}
                />
                <Route
                  path="/apps/finance/commission-accruals/:id"
                  element={<FinanceCommissionAccrualDetailPage />}
                />
                <Route
                  path="/apps/finance/commission-payments"
                  element={<FinanceCommissionPaymentsPage />}
                />
                <Route
                  path="/apps/finance/commission-payments/:id"
                  element={<FinanceCommissionPaymentDetailPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="finance-journals:read" />
                }
              >
                <Route
                  path="/apps/finance/journals"
                  element={<FinanceJournalsPage />}
                />
                <Route
                  path="/apps/finance/journals/:id"
                  element={<FinanceJournalDetailPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="finance-events:read" />
                }
              >
                <Route
                  path="/apps/finance/events"
                  element={<FinanceEventMonitoringPage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute requiredPermission="reinsurance:read" />
                }
              >
                <Route
                  path="/apps/reinsurance"
                  element={<ReinsuranceWorkbenchPage />}
                />
              </Route>

              <Route
                element={
                  <ProtectedRoute requiredPermission="tiramis.monitoring.view" />
                }
              >
                <Route
                  path="/apps/tiramis/dashboard"
                  element={<TiramisDashboardPage />}
                />
                <Route
                  path="/apps/tiramis/health"
                  element={<TiramisHealthPage />}
                />
                <Route
                  path="/apps/tiramis/failed"
                  element={<TiramisFailedSubmissionsPage />}
                />
                <Route
                  path="/apps/tiramis/retryable"
                  element={<TiramisRetryablePage />}
                />
              </Route>
              <Route
                element={
                  <ProtectedRoute
                    anyPermission={[
                      'tiramis.tracking.view',
                      'verifications:motor:submit',
                      'verifications:cover-note:submit',
                    ]}
                  />
                }
              >
                <Route
                  path="/apps/tiramis/tracking"
                  element={<TiramisTrackingPage />}
                />
              </Route>
            </Route>
            </Route>
          </Route>

          {/* Public website */}
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/claim-help" element={<ClaimsPage />} />
          <Route path="/faq" element={<FaqPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/contact" element={<ContactPage />} />
          <Route path="/insurance" element={<InsurancePage />} />
          <Route path="/buy-cover" element={<BuyCoverPage />} />
          <Route
            path="/buy-insurance"
            element={<Navigate to="/buy-cover" replace />}
          />
          <Route
            path="/motor-insurance"
            element={<MotorInsurancePurchasePage />}
          />
          {/* Default redirects */}
          <Route path="*" element={<DefaultLandingPage />} />
        </Routes>
        </Suspense>
      </DocumentTitle>
    </NumberFormatProvider>
  );
}
