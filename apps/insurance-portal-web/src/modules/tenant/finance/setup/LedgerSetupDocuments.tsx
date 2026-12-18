import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  INSURER_PREMIUM_POSTING_TEMPLATE,
  insurerPremiumPostingComponents,
} from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { apiClient } from '@/modules/shared/api/client';
import {
  documentKinds,
  foundationReadApi,
  type FoundationDocumentKind,
  type FoundationScope,
} from '../foundation/api';
import { setupApi, type SetupOverview, type SetupSummary } from './api';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { EvidenceUpload } from './EvidenceUpload';
import { GuidedLedgerDraft, LedgerEvidencePicker } from './GuidedLedgerDraft';
import { acceptanceChecks, availableEvidence } from './guidedSetup';
import { WizardFormSection } from './SetupWizard';
import { usePremiumLedgerPlan } from './use-premium-ledger-plan';
import { ExchangeRateDraft } from './ExchangeRateDraft';
import { getApiErrorMessage } from '@/lib/api-error';

const paths: Record<FoundationDocumentKind, string> = {
  CURRENCY_CONTEXT: 'currency-contexts',
  EXCHANGE_RATE: 'exchange-rates',
  OPENING: 'openings',
  B45_ACCEPTANCE: 'acceptances',
  RELEASE: 'releases',
};
function template(kind: FoundationDocumentKind, company: string) {
  const context = { contextId: '', contextHash: '' },
    opening = { openingId: '', openingHash: '' };
  const inputs = {
    CURRENCY_CONTEXT: {
      schema: 'FINANCE_CURRENCY_CONTEXT_V1',
      version: 1,
      sourceCompanyId: company,
      basis: '',
      functionalCurrency: '',
      presentationCurrencies: [],
      currencyScales: {},
      effectiveFrom: '',
      effectiveTo: null,
      rateSources: [],
      maxRateAgeDays: null,
      roundingMode: '',
      chartReleaseId: '',
      chartReleaseHash: '',
      policyPins: [],
      unresolvedDecisions: [],
      allowedComponents: [
        {
          origin: '',
          component: '',
          owner: 'FINANCE',
          policyCode: '',
          effect: '',
          sourceEventType: null,
          factKind: null,
          debitRoles: [],
          creditRoles: [],
          sourceMapping: null,
        },
      ],
      assessmentReference: '',
      assessmentEvidenceHash: '',
    },
    EXCHANGE_RATE: {
      ...context,
      transactionCurrency: '',
      rate: '',
      rateDate: '',
      validTo: '',
      source: '',
      sourceReference: '',
      evidenceHash: '',
    },
    OPENING: {
      ...context,
      mode: 'LIVE',
      date: '',
      balances: [{ accountCode: '', signedBalance: '' }],
      sourceReference: '',
      sourceEvidenceHash: '',
      explicitZeroReason: null,
    },
    B45_ACCEPTANCE: {
      ...context,
      ...opening,
      from: '',
      to: '',
      checks: Object.keys(acceptanceChecks).map((code) => ({
        code,
        evidenceHash: '',
        reference: '',
      })),
      compatibilityEvidenceHash: '',
      historicalProtectionHash: '',
      scopeReference: '',
    },
    RELEASE: {
      ...context,
      ...opening,
      acceptanceId: '',
      acceptanceHash: '',
      activeFrom: '',
      activeTo: '',
      sourceReconciliationHash: '',
      historicalProtectionHash: '',
      authorityReference: '',
    },
  };
  return JSON.stringify(inputs[kind], null, 2);
}

