import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import type { FoundationScope } from '../foundation/api';
import { setupApi, type SetupOverview } from './api';
import { availableEvidence, LedgerEvidencePicker } from './GuidedLedgerDraft';

export function usePremiumLedgerPlan(
  scope: FoundationScope,
  identity: string[],
  overview: SetupOverview,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      'finance-setup',
      ...identity,
      scope.tenantId,
      scope.legalEntityId,
      scope.bookId,
      'premium-ledger-plan',
    ],
    enabled:
      enabled &&
      overview.steps.some((step) => step.id === 'G04-07' && step.complete),
    queryFn: ({ signal }) => setupApi.premiumLedgerPlan(scope, signal),
    retry: false,
  });
}

export function InsurerPolicyDraft({
  scope,
  overview,
  identity,
  run,
  open,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  identity: string[];
  run: (work: () => Promise<unknown>) => void;
  open: (id: string, evidenceHash?: string) => void;
}) {
  const plan = usePremiumLedgerPlan(scope, identity, overview, true);
  const [code, setCode] = useState('');
  const [evidenceId, setEvidence] = useState('');
  const [treatment, setTreatment] = useState('');
  const evidence = availableEvidence(overview).find(
    (item) => item.version_id === evidenceId,
  );
  const data = plan.data;
  const options = overview.catalog.policies.filter((item) =>
    data?.required.includes(item.id),
  );
  const item = options.find((option) => option.id === code);
  const current = overview.inventory.policies.find(
    (row) =>
      row.policy_code === code &&
      row.definition?.configuration &&
      typeof row.definition.configuration === 'object' &&
      'currencyContextHash' in row.definition.configuration &&
      row.definition.configuration.currencyContextHash === data?.contextHash,
  );
  const nextVersion =
    Math.max(
      0,
      ...overview.inventory.policies
        .filter((row) => row.policy_code === code)
        .map((row) => row.version),
    ) + 1;

  return (
    <section
      className="finance-form-section space-y-3"
      aria-label="Premium accounting policy proposals"
    >
      <h3 className="font-semibold">
        Policies needed for the first premium release
      </h3>
      {plan.isError && (
        <p role="alert" className="finance-form-error">
          {getApiErrorMessage(plan.error)}
        </p>
      )}
      {!data && !plan.isError && (
        <p className="text-sm">
          Complete the review of accounting controls to load the required
          policies.
        </p>
      )}
      {data && (
        <>
          <label className="finance-field">
            Policy to prepare
            <NativeSelect
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                setTreatment('');
              }}
            >
              <option value="">Select a policy</option>
              {options.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                  {data.policies.some((row) => row.code === option.id)
                    ? ' · Approved'
                    : ''}
                </option>
              ))}
            </NativeSelect>
          </label>
          {item && current && (
            <Button
              type="button"
              variant="outline"
              onClick={() => open(current.id, evidence?.sha256_hash)}
            >
              Open recorded policy
            </Button>
          )}
          {item &&
            (!current ||
              ['RETIRED', 'NOT_APPLICABLE'].includes(current.state)) && (
              <>
                <p className="text-sm text-muted-foreground">
                  {item.proposedTreatment}
                </p>
                <label className="finance-field">
                  Company treatment agreed for this policy
                  <Textarea
                    value={treatment}
                    onChange={(event) => setTreatment(event.target.value)}
                  />
                </label>
                <LedgerEvidencePicker
                  label="Approved company policy evidence"
                  overview={overview}
                  value={evidenceId}
                  onChange={setEvidence}
                />
                <Button
                  type="button"
                  disabled={!treatment.trim() || !evidence}
                  onClick={() => {
                    if (!evidence) return;
                    run(async () => {
                      const saved = await setupApi.createPolicy(scope, {
                        schema: 'FINANCE_POLICY_V1',
                        policyCode: item.id,
                        version: nextVersion,
                        profile: 'INSURER',
                        description: item.name,
                        treatment: treatment.trim(),
                        accountingLayer:
                          item.id === 'AP-23.02'
                            ? 'IFRS17_MEASUREMENT'
                            : item.id === 'AP-07.01' || item.id === 'AP-08.01'
                              ? 'OPERATIONAL'
                              : 'CONTROL',
                        effectiveFrom: data.context.effectiveFrom,
                        effectiveTo: data.context.effectiveTo,
                        configuration: {
                          currencyContextHash: data.contextHash,
                          businessProfile: data.businessProfile,
                        },
                        decisionReferences: [],
                        unresolvedDecisions: [],
                        dependencyPolicyHashes: [],
                        evidenceReferences: [
                          `document:${evidence.id}:${evidence.version_id}:${evidence.sha256_hash}`,
                        ],
                      });
                      if (saved?.id) open(saved.id, evidence.sha256_hash);
                    });
                  }}
                >
                  Save policy draft
                </Button>
              </>
            )}
        </>
      )}
    </section>
  );
}
