import { z } from 'zod';
import { apiClient } from '@/modules/shared/api/client';
import type { FoundationScope } from '../foundation/api';

export const SETUP_PATH = '/apps/finance/setup';
export const SETUP_PREPARE = 'finance-setup:prepare';
export const SETUP_REVIEW = 'finance-setup:review';
export const CONFIG_PREPARE = 'finance-config:prepare';
export const CONFIG_REVIEW = 'finance-config:review';
export const POLICY_PREPARE = 'finance-policy:prepare';
export const POLICY_DECIDE = 'finance-policy:decide';
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const step = z.string().regex(/^G04-(0[1-9]|10)$/);
const summary = z.object({
  id: z.string().uuid(),
  step,
  version: z.number().int().positive(),
  subjectHash: hash,
  state: z.enum(['DRAFT', 'SUBMITTED', 'REVIEWED_INACTIVE', 'REJECTED']),
  makerSubjectId: z.string().uuid(),
  makerNaturalPersonId: z.string().uuid(),
});
const configuration = z.object({
  id: z.string().uuid(),
  kind: z.string(),
  configuration_key: z.string(),
  version: z.number().int(),
  release_hash: hash,
  state: z.string(),
  effective_from: z.string(),
  effective_to: z.string().nullable(),
});
const overview = z.object({
  scope: z.object({
    tenantId: z.string().uuid(),
    legalEntityId: z.string().uuid(),
    bookId: z.string().uuid(),
  }),
  viewerIdentity: z.object({
    subjectId: z.string().uuid(),
    naturalPersonId: z.string().uuid(),
    singleUserReview: z.boolean().optional(),
    hasSetupPreparerAppointment: z.boolean().optional(),
    hasSetupReviewerAppointment: z.boolean().optional(),
  }),
  inventory: z.object({
    reportingEntity: z
      .object({
        id: z.string().uuid(),
        entity_code: z.string(),
        legal_name: z.string(),
      })
      .optional(),
    departments: z
      .array(
        z.object({ id: z.string().uuid(), code: z.string(), name: z.string() }),
      )
      .optional(),
    tanzaniaSource: z
      .object({
        profile: z.record(z.string(), z.string().nullable()).nullable(),
        address: z.record(z.string(), z.unknown()).nullable(),
        mainlandVrn: z.string().nullable(),
      })
      .nullable()
      .optional(),
    legalIdentifiers: z
      .object({
        regulator: z.string().nullable(),
        licenceNumber: z.string().nullable(),
        taxIdentifier: z.string().nullable(),
        registrationNumber: z.string().nullable(),
        licenceStatus: z.string().nullable(),
        issuedOn: z.string().nullable(),
        expiresOn: z.string().nullable(),
      })
      .optional(),
    company: z
      .object({
        id: z.string().uuid(),
        name: z.string(),
        tira_license_number: z.string().nullable(),
        tin: z.string().nullable(),
        brela_registration_number: z.string().nullable(),
        default_currency: z.string(),
      })
      .passthrough(),
    products: z.array(
      z
        .object({
          id: z.string().uuid(),
          product_code: z.string(),
          product_name: z.string(),
          is_active: z.boolean(),
          lifecycle_status: z.string(),
          current_version_id: z.string().uuid().nullable(),
        })
        .passthrough(),
    ),
    productCategories: z
      .array(
        z.object({
          product_id: z.string().uuid(),
          category_id: z.string().uuid().nullable(),
          category_name: z.string().nullable(),
        }),
      )
      .optional(),
    people: z.array(
      z
        .object({
          binding_id: z.string().uuid(),
          subject_id: z.string().uuid(),
          natural_person_id: z.string().uuid(),
          first_name: z.string(),
          last_name: z.string(),
          user_status: z.string(),
          membership_status: z.string(),
        })
        .passthrough(),
    ),
    documents: z.array(
      z.object({
        id: z.string().uuid(),
        title: z.string().nullable(),
        status: z.string(),
        version_id: z.string().uuid(),
        version_number: z.number().int(),
        sha256_hash: hash,
        version_status: z.string(),
      }),
    ),
    configurations: z.array(configuration),
    policies: z.array(
      z.object({
        id: z.string().uuid(),
        policy_code: z.string(),
        version: z.number().int(),
        definition_hash: hash,
        profile: z.string().optional(),
        state: z.string(),
        definition: z
          .object({ treatment: z.string() })
          .passthrough()
          .optional(),
      }),
    ),
    sourceMaps: z.array(
      z
        .object({
          id: z.string().uuid(),
          source_system: z.string(),
          source_company_id: z.string(),
          legal_role: z.string(),
          mapping_version: z.number().int(),
          hash,
        })
        .passthrough(),
    ),
    accounts: z.array(
      z
        .object({
          id: z.string().uuid(),
          account_code: z.string(),
          account_name: z.string(),
          account_type: z.string(),
          is_active: z.boolean().optional(),
          is_control_account: z.boolean().optional(),
        })
        .passthrough(),
    ),
    taxRules: z.array(
      z
        .object({
          id: z.string().uuid(),
          tax_name: z.string(),
          tax_code: z.string(),
          source: z.enum(['LEGACY_TAXES', 'PRODUCT_TAX_RULES']).optional(),
          is_active: z.boolean().optional(),
          status: z.string().optional(),
        })
        .passthrough(),
    ),
    book: z.object({
      id: z.string().uuid(),
      book_code: z.string(),
      state: z.string(),
      business_profile: z.string(),
      jurisdiction_code: z.string(),
    }),
  }),
  steps: z
    .array(
      z.object({
        id: step,
        title: z.string(),
        latest: summary.nullable(),
        issues: z.array(z.string()),
        complete: z.boolean(),
      }),
    )
    .length(10),
  catalog: z.object({
    policies: z
      .array(
        z
          .object({
            id: z.string(),
            module: z.string(),
            name: z.string(),
            proposedTreatment: z.string(),
          })
          .passthrough(),
      )
      .length(70),
    decisions: z
      .array(
        z
          .object({
            id: z.string(),
            name: z.string(),
            proposedDecision: z.string(),
          })
          .passthrough(),
      )
      .length(126),
  }),
  configurationKinds: z.array(z.string()).length(13),
  complete: z.boolean(),
  appointments: z
    .array(
      z.object({
        bindingId: z.string().uuid(),
        reference: z.string(),
        permission: z.enum(['PREPARE_CONFIG', 'REVIEW_CONFIG']),
      }),
    )
    .optional(),
  bookRole: z.unknown().optional(),
  suggestedSetupPeriod: z
    .object({
      effectiveFrom: z.string(),
      effectiveTo: z.string().nullable(),
    })
    .optional(),
  journalApprovalRoles: z
    .array(z.object({ code: z.string(), name: z.string() }))
    .optional(),
  functionalCurrency: z.unknown().optional(),
  accountingBasis: z.unknown().optional(),
  operating: z
    .object({
      issues: z.record(z.string(), z.array(z.string())).optional(),
      readiness: z
        .record(
          z.string(),
          z.discriminatedUnion('state', [
            z.object({ state: z.literal('READY') }),
            z.object({
              state: z.literal('ACTION_REQUIRED'),
              instruction: z.string(),
              action: z
                .enum([
                  'RELEASE',
                  'SOURCE_POSTING',
                  'POSTING_RULES',
                  'CASH_ACCOUNTS',
                  'MEASUREMENT',
                  'FISCAL_CONNECTION',
                ])
                .optional(),
            }),
            z.object({
              state: z.literal('NOT_APPLICABLE'),
              instruction: z.string(),
            }),
          ]),
        )
        .optional(),
      deployment: z
        .object({
          action: z.enum(['ENABLE', 'DISABLE']),
          releaseId: z.string().uuid(),
        })
        .nullable()
        .optional(),
      activation: z
        .object({
          id: z.string().uuid(),
          bookRole: z.enum(['PRIMARY', 'SECONDARY']),
          setupId: z.string().uuid(),
          releaseId: z.string().uuid(),
          startsOn: z.string(),
          endsBefore: z.string(),
          current: z.boolean(),
        })
        .nullable(),
      approvedReleases: z.array(
        z.object({
          id: z.string().uuid(),
          hash,
          version: z.number(),
          startsOn: z.string(),
          endsBefore: z.string(),
        }),
      ),
    })
    .optional(),
  completionMeaning: z.enum([
    'INACTIVE_SETUP_REVIEW_ONLY',
    'DEMONSTRATION_ONLY',
  ]),
  financialEffects: z.literal(0),
  activationAuthorized: z.literal(false),
});
export type SetupOverview = z.infer<typeof overview>;
export type SetupSummary = z.infer<typeof summary>;
export type SetupEvidence = {
  id: string;
  documentId: string;
  hash: string;
  purpose: string;
};
export type SetupInput = {
  purpose: 'COMPANY_SETUP' | 'DEMONSTRATION';
  step: string;
  version: number;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  answers: Record<string, unknown>;
  dependencies: { id: string; hash: string }[];
  evidence: SetupEvidence[];
};
export type SetupDetail = {
  id: string;
  subject_hash: string;
  state: SetupSummary['state'];
  subject: { input: SetupInput; sourceHash: string };
  events: { id: string; action: string; reason: string; created_at: string }[];
};
const base = '/tenant/finance/setup';
const standardActive = z.object({
  id: z.string().uuid(),
  startsOn: z.string(),
  endsBefore: z.string(),
});
const standardBookInput = z.object({
  cutoverDate: z.string().optional(),
  yearEndMonth: z.number().int().min(1).max(12),
  branchId: z.string().uuid(),
  legalDocuments: z.record(z.string(), z.string().uuid()).optional(),
  approvalDocument: z.string().uuid().optional(),
  openingDocument: z.string().uuid().optional(),
  opening: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('ZERO'), reason: z.string() }),
    z.object({
      mode: z.literal('BALANCES'),
      balances: z.array(
        z.object({ accountCode: z.string(), signedBalance: z.string() }),
      ),
    }),
  ]),
});
const standardPackage = z.object({ id: z.string().uuid(), confirmHash: hash });
const standardSetup = z.object({
  available: z.boolean(),
  reason: z.string().optional(),
  today: z.string().optional(),
  defaultYearEndMonth: z.number().int().min(1).max(12).optional(),
  legalPurposes: z.array(z.string()).default([]),
  companyIssues: z.array(z.string()).default([]),
  branches: z
    .array(
      z.object({ id: z.string().uuid(), code: z.string(), name: z.string() }),
    )
    .default([]),
  accounts: z
    .array(
      z.object({
        code: z.string(),
        name: z.string(),
        type: z.string(),
        role: z.string(),
      }),
    )
    .default([]),
  authorization: z
    .object({ reference: z.string(), role: z.string(), maximum: z.string() })
    .optional(),
  standardActive: standardActive.nullish(),
  canPrepare: z.boolean().default(true),
  canReview: z.boolean().default(false),
  selfReview: z.boolean().default(true),
  submitted: standardPackage.extend({ input: standardBookInput }).nullish(),
});
const standardCheck = z.object({
  issues: z.array(z.string()),
  confirmHash: hash.optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  products: z
    .array(z.object({ code: z.string(), name: z.string() }))
    .optional(),
  policies: z
    .array(z.object({ title: z.string(), treatment: z.string() }))
    .optional(),
});
export type StandardSetup = z.infer<typeof standardSetup>;
export type StandardBookInput = z.infer<typeof standardBookInput>;
const scopeParams = (s: FoundationScope) => ({
  legalEntityId: s.legalEntityId,
  bookId: s.bookId,
});
function sameScope(a: SetupOverview['scope'], s: FoundationScope) {
  return (
    a.tenantId === s.tenantId &&
    a.legalEntityId === s.legalEntityId &&
    a.bookId === s.bookId
  );
}
export const setupApi = {
  async standard(scope: FoundationScope, signal?: AbortSignal) {
    const { data } = await apiClient.get(base + '/standard', {
      params: scopeParams(scope),
      signal,
    });
    return standardSetup.parse(data);
  },
  async checkStandard(scope: FoundationScope, input: StandardBookInput) {
    const { data } = await apiClient.post(base + '/standard/check', {
      scope: scopeParams(scope),
      input,
    });
    return standardCheck.parse(data);
  },
  async activateStandard(
    scope: FoundationScope,
    input: StandardBookInput,
    confirmHash: string,
  ) {
    const { data } = await apiClient.post(base + '/standard/activate', {
      scope: scopeParams(scope),
      input,
      confirmHash,
    });
    return standardActive
      .extend({ deployment: z.literal('MANUAL') })
      .parse(data);
  },
  async submitStandardPackage(
    scope: FoundationScope,
    input: StandardBookInput,
    confirmHash: string,
  ) {
    const { data } = await apiClient.post(base + '/standard/packages', {
      scope: scopeParams(scope),
      input,
      confirmHash,
    });
    return standardPackage.parse(data);
  },
  async approveStandardPackage(
    scope: FoundationScope,
    submitted: z.infer<typeof standardPackage>,
  ) {
    const { data } = await apiClient.post(
      base +
        '/standard/packages/' +
        encodeURIComponent(submitted.id) +
        '/approve',
      {
        scope: scopeParams(scope),
        confirmHash: submitted.confirmHash,
      },
    );
    return standardActive
      .extend({ deployment: z.literal('MANUAL') })
      .parse(data);
  },
  async preview(scope: FoundationScope, input: SetupInput) {
    const { data } = await apiClient.post(base + '/preview', {
      scope: scopeParams(scope),
      input,
    });
    return z.object({ issues: z.array(z.string()) }).parse(data).issues;
  },
  alignLegalName(scope: FoundationScope, expectedName: string) {
    return apiClient.patch(base + '/legal-name', {
      scope: scopeParams(scope),
      expectedName,
    });
  },
  activateBook(
    scope: FoundationScope,
    setup: SetupSummary,
    release: { id: string; hash: string },
    reason: string,
  ) {
    return apiClient.post(base + '/operating/activate', {
      scope: scopeParams(scope),
      setupId: setup.id,
      setupHash: setup.subjectHash,
      releaseId: release.id,
      releaseHash: release.hash,
      reason,
    });
  },
  withdrawBook(scope: FoundationScope, id: string, reason: string) {
    return apiClient.post(base + '/operating/' + id + '/withdraw', {
      scope: scopeParams(scope),
      reason,
    });
  },
  async historicalJournalArchive(scope: FoundationScope, signal?: AbortSignal) {
    const { data } = await apiClient.get(
      base + '/operating/historical-journals',
      {
        params: scopeParams(scope),
        signal,
      },
    );
    return z
      .object({
        opening: z.object({ id: z.string().uuid(), hash, date: z.iso.date() }),
        archived: z.number().int().nonnegative(),
        remaining: z.number().int().nonnegative(),
        requiresReview: z.number().int().nonnegative(),
      })
      .nullable()
      .parse(data);
  },
  async archiveHistoricalJournals(
    scope: FoundationScope,
    opening: { id: string; hash: string },
    reason: string,
  ) {
    const { data } = await apiClient.post(
      base + '/operating/historical-journals',
      {
        scope: scopeParams(scope),
        openingId: opening.id,
        openingHash: opening.hash,
        reason,
      },
    );
    return z
      .object({
        archivedThisBatch: z.number().int().nonnegative(),
        remaining: z.number().int().nonnegative(),
      })
      .parse(data);
  },
  async allocationPreviews(s: FoundationScope, signal?: AbortSignal) {
    const { data } = await apiClient.get(`${base}/allocation-previews`, {
      params: scopeParams(s),
      signal,
    });
    const parsed = z
      .object({
        postingAuthorized: z.literal(false),
        previews: z.array(
          z
            .object({
              id: z.string().uuid(),
              subject_hash: hash,
              occurrence_date: z.string(),
              review_id: z.string().uuid().nullable(),
              payload: z
                .object({
                  tenantId: z.string().uuid(),
                  legalEntityId: z.string().uuid(),
                  bookId: z.string().uuid(),
                  postingAuthorized: z.literal(false),
                  amountMinor: z.string(),
                  currency: z.string(),
                  decimalScale: z.number().int(),
                  lines: z.array(
                    z.object({
                      branch: z.string(),
                      role: z.string(),
                      debitMinor: z.string(),
                      creditMinor: z.string(),
                    }),
                  ),
                })
                .passthrough(),
            })
            .passthrough(),
        ),
      })
      .parse(data);
    if (
      parsed.previews.some(
        (p) =>
          p.payload.tenantId !== s.tenantId ||
          p.payload.legalEntityId !== s.legalEntityId ||
          p.payload.bookId !== s.bookId,
      )
    )
      throw new Error('Allocation preview does not match the selected book.');
    return parsed.previews;
  },
  async reviewAllocationPreview(
    s: FoundationScope,
    id: string,
    subjectHash: string,
    reason: string,
  ) {
    return (
      await apiClient.post(
        `${base}/allocation-previews/${encodeURIComponent(id)}/review`,
        { scope: scopeParams(s), subjectHash, reason },
      )
    ).data;
  },
  async evidence(s: FoundationScope, e: SetupEvidence) {
    return apiClient.get<Blob>(`${base}/evidence/${encodeURIComponent(e.id)}`, {
      params: {
        ...scopeParams(s),
        documentId: e.documentId,
        subjectHash: e.hash,
      },
      responseType: 'blob',
    });
  },
  async overview(s: FoundationScope, signal?: AbortSignal) {
    const { data } = await apiClient.get(base, {
      params: scopeParams(s),
      signal,
    });
    const result = overview.parse(data);
    if (!sameScope(result.scope, s))
      throw new Error('Setup does not match the selected accounting book.');
    return result;
  },
  async detail(
    s: FoundationScope,
    row: SetupSummary,
    signal?: AbortSignal,
  ): Promise<SetupDetail> {
    const { data } = await apiClient.get(
      `${base}/versions/${encodeURIComponent(row.id)}`,
      { params: { ...scopeParams(s), subjectHash: row.subjectHash }, signal },
    );
    const result = z
      .object({
        id: z.string().uuid(),
        subject_hash: hash,
        state: summary.shape.state,
        subject: z
          .object({
            scope: overview.shape.scope,
            input: z.unknown(),
            sourceHash: hash,
          })
          .passthrough(),
        events: z.array(
          z.object({
            id: z.string().uuid(),
            action: z.string(),
            reason: z.string(),
            created_at: z.string(),
          }),
        ),
      })
      .passthrough()
      .parse(data);
    if (
      result.id !== row.id ||
      result.subject_hash !== row.subjectHash ||
      !sameScope(result.subject.scope, s)
    )
      throw new Error('The setup version or accounting book changed.');
    return result as unknown as SetupDetail;
  },
  async create(
    s: FoundationScope,
    input: SetupInput,
    reason: string,
    submitReason?: string,
  ) {
    return (
      await apiClient.post(`${base}/versions`, {
        scope: scopeParams(s),
        input,
        reason,
        submitReason,
      })
    ).data;
  },
  async decide(
    s: FoundationScope,
    row: SetupSummary,
    action: 'SUBMIT' | 'REVIEW_INACTIVE' | 'REJECT',
    reason: string,
  ) {
    return (
      await apiClient.post(
        `${base}/versions/${encodeURIComponent(row.id)}/${action === 'SUBMIT' ? 'submit' : 'review'}`,
        {
          scope: scopeParams(s),
          subjectHash: row.subjectHash,
          ...(action === 'SUBMIT' ? {} : { decision: action }),
          reason,
        },
      )
    ).data;
  },
  async createConfiguration(
    s: FoundationScope,
    input: unknown,
    reason: string,
  ) {
    return (
      await apiClient.post(`${base}/configurations`, {
        scope: scopeParams(s),
        input,
        reason,
      })
    ).data;
  },
  async prepareInsurerPremiumPosting(
    scope: FoundationScope,
    previous?: SetupOverview['inventory']['configurations'][number],
    includePaaLedger = false,
  ) {
    const { data } = await apiClient.post(
      `${base}/configurations/insurer-premium-template`,
      {
        scope: scopeParams(scope),
        ...(previous && {
          previous: { id: previous.id, hash: previous.release_hash },
        }),
        ...(includePaaLedger && { includePaaLedger }),
      },
    );
    return z.object({ id: z.string().uuid(), release_hash: hash }).parse(data);
  },
  async prepareInsurerControls(
    scope: FoundationScope,
    input: {
      section: 'dimensions' | 'controls' | 'routing';
      reason: string;
      taxCatalogue?: string;
      taxIds?: string[];
      role?: string;
      reviewers?: number;
    },
  ) {
    const { data } = await apiClient.post(
      `${base}/configurations/insurer-controls`,
      {
        scope: scopeParams(scope),
        ...input,
      },
    );
    return z
      .array(z.object({ id: z.string().uuid(), release_hash: hash }))
      .parse(data);
  },
  async decideSetupControls(
    scope: FoundationScope,
    rows: SetupOverview['inventory']['configurations'],
    action: 'SUBMIT' | 'REVIEW_INACTIVE',
    reason: string,
  ) {
    return (
      await apiClient.post(`${base}/configurations/setup-decisions`, {
        scope: scopeParams(scope),
        items: rows.map((row) => ({ id: row.id, hash: row.release_hash })),
        action,
        reason,
      })
    ).data;
  },
  async configuration(
    s: FoundationScope,
    row: SetupOverview['inventory']['configurations'][number],
    signal?: AbortSignal,
  ) {
    const { data } = await apiClient.get(
      `${base}/configurations/${encodeURIComponent(row.id)}`,
      { params: { ...scopeParams(s), subjectHash: row.release_hash }, signal },
    );
    const value = z
      .object({
        id: z.string().uuid(),
        tenant_id: z.string().uuid(),
        legal_entity_id: z.string().uuid(),
        book_id: z.string().uuid(),
        release_hash: hash,
        payload: z.record(z.string(), z.unknown()),
        events: z.array(z.unknown()),
      })
      .passthrough()
      .parse(data);
    if (
      value.id !== row.id ||
      value.release_hash !== row.release_hash ||
      value.tenant_id !== s.tenantId ||
      value.legal_entity_id !== s.legalEntityId ||
      value.book_id !== s.bookId
    )
      throw new Error(
        'Configuration does not match the selected book and version.',
      );
    return value;
  },
  async decideConfiguration(
    s: FoundationScope,
    row: SetupOverview['inventory']['configurations'][number],
    action: 'SUBMIT' | 'REVIEW_INACTIVE' | 'REJECT',
    reason: string,
  ) {
    return (
      await apiClient.post(
        `${base}/configurations/${encodeURIComponent(row.id)}/${action === 'SUBMIT' ? 'submit' : 'review'}`,
        {
          scope: scopeParams(s),
          subjectHash: row.release_hash,
          ...(action === 'SUBMIT' ? {} : { decision: action }),
          reason,
        },
      )
    ).data;
  },
  async createSource(s: FoundationScope, input: unknown, reason: string) {
    return (
      await apiClient.post(`${base}/source-maps`, {
        scope: scopeParams(s),
        input,
        reason,
      })
    ).data;
  },
  async sourceRead(
    s: FoundationScope,
    id: string,
    subjectHash: string,
    reason: string,
  ) {
    return (
      await apiClient.post(
        `${base}/source-maps/${encodeURIComponent(id)}/read-mandate`,
        { scope: scopeParams(s), subjectHash, reason },
      )
    ).data;
  },
  async createPolicy(s: FoundationScope, definition: unknown) {
    return (
      await apiClient.post(`${base}/policies`, {
        scope: scopeParams(s),
        definition,
      })
    ).data;
  },
  async premiumLedgerPlan(s: FoundationScope, signal?: AbortSignal) {
    const { data } = await apiClient.get(`${base}/premium-ledger-plan`, {
      params: scopeParams(s),
      signal,
    });
    const plan = z
      .object({
        scope: overview.shape.scope,
        businessProfile: z.string(),
        context: z
          .object({
            version: z.number().int().positive(),
            effectiveFrom: z.string(),
            effectiveTo: z.string().nullable(),
            functionalCurrency: z.string(),
            presentationCurrencies: z.array(z.string()),
          })
          .passthrough(),
        contextHash: hash,
        required: z.array(z.string()),
        policies: z.array(
          z.object({ id: z.string().uuid(), hash, code: z.string() }),
        ),
      })
      .parse(data);
    if (
      plan.scope.tenantId !== s.tenantId ||
      plan.scope.legalEntityId !== s.legalEntityId ||
      plan.scope.bookId !== s.bookId
    )
      throw new Error(
        'The reviewed ledger plan belongs to another accounting book.',
      );
    return plan;
  },
  async policy(
    s: FoundationScope,
    row: SetupOverview['inventory']['policies'][number],
    signal?: AbortSignal,
  ) {
    const { data } = await apiClient.get(
      `${base}/policies/${encodeURIComponent(row.id)}`,
      {
        params: { ...scopeParams(s), subjectHash: row.definition_hash },
        signal,
      },
    );
    const value = z
      .object({
        scope: overview.shape.scope,
        policy: z.object({
          id: z.string().uuid(),
          definitionHash: hash,
          definition: z.record(z.string(), z.unknown()),
          state: z.string(),
          events: z.array(z.unknown()),
          financialEffects: z.literal(0),
        }),
      })
      .parse(data);
    if (
      !sameScope(value.scope, s) ||
      value.policy.id !== row.id ||
      value.policy.definitionHash !== row.definition_hash
    )
      throw new Error(
        'Policy does not match the exact company book and version.',
      );
    return value.policy;
  },
  async decidePolicy(
    s: FoundationScope,
    row: SetupOverview['inventory']['policies'][number],
    action: 'CONFIGURE' | 'VALIDATE' | 'APPROVE' | 'NOT_APPLICABLE',
    reason: string,
  ) {
    return (
      await apiClient.post(
        `${base}/policies/${encodeURIComponent(row.id)}/${action === 'CONFIGURE' ? 'configure' : 'inactive-decisions'}`,
        {
          scope: scopeParams(s),
          subjectHash: row.definition_hash,
          ...(action === 'CONFIGURE' ? {} : { action }),
          reason,
        },
      )
    ).data;
  },
};
