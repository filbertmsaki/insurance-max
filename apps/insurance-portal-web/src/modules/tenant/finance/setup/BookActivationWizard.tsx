import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  foundationReadApi,
  type FoundationDocumentKind,
  type FoundationScope,
} from '../foundation/api';
import type { SetupOverview } from './api';
import { FinanceBookReadiness } from './FinanceBookReadiness';
import { LedgerSetupDocuments } from './LedgerSetupDocuments';
import { OperatingBook } from './OperatingBook';
import {
  StepStatusBadge,
  WizardRail,
  WizardRailStage,
  WizardStepHeader,
} from './SetupWizard';
import type { StepTone } from './setupStatus';

type LedgerStep = {
  key: string;
  title: string;
  description: string;
  kinds?: FoundationDocumentKind[];
  mode?: 'VALIDATION' | 'LIVE';
};

const activationSteps: LedgerStep[] = [
  {
    key: 'setup',
    title: 'Setup review',
    description:
      'Every setup step must be reviewed before the ledger can be prepared.',
  },
  {
    key: 'context',
    title: 'Ledger settings',
    description:
      'Prepare the currency context from the reviewed accounting basis and chart, then add exchange rates for any foreign currencies.',
    kinds: ['CURRENCY_CONTEXT', 'EXCHANGE_RATE'],
  },
  {
    key: 'rehearsal',
    title: 'Rehearsal balances',
    description:
      'Record the opening balances as a rehearsal, so the book can be tested without any financial effect.',
    kinds: ['OPENING'],
    mode: 'VALIDATION',
  },
  {
    key: 'acceptance',
    title: 'Acceptance',
    description:
      'Record the acceptance checks and supporting evidence for the rehearsal period.',
    kinds: ['B45_ACCEPTANCE'],
  },
  {
    key: 'live',
    title: 'Live balances',
    description:
      'Copy the reviewed rehearsal balances into the live opening for the cutover date.',
    kinds: ['OPENING'],
    mode: 'LIVE',
  },
  {
    key: 'release',
    title: 'Live release',
    description:
      'Prepare the live release from the live opening and acceptance, then have it approved.',
    kinds: ['RELEASE'],
  },
  {
    key: 'activate',
    title: 'Activate book',
    description: 'Activate the book against the approved live release.',
  },
  {
    key: 'golive',
    title: 'Go live',
    description:
      'Enable the live ledger, then check which activities the book is ready to post.',
  },
];

type Status = { summary: string; tone: StepTone };

function documentStatus(
  rows:
    | { state: string | null; created_at: string; mode: string }[]
    | undefined,
  approvedLabel = 'Reviewed',
): Status {
  if (!rows) return { summary: 'Checking…', tone: 'todo' };
  if (rows.some((row) => row.state === 'REVIEWED' || row.state === 'APPROVED'))
    return { summary: approvedLabel, tone: 'done' };
  const latest = [...rows].sort((a, b) =>
    b.created_at.localeCompare(a.created_at),
  )[0];
  if (latest?.state === 'REJECTED')
    return { summary: 'Changes requested', tone: 'attention' };
  if (rows.some((row) => row.state === null))
    return { summary: 'Awaiting review', tone: 'waiting' };
  return { summary: 'Not started', tone: 'todo' };
}

