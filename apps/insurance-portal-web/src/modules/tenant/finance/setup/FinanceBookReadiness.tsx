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
}: Pick<SetupOverview, 'operating'>) {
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

  return (
    <section
      aria-label="Book readiness"
      className="finance-form-surface space-y-3"
    >
      <h2 className="text-lg font-semibold">Book readiness</h2>
      {sharedInstruction ? (
        <p className="text-sm">{sharedInstruction}</p>
      ) : (
        <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {rows.map(({ key, label, status }) => (
            <div key={key} className="rounded-md border p-3">
              <dt className="font-medium">{label}</dt>
              <dd className="text-sm text-muted-foreground">
                {status.state === 'READY' ? 'Ready' : status.instruction}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
