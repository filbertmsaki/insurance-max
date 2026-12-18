import { Link } from 'react-router-dom';
import type { FoundationScope } from '../foundation/api';
import type { SetupOverview } from './api';

const activities = [
  ['journals', 'Manual journals'],
  ['invoicing', 'Ordinary invoicing'],
  ['premiumBilling', 'Premium billing'],
  ['collections', 'Collection posting'],
  ['collectionFunding', 'Collection accounts'],
  ['payoutFunding', 'Payout accounts'],
  ['measurement', 'Insurance measurement'],
  ['fiscalConnection', 'Fiscal connection'],
] as const;

export function FinanceBookReadiness({
  operating,
  scope,
  onOpenPosting,
  onOpenRelease,
}: Pick<SetupOverview, 'operating'> & {
  scope?: FoundationScope;
  onOpenPosting?: () => void;
  onOpenRelease?: () => void;
}) {
  if (!operating?.readiness) return null;
  const rows = activities.flatMap(([key, label]) => {
    const status = operating.readiness?.[key];
    return status ? [{ key, label, status }] : [];
  });
  const common = rows[0]?.status;
  const sharedInstruction =
    common?.state === 'ACTION_REQUIRED' &&
    rows.every(
      ({ status }) =>
        status.state === 'ACTION_REQUIRED' &&
        status.instruction === common.instruction,
    )
      ? common.instruction
      : null;
  const query = scope ? '&book=' + encodeURIComponent(scope.bookId) : '';
  const routes = {
    SOURCE_POSTING: [
      '/apps/finance/general-ledger?view=book-rollout',
      'Open source posting rollout',
    ],
    CASH_ACCOUNTS: [
      '/apps/finance/cash-bank?view=bank-and-till-setup&action=ACCOUNT',
      'Open bank and till setup',
    ],
    MEASUREMENT: [
      '/apps/finance/general-ledger?view=insurance-measurement',
      'Open insurance measurement',
    ],
    FISCAL_CONNECTION: [
      '/apps/finance/integrations?view=channels',
      'Open fiscal connections',
    ],
  } as const;
  const owners = {
    SOURCE_POSTING: 'Finance release officer',
    POSTING_RULES: 'Finance configuration reviewer',
    CASH_ACCOUNTS: 'Cash and bank administrator',
    MEASUREMENT: 'Insurance accounting administrator',
    FISCAL_CONNECTION: 'Integration administrator',
    RELEASE: 'Finance release officer',
  };

  return (
    <section
      aria-label="Book readiness"
      className="finance-form-surface space-y-3"
    >
      <h2 className="text-lg font-semibold">Book readiness</h2>
      {sharedInstruction ? (
        <div className="space-y-2 text-sm">
          <p>{sharedInstruction}</p>
          {common.state === 'ACTION_REQUIRED' && common.action && (
            <p>Next action for {owners[common.action]}</p>
          )}
          {common.state === 'ACTION_REQUIRED' &&
            common.action === 'SOURCE_POSTING' &&
            scope && (
              <Link
                className="block font-medium text-primary underline"
                to={routes.SOURCE_POSTING[0] + query}
              >
                {routes.SOURCE_POSTING[1]}
              </Link>
            )}
          {onOpenRelease &&
            common.state === 'ACTION_REQUIRED' &&
            common.action !== 'SOURCE_POSTING' && (
              <button
                className="font-medium text-primary underline"
                type="button"
                onClick={onOpenRelease}
              >
                Open book release
              </button>
            )}
        </div>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ key, label, status }) => {
            const action =
              status.state === 'ACTION_REQUIRED' ? status.action : undefined;
            const route =
              action && action !== 'RELEASE' && action !== 'POSTING_RULES'
                ? routes[action]
                : undefined;
            return (
              <div key={key} className="rounded-md border p-3">
                <dt className="font-medium">{label}</dt>
                <dd className="text-sm text-muted-foreground">
                  {status.state === 'READY' ? 'Ready' : status.instruction}
                  {action && (
                    <span className="mt-1 block">
                      Next action for {owners[action]}
                    </span>
                  )}
                  {scope && route && (
                    <Link
                      className="mt-2 block font-medium text-primary underline"
                      to={route[0] + query}
                    >
                      {route[1]}
                    </Link>
                  )}
                  {action === 'POSTING_RULES' && onOpenPosting && (
                    <button
                      type="button"
                      className="mt-2 block font-medium text-primary underline"
                      onClick={onOpenPosting}
                    >
                      Open posting rules
                    </button>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