export function BookActivationWizard({
  scope,
  identity,
  overview,
  permissions,
  busy,
  run,
  onOpenSetup,
  suggestedStart,
  compact,
}: {
  scope: FoundationScope;
  identity: string[];
  overview: SetupOverview;
  permissions: string[];
  busy: boolean;
  run: (work: () => Promise<unknown>) => void;
  onOpenSetup: () => void;
  suggestedStart?: string;
  compact?: 'opening' | 'release';
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const key = [
    'finance-setup-ledger',
    scope.tenantId,
    scope.legalEntityId,
    scope.bookId,
  ];
  // Shares its cache with the ledger panels, so their changes refresh these.
  const ledger = (kind: FoundationDocumentKind) => ({
    queryKey: [...key, kind],
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      foundationReadApi.documents(scope, kind, signal),
  });
  const contexts = useQuery(ledger('CURRENCY_CONTEXT'));
  const openings = useQuery(ledger('OPENING'));
  const acceptances = useQuery(ledger('B45_ACCEPTANCE'));
  const releases = useQuery(ledger('RELEASE'));
  const operating = overview.operating;
  const activation = operating?.activation;
  const reviewed = overview.steps.filter((item) => item.complete).length;
  const demonstration = overview.completionMeaning === 'DEMONSTRATION_ONLY';

  const statuses: Record<string, Status> = {
    setup: demonstration
      ? { summary: 'Demonstration evidence only', tone: 'attention' }
      : overview.complete
        ? { summary: 'Reviewed', tone: 'done' }
        : {
            summary: `${reviewed} of ${overview.steps.length} steps reviewed`,
            tone: 'todo',
          },
    context: documentStatus(contexts.data),
    rehearsal: documentStatus(
      openings.data?.filter((row) => row.mode === 'VALIDATION'),
    ),
    acceptance: documentStatus(acceptances.data),
    live: documentStatus(openings.data?.filter((row) => row.mode === 'LIVE')),
    release:
      activation || operating?.approvedReleases.length
        ? { summary: 'Approved', tone: 'done' }
        : documentStatus(releases.data, 'Approved'),
    activate: activation?.current
      ? { summary: 'Active', tone: 'done' }
      : activation
        ? { summary: 'On hold', tone: 'attention' }
        : { summary: 'Not started', tone: 'todo' },
    golive:
      operating?.deployment?.action === 'ENABLE'
        ? { summary: 'Live ledger enabled', tone: 'done' }
        : operating?.deployment?.action === 'DISABLE'
          ? { summary: 'Live ledger disabled', tone: 'attention' }
          : { summary: 'Not started', tone: 'todo' },
  };
  const visibleSteps =
    compact === 'opening'
      ? activationSteps.slice(1, 4)
      : compact === 'release'
        ? activationSteps.slice(4)
        : activationSteps;
  const done = visibleSteps.filter(
    (item) => statuses[item.key].tone === 'done',
  ).length;
  const firstOpen =
    visibleSteps.find((item) => statuses[item.key].tone !== 'done') ??
    visibleSteps[visibleSteps.length - 1];
  const selected =
    visibleSteps.find((item) => item.key === chosen) ?? firstOpen;
  const index = visibleSteps.indexOf(selected);
  const next = visibleSteps[index + 1];
  const status = statuses[selected.key];
  const canRelease = permissions.includes('finance-foundation:release');

  return (
    <div className={compact ? 'space-y-4' : 'finance-wizard'}>
      {compact ? (
        <nav
          aria-label={
            compact === 'opening' ? 'Opening balance tasks' : 'Release tasks'
          }
          className="flex flex-wrap gap-2"
        >
          {visibleSteps.map((item) => (
            <Button
              key={item.key}
              type="button"
              variant={item.key === selected.key ? 'secondary' : 'outline'}
              aria-current={item.key === selected.key ? 'step' : undefined}
              disabled={busy}
              onClick={() => setChosen(item.key)}
            >
              {item.title}
            </Button>
          ))}
        </nav>
      ) : (
        <WizardRail
          label="Book activation progress"
          listLabel="Book activation steps"
          heading={`${done} of ${visibleSteps.length} steps complete`}
          progress={{ value: done, max: visibleSteps.length }}
          progressLabel="Completed book activation steps"
        >
          {visibleSteps.map((item, position) => {
            const current = item.key === selected.key;
            const { summary, tone } = statuses[item.key];
            return (
              <WizardRailStage
                key={item.key}
                number={position + 1}
                title={item.title}
                summary={summary}
                state={
                  tone === 'done'
                    ? 'done'
                    : current
                      ? 'current'
                      : tone === 'attention'
                        ? 'attention'
                        : 'todo'
                }
                current={current}
                disabled={busy}
                onSelect={() => setChosen(item.key)}
              />
            );
          })}
        </WizardRail>
      )}
      <div className="finance-wizard-main">
        <WizardStepHeader
          progress={
            compact
              ? undefined
              : `Step ${index + 1} of ${visibleSteps.length} · Book activation for ${overview.inventory.book.book_code}`
          }
          title={selected.title}
          description={selected.description}
          status={
            <span className="finance-wizard-status" data-tone={status.tone}>
              {status.summary}
            </span>
          }
        />
        {compact && status.tone === 'waiting' && (
          <p className="text-sm text-muted-foreground">
            Waiting for an authorized ledger reviewer.
          </p>
        )}
        {compact &&
          [contexts, openings, acceptances, releases].some(
            (query) => query.isError,
          ) && (
            <p role="alert" className="finance-form-error">
              Some ledger records could not be loaded. Refresh Finance setup to
              try again.
            </p>
          )}
        {selected.key === 'setup' && (
          <section
            className="finance-form-surface space-y-3"
            aria-label="Setup review status"
          >
            {demonstration && (
              <Alert variant="warning">
                <AlertTitle>Demonstration evidence only</AlertTitle>
                <AlertDescription>
                  Complete the setup with company evidence before activation.
                </AlertDescription>
              </Alert>
            )}
            <ul className="divide-y">
              {overview.steps.map((item, position) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span>
                    {position + 1}. {item.title}
                  </span>
                  <StepStatusBadge item={item} />
                </li>
              ))}
            </ul>
            {!overview.complete && (
              <Button type="button" variant="outline" onClick={onOpenSetup}>
                Open detailed setup
              </Button>
            )}
          </section>
        )}
        {selected.kinds && (
          <LedgerSetupDocuments
            key={selected.key}
            embedded
            scope={scope}
            identity={identity}
            overview={overview}
            permissions={permissions}
            busy={busy}
            run={run}
            kinds={selected.kinds}
            initialKind={selected.kinds[0]}
            mode={selected.mode}
            guided={!!compact}
            workspace={!!compact}
            suggestedStart={
              ['rehearsal', 'acceptance', 'live'].includes(selected.key)
                ? suggestedStart
                : undefined
            }
          />
        )}
        {selected.key === 'activate' && (
          <OperatingBook
            overview={overview}
            scope={scope}
            canRelease={canRelease}
            busy={busy}
            run={run}
          />
        )}
        {selected.key === 'golive' && (
          <>
            {!activation?.current && (
              <p className="finance-form-surface text-sm">
                Activate the book before enabling the live ledger.
              </p>
            )}
            {activation && (
              <LedgerSetupDocuments
                key="golive"
                embedded
                scope={scope}
                identity={identity}
                overview={overview}
                permissions={permissions}
                busy={busy}
                run={run}
                kinds={['RELEASE']}
                initialKind="RELEASE"
                workspace={!!compact}
              />
            )}
            <FinanceBookReadiness operating={operating} />
            {operating?.deployment?.action === 'ENABLE' && (
              <Button asChild variant="outline" className="self-start">
                <Link
                  to={
                    '/apps/finance/general-ledger?view=book-rollout&book=' +
                    encodeURIComponent(scope.bookId)
                  }
                >
                  Open ledger posting controls
                </Link>
              </Button>
            )}
          </>
        )}
        {!compact && (
          <div className="finance-wizard-footer">
            <Button
              variant="outline"
              disabled={busy || index === 0}
              onClick={() => setChosen(visibleSteps[index - 1].key)}
            >
              Back
            </Button>
            {next && (
              <p className="min-w-0 flex-1 text-right text-sm text-[var(--color-text-muted)]">
                Up next: {next.title}
              </p>
            )}
            <Button
              variant={status.tone === 'done' ? 'default' : 'outline'}
              disabled={busy || !next}
              onClick={() => next && setChosen(next.key)}
            >
              Continue
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