export function LedgerSetupDocuments({
  scope,
  permissions,
  overview,
  busy,
  run,
  identity,
  kinds,
  title = 'Ledger evidence and release decisions',
  initialKind = 'CURRENCY_CONTEXT',
  guided = false,
  suggestedStart,
  embedded = false,
  mode,
  workspace = false,
}: {
  scope: FoundationScope;
  permissions: string[];
  overview: SetupOverview;
  busy: boolean;
  run: (work: () => Promise<unknown>) => void;
  identity: string[];
  kinds?: FoundationDocumentKind[];
  title?: string;
  initialKind?: FoundationDocumentKind;
  guided?: boolean;
  suggestedStart?: string;
  /** Render as progressive wizard sections instead of a collapsible panel. */
  embedded?: boolean;
  /** Only list rehearsal or live versions. */
  mode?: 'VALIDATION' | 'LIVE';
  workspace?: boolean;
}) {
  const [open, setOpen] = useState(guided || embedded),
    [section, setSection] = useState<'current' | 'prepare' | 'decide' | null>(
      null,
    ),
    [kind, setKind] = useState<FoundationDocumentKind>(initialKind);
  const [id, setId] = useState(''),
    [version, setVersion] = useState(1),
    [reason, setReason] = useState(''),
    [proof, setProof] = useState('');
  const [proofId, setProofId] = useState('');
  const [body, setBody] = useState(() =>
    template(kind, overview.inventory.company.id),
  );
  const [policyId, setPolicy] = useState('');
  const premiumSettings =
    workspace &&
    kind === 'CURRENCY_CONTEXT' &&
    overview.accountingBasis === 'IFRS' &&
    ['INSURER', 'GENERAL_INSURER'].includes(
      overview.inventory.book.business_profile,
    );
  const premiumPlan = usePremiumLedgerPlan(
    scope,
    identity,
    overview,
    premiumSettings,
  );
  const client = useQueryClient(),
    key = [
      'finance-setup-ledger',
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
    ];
  const documents = useQuery({
    queryKey: [...key, kind],
    enabled: open,
    queryFn: ({ signal }) => foundationReadApi.documents(scope, kind, signal),
  });
  const rows = documents.data?.filter((d) => !mode || d.mode === mode);
  const selectedId =
    id ||
    (kind === 'RELEASE'
      ? overview.operating?.activation?.releaseId
      : undefined) ||
    (rows?.length === 1 ? rows[0].id : '');
  const doc = rows?.find((d) => d.id === selectedId);
  const exact = useQuery({
    queryKey: [...key, kind, selectedId, doc?.subject_hash],
    enabled: open && !!doc,
    queryFn: ({ signal }) => foundationReadApi.document(scope, doc!, signal),
  });
  const canPrepare = permissions.includes('finance-foundation:prepare'),
    canReview = permissions.includes('finance-foundation:review'),
    canRelease = permissions.includes('finance-foundation:release');
  const [basisReview, chartReview, postingReview, policyReview] = [
    'G04-03',
    'G04-06',
    'G04-07',
    'G04-08',
  ].map(
    (step) =>
      overview.steps.find((item) => item.id === step && item.complete)?.latest,
  );
  const reviewedPolicyChoices = useQuery({
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'reviewed-policy-choices',
      policyReview?.id,
      policyReview?.subjectHash,
    ],
    enabled: premiumSettings && !!policyReview,
    queryFn: ({ signal }) => setupApi.detail(scope, policyReview!, signal),
  });
  const loadBookSettings = useMutation({
    mutationFn: async () => {
      if (!basisReview || !chartReview)
        throw new Error('Review the accounting basis and chart first.');
      const reviewed = (step: SetupSummary) =>
        setupApi.detail(scope, step).then((result) => result.subject.input);
      const [accounting, chart, posting, policies] = await Promise.all([
        reviewed(basisReview),
        reviewed(chartReview),
        postingReview && reviewed(postingReview),
        policyReview && reviewed(policyReview),
      ]);
      const pins = posting?.answers.configurationPins;
      const postingConfiguration = Array.isArray(pins)
        ? overview.inventory.configurations.find(
            (configuration) =>
              configuration.kind === 'POSTING_RULES' &&
              configuration.state === 'REVIEWED_INACTIVE' &&
              pins.some(
                (pin) =>
                  pin?.id === configuration.id &&
                  pin?.hash === configuration.release_hash,
              ),
          )
        : undefined;
      let usePremiumTemplate = false;
      if (
        postingConfiguration &&
        accounting.answers.accountingBasis === 'IFRS'
      ) {
        const { payload } = await setupApi.configuration(
          scope,
          postingConfiguration,
        );
        const preset = payload.premiumTemplate;
        usePremiumTemplate =
          typeof preset === 'object' &&
          preset !== null &&
          'version' in preset &&
          preset.version === INSURER_PREMIUM_POSTING_TEMPLATE &&
          'chartReleaseId' in preset &&
          preset.chartReleaseId === chart.answers.chartReleaseId &&
          'chartReleaseHash' in preset &&
          preset.chartReleaseHash === chart.answers.chartReleaseHash;
      }
      const decisions = policies?.answers.policyDecisions;
      const policyPins = Array.isArray(decisions)
        ? overview.inventory.policies
            .filter(
              (policy) =>
                ['APPROVED', 'ACTIVE'].includes(policy.state) &&
                decisions.some(
                  (decision) =>
                    decision?.policyVersionId === policy.id &&
                    decision?.policyVersionHash === policy.definition_hash,
                ),
            )
            .map((policy) => ({ id: policy.id, hash: policy.definition_hash }))
        : [];
      return {
        basis: accounting.answers.accountingBasis,
        functionalCurrency: accounting.answers.functionalCurrency,
        presentationCurrencies: accounting.answers.presentationCurrencies,
        currencyScales: accounting.answers.currencyScales,
        effectiveFrom: accounting.effectiveFrom,
        effectiveTo: accounting.effectiveTo,
        rateSources: accounting.answers.rateSources,
        maxRateAgeDays: accounting.answers.maximumRateAgeDays,
        roundingMode: accounting.answers.roundingMode,
        chartReleaseId: chart.answers.chartReleaseId,
        chartReleaseHash: chart.answers.chartReleaseHash,
        ...(policies && { policyPins }),
        assessmentReference: accounting.answers.functionalCurrencyRationale,
        assessmentEvidenceHash:
          accounting.evidence.find(
            (evidence) => evidence.purpose === 'ACCOUNTING_ASSESSMENT',
          )?.hash ?? '',
        usePremiumTemplate,
      };
    },
    onSuccess: ({ usePremiumTemplate, ...settings }) => {
      setBody((current) => {
        let base: Record<string, unknown>;
        try {
          base = JSON.parse(current);
        } catch {
          base = JSON.parse(
            template('CURRENCY_CONTEXT', overview.inventory.company.id),
          );
        }
        if (usePremiumTemplate) {
          const otherComponents = Array.isArray(base.allowedComponents)
            ? base.allowedComponents.filter(
                (component) =>
                  component?.origin &&
                  component.component &&
                  !insurerPremiumPostingComponents.some(
                    (premium) =>
                      premium.origin === component.origin &&
                      premium.component === component.component,
                  ),
              )
            : [];
          base.allowedComponents = [
            ...otherComponents,
            ...insurerPremiumPostingComponents,
          ];
        }
        return JSON.stringify({ ...base, ...settings }, null, 2);
      });
    },
  });
  const post = (
    path: string,
    data: Record<string, unknown>,
    selectResult = false,
    preparationReason = '',
  ) =>
    run(async () => {
      const response = await apiClient.post<{ id?: string }>(
        '/tenant/finance/foundation/' + path,
        {
          ...data,
          scope: { bookId: scope.bookId, legalEntityId: scope.legalEntityId },
          reason: reason.trim() || preparationReason,
        },
      );
      if (selectResult && response.data?.id) setId(response.data.id);
      await client.invalidateQueries({ queryKey: key });
    });
  const parsed = (() => {
    try {
      const result: unknown = JSON.parse(body);
      return result && typeof result === 'object' && !Array.isArray(result)
        ? result
        : null;
    } catch {
      return null;
    }
  })();
  const release = kind === 'RELEASE',
    ready = !!reason.trim() && !busy;
  const guidedPreparation =
    guided &&
    (kind === 'OPENING' ||
      kind === 'RELEASE' ||
      (workspace && kind === 'B45_ACCEPTANCE'));
  const reviewHash =
    availableEvidence(overview).find((doc) => doc.version_id === proofId)
      ?.sha256_hash ?? proof.trim();
  const ownDocument =
    exact.data &&
    (exact.data.maker_subject_id === overview.viewerIdentity.subjectId ||
      exact.data.maker_natural_person_id ===
        overview.viewerIdentity.naturalPersonId);
  const reviewAllowed =
    !ownDocument ||
    (overview.viewerIdentity.singleUserReview &&
      exact.data?.maker_subject_id === overview.viewerIdentity.subjectId &&
      exact.data.maker_natural_person_id ===
        overview.viewerIdentity.naturalPersonId);
  const pins = exact.data?.payload.policyPins;
  const policies = overview.inventory.policies.filter(
    (p) =>
      Array.isArray(pins) &&
      pins.some((pin) => pin?.id === p.id && pin?.hash === p.definition_hash),
  );
  const policy = policies.find((p) => p.id === policyId);
  const selectKind = (type: FoundationDocumentKind) => {
    setKind(type);
    setId('');
    setProof('');
    setProofId('');
    setBody(template(type, overview.inventory.company.id));
  };
  const kindSelect = !(embedded && kinds?.length === 1) && (
    <label className="finance-field">
      Evidence type
      <NativeSelect
        containerClassName="finance-select"
        value={kind}
        disabled={busy || loadBookSettings.isPending}
        onChange={(e) => selectKind(e.target.value as FoundationDocumentKind)}
      >
        {Object.entries(documentKinds)
          .filter(
            ([k]) => !kinds || kinds.includes(k as FoundationDocumentKind),
          )
          .map(([k, title]) => (
            <option key={k} value={k}>
              {title}
            </option>
          ))}
      </NativeSelect>
    </label>
  );
  const existing = (
    <>
      <label className="finance-field">
        Existing evidence
        <NativeSelect
          containerClassName="finance-select"
          value={selectedId}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">Select a version…</option>
          {rows?.map((d) => (
            <option key={d.id} value={d.id}>
              {kind === 'OPENING' ? d.document_key + ' · ' : ''}
              {d.mode === 'LIVE' ? 'Live' : 'Rehearsal'} · version {d.version} ·{' '}
              {d.state ?? 'Awaiting review'}
            </option>
          ))}
        </NativeSelect>
      </label>
      {(documents.isError || exact.isError) && (
        <p role="alert" className="finance-form-error">
          Could not load this book's ledger evidence.
        </p>
      )}
      {exact.data && (
        <details>
          <summary>Exact evidence and references</summary>
          <p className="break-all">ID {exact.data.id}</p>
          <p className="break-all">SHA-256 {exact.data.subject_hash}</p>
          <pre className="overflow-auto">
            {JSON.stringify(exact.data.payload, null, 2)}
          </pre>
        </details>
      )}
    </>
  );
  const showReason =
    (canPrepare || canReview || canRelease) && (!guidedPreparation || !!doc);
  const reasonField = showReason && (
    <label className="finance-field">
      Ledger decision reason
      <Input value={reason} onChange={(e) => setReason(e.target.value)} />
    </label>
  );
  const upload = (permissions.includes('documents:upload') ||
    permissions.includes('documents:register')) && (
    <details>
      <summary className="cursor-pointer font-medium">
        Add a supporting document
      </summary>
      <EvidenceUpload scope={scope} identity={identity} canUpload />
    </details>
  );
  const canDraft =
    (canPrepare || (canReview && kind === 'B45_ACCEPTANCE')) &&
    (kind === 'OPENING' || kind === 'B45_ACCEPTANCE' || kind === 'RELEASE');
  const draft = canDraft && (
    <GuidedLedgerDraft
      key={kind + '/' + (mode ?? '')}
      kind={kind as 'OPENING' | 'B45_ACCEPTANCE' | 'RELEASE'}
      scope={scope}
      overview={overview}
      ready={guidedPreparation ? !busy : ready}
      suggestedStart={suggestedStart}
      initialMode={mode}
      lockMode={workspace && !!mode}
      onCurrencySettings={
        guided && kind === 'OPENING' && kinds?.includes('CURRENCY_CONTEXT')
          ? () => selectKind('CURRENCY_CONTEXT')
          : undefined
      }
      submit={
        canPrepare
          ? (input) =>
              post(
                paths[kind],
                { input },
                true,
                guidedPreparation
                  ? kind === 'OPENING'
                    ? 'Opening balance certificate prepared for review.'
                    : kind === 'B45_ACCEPTANCE'
                      ? 'Rehearsal acceptance prepared for review.'
                      : 'Live release prepared for review.'
                  : undefined,
              )
          : undefined
      }
      openValidationPeriod={
        canReview
          ? (input, evidenceHash) => post('periods', { input, evidenceHash })
          : undefined
      }
    />
  );
  const plan = premiumPlan.data;
  const reviewedDecisions =
    reviewedPolicyChoices.data?.subject.input.answers.policyDecisions;
  const reviewedPolicies = Array.isArray(reviewedDecisions)
    ? (plan?.policies.filter((policy) =>
        reviewedDecisions.some(
          (item) =>
            item?.policyVersionId === policy.id &&
            item?.policyVersionHash === policy.hash,
        ),
      ) ?? [])
    : [];
  const missingPolicies =
    plan?.required.filter(
      (code) => !reviewedPolicies.some((policy) => policy.code === code),
    ) ?? [];
  const guidedContext = premiumSettings && canPrepare && (
    <div className="space-y-3">
      {premiumPlan.isError && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(premiumPlan.error)}
        </p>
      )}
      {plan && (
        <>
          <p className="text-sm">
            IFRS · {plan.context.functionalCurrency} · effective{' '}
            {plan.context.effectiveFrom}. The reviewed chart and policies
            support premium billing memoranda and premium cash collections.
          </p>
          {!!missingPolicies.length && (
            <p className="text-sm">
              Approve the required accounting policies in Finance setup to
              finish preparing these settings.
            </p>
          )}
          <Button
            type="button"
            disabled={!ready || !!missingPolicies.length || !policyReview}
            onClick={() =>
              post(
                paths.CURRENCY_CONTEXT,
                {
                  input: {
                    ...plan.context,
                    policyPins: plan.required.map((code) => {
                      const pin = reviewedPolicies.find(
                        (policy) => policy.code === code,
                      )!;
                      return { id: pin.id, hash: pin.hash };
                    }),
                  },
                  version: plan.context.version,
                },
                true,
              )
            }
          >
            Prepare reviewed premium ledger settings
          </Button>
        </>
      )}
    </div>
  );
  const advanced = canPrepare && (
    <details
      open={
        guided && !workspace && kind === 'CURRENCY_CONTEXT' ? true : undefined
      }
    >
      <summary>Advanced ledger settings</summary>
      <div className="grid gap-2">
        {kind === 'CURRENCY_CONTEXT' && (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={
                busy ||
                loadBookSettings.isPending ||
                !basisReview ||
                !chartReview
              }
              onClick={() => loadBookSettings.mutate()}
            >
              Load reviewed book settings
            </Button>
            <p>
              Use the reviewed book settings and premium mappings to prepare the
              ledger. Complete any other posting rules required for this book.
            </p>
            {loadBookSettings.isError && (
              <p role="alert">Could not load the reviewed book settings.</p>
            )}
          </>
        )}
        <label className="finance-field">
          Version
          <Input
            type="number"
            min={1}
            value={version}
            onChange={(e) => setVersion(Number(e.target.value))}
          />
        </label>
        <label className="finance-field">
          {documentKinds[kind]} data (JSON)
          <Textarea
            rows={14}
            className="font-mono"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </label>
        <Button
          disabled={
            !ready || !parsed || !Number.isInteger(version) || version < 1
          }
          onClick={() =>
            post(
              paths[kind],
              {
                input:
                  kind === 'CURRENCY_CONTEXT' ? { ...parsed, version } : parsed,
                version,
              },
              true,
            )
          }
        >
          Prepare evidence
        </Button>
      </div>
    </details>
  );
  const canDecide =
    !!doc &&
    !!exact.data &&
    doc.state === null &&
    (release ? canRelease : canReview) &&
    reviewAllowed;
  const decision = canDecide && doc && (
    <>
      <LedgerEvidencePicker
        label="Supporting document for this decision"
        overview={overview}
        value={proofId}
        onChange={setProofId}
      />
      <details>
        <summary>Use an external evidence reference</summary>
        <label className="finance-field">
          Evidence SHA-256
          <Input
            value={proof}
            maxLength={64}
            onChange={(e) => setProof(e.target.value)}
          />
        </label>
      </details>
      <Button
        disabled={!ready || !/^[a-f0-9]{64}$/.test(reviewHash)}
        onClick={() =>
          post(
            release
              ? 'releases/' + selectedId + '/approval'
              : 'documents/' + selectedId + '/reviews',
            {
              subjectHash: doc.subject_hash,
              evidenceHash: reviewHash,
              ...(release ? {} : { decision: 'REVIEWED' }),
            },
          )
        }
      >
        {release ? 'Approve release' : 'Record evidence review'}
      </Button>
    </>
  );
  const awaitingOther = doc?.state === null &&
    ownDocument &&
    !reviewAllowed && (
      <p>Ask the appointed reviewer to record a decision on this version.</p>
    );
  const canDeploy =
    canRelease &&
    release &&
    doc?.state === 'APPROVED' &&
    !!exact.data &&
    (overview.operating?.activation?.releaseId === selectedId ||
      overview.operating?.deployment?.releaseId === selectedId);
  const deploy = canDeploy && doc && exact.data && (
    <>
      {workspace && policies.some((item) => item.state === 'APPROVED') && (
        <Button
          type="button"
          variant="outline"
          disabled={
            !ready || overview.operating?.activation?.releaseId !== selectedId
          }
          onClick={() =>
            run(async () => {
              try {
                for (const item of policies.filter(
                  (candidate) => candidate.state === 'APPROVED',
                )) {
                  await apiClient.post(
                    '/tenant/finance/foundation/policies/' +
                      item.id +
                      '/decisions',
                    {
                      scope: {
                        bookId: scope.bookId,
                        legalEntityId: scope.legalEntityId,
                      },
                      action: 'ACTIVATE',
                      subjectHash: item.definition_hash,
                      evidenceHash: exact.data.payload.acceptanceHash,
                      reason: reason.trim(),
                    },
                  );
                }
              } finally {
                await client.invalidateQueries({
                  queryKey: [
                    'finance-setup',
                    ...identity,
                    scope.tenantId,
                    scope.legalEntityId,
                    scope.bookId,
                  ],
                });
              }
            })
          }
        >
          Activate approved release policies
        </Button>
      )}
      {policies.length > 0 && (
        <>
          <label className="finance-field">
            Reviewed release policy
            <NativeSelect
              containerClassName="finance-select"
              value={policyId}
              onChange={(e) => setPolicy(e.target.value)}
            >
              <option value="">Select an approved policy…</option>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.policy_code} · {p.state}
                </option>
              ))}
            </NativeSelect>
          </label>
          <Button
            disabled={
              !ready ||
              policy?.state !== 'APPROVED' ||
              overview.operating?.activation?.releaseId !== selectedId
            }
            onClick={() => {
              if (policy)
                post('policies/' + policy.id + '/decisions', {
                  action: 'ACTIVATE',
                  subjectHash: policy.definition_hash,
                  evidenceHash: exact.data.payload.acceptanceHash,
                });
            }}
          >
            Activate selected policy
          </Button>
          {policy?.state === 'ACTIVE' &&
            overview.operating?.deployment?.action === 'DISABLE' && (
              <Button
                variant="outline"
                disabled={!ready}
                onClick={() =>
                  post('policies/' + policy.id + '/decisions', {
                    action: 'DEACTIVATE',
                    subjectHash: policy.definition_hash,
                    evidenceHash: exact.data.payload.acceptanceHash,
                  })
                }
              >
                Retire selected policy
              </Button>
            )}
        </>
      )}
      <div className="flex gap-2">
        {(['ENABLE', 'DISABLE'] as const).map((action) => (
          <Button
            key={action}
            variant="outline"
            disabled={
              !ready ||
              (action === 'ENABLE'
                ? overview.operating?.activation?.releaseId !== selectedId ||
                  overview.operating?.deployment?.action === 'ENABLE' ||
                  (workspace &&
                    policies.some((item) => item.state === 'APPROVED'))
                : overview.operating?.deployment?.action !== 'ENABLE' ||
                  overview.operating.deployment.releaseId !== selectedId)
            }
            onClick={() =>
              post('releases/' + selectedId + '/deployments', {
                action,
                subjectHash: doc.subject_hash,
              })
            }
          >
            {action === 'ENABLE' ? 'Enable live ledger' : 'Disable live ledger'}
          </Button>
        ))}
      </div>
    </>
  );

  if (embedded) {
    const label = documentKinds[kind].toLowerCase();
    const sections = [
      'current',
      ...(canPrepare || canDraft ? (['prepare'] as const) : []),
      ...(canDecide || canDeploy || awaitingOther ? (['decide'] as const) : []),
    ];
    const preferred =
      canDecide || canDeploy
        ? 'decide'
        : !rows?.length && sections.includes('prepare')
          ? 'prepare'
          : 'current';
    const openSection = section ?? preferred;
    const number = (name: string) => sections.indexOf(name) + 1;
    return (
      <div className="space-y-3 text-sm">
        <WizardFormSection
          index={number('current')}
          title="Current version"
          summary={
            documents.isPending
              ? 'Checking existing versions…'
              : doc
                ? `${doc.mode === 'LIVE' ? 'Live' : 'Rehearsal'} version ${doc.version} · ${doc.state ? doc.state.toLowerCase() : 'awaiting review'}`
                : rows?.length
                  ? `${rows.length} versions to choose from`
                  : `No ${label} prepared yet`
          }
          done={doc?.state === 'REVIEWED' || doc?.state === 'APPROVED'}
          open={openSection === 'current'}
          collapsible
          onOpen={() => setSection('current')}
        >
          {kindSelect}
          {existing}
        </WizardFormSection>
        {sections.includes('prepare') && (
          <WizardFormSection
            index={number('prepare')}
            title={`Prepare ${label}`}
            summary="Prepare a new version for review"
            done={false}
            open={openSection === 'prepare'}
            collapsible
            onOpen={() => setSection('prepare')}
          >
            {upload}
            {!guidedPreparation && reasonField}
            {guidedContext}
            {workspace && canPrepare && kind === 'EXCHANGE_RATE' && (
              <ExchangeRateDraft
                scope={scope}
                overview={overview}
                ready={ready}
                submit={(input) =>
                  post(paths.EXCHANGE_RATE, { input, version }, true)
                }
              />
            )}
            {draft}
            {advanced}
          </WizardFormSection>
        )}
        {sections.includes('decide') && (
          <WizardFormSection
            index={number('decide')}
            title={canDeploy ? 'Live ledger controls' : 'Decision'}
            summary={
              canDecide
                ? release
                  ? 'This release is waiting for approval'
                  : 'This version is waiting for review'
                : canDeploy
                  ? 'Enable or disable the live ledger'
                  : 'Waiting for the appointed reviewer'
            }
            done={false}
            open={openSection === 'decide'}
            collapsible
            onOpen={() => setSection('decide')}
          >
            {(canDecide || canDeploy) && reasonField}
            {decision}
            {awaitingOther}
            {deploy}
          </WizardFormSection>
        )}
      </div>
    );
  }

  return (
    <details
      className="rounded border p-3"
      open={open}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-medium">{title}</summary>
      {open && (
        <div className="mt-4 grid gap-3 text-sm">
          {kindSelect}
          {existing}
          {reasonField}
          {upload}
          {draft && (
            <details open={guided || undefined}>
              <summary className="cursor-pointer font-medium">
                Prepare {documentKinds[kind].toLowerCase()}
              </summary>
              {draft}
            </details>
          )}
          {advanced}
          {decision}
          {awaitingOther}
          {deploy}
        </div>
      )}
    </details>
  );
}
