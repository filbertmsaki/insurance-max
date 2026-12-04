import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { setupApi, type SetupOverview } from './api';
import type { FoundationScope } from '../foundation/api';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';

export function OperatingBook({
  overview,
  scope,
  canRelease,
  busy,
  run,
  guided = false,
}: {
  overview: SetupOverview;
  scope: FoundationScope;
  canRelease: boolean;
  busy: boolean;
  run: (work: () => Promise<unknown>) => void;
  guided?: boolean;
}) {
  const [releaseId, setRelease] = useState(''),
    [reason, setReason] = useState('');
  const operating = overview.operating,
    active = operating?.activation,
    releases = operating?.approvedReleases ?? [];
  const release =
      releases.find((r) => r.id === releaseId) ??
      (releases.length === 1 ? releases[0] : undefined),
    final = overview.steps.find((s) => s.id === 'G04-10')?.latest;
  return (
    <section className="space-y-4 rounded border p-4">
      <h2 className="font-semibold">
        Book activation for {overview.inventory.book.book_code}
      </h2>
      <p role="status">
        {active
          ? (active.current ? 'Active ' : 'On hold ') +
            active.bookRole.toLowerCase() +
            ' book · ' +
            active.startsOn +
            ' through ' +
            active.endsBefore +
            ' (exclusive)'
          : 'Awaiting book activation'}
      </p>
      {!active && (
        <p className="text-sm text-slate-600">
          {!overview.complete
            ? 'Complete and review the setup steps to continue.'
            : overview.completionMeaning === 'DEMONSTRATION_ONLY'
              ? 'Complete the setup with company evidence before activation.'
              : !releases.length
                ? 'Prepare and approve a live release in Ledger evidence below.'
                : 'Select the approved release and enter a reason to activate the book.'}
        </p>
      )}
      {guided && active?.current && (
        <p className="text-sm">
          {operating?.deployment?.action === 'ENABLE'
            ? 'Live ledger enabled'
            : 'Live ledger awaiting enablement'}
        </p>
      )}
      {canRelease &&
        operating &&
        (!guided || (!active && overview.complete && !!release)) && (
          <div className="grid max-w-xl gap-3">
            {!active && (
              <label className="finance-field">
                Approved live release
                <NativeSelect
                  containerClassName="finance-select"
                  value={release?.id ?? ''}
                  onChange={(e) => setRelease(e.target.value)}
                >
                  <option value="">Select a release…</option>
                  {releases.map((r) => (
                    <option key={r.id} value={r.id}>
                      Version {r.version} · {r.startsOn} to {r.endsBefore}
                    </option>
                  ))}
                </NativeSelect>
              </label>
            )}
            <label className="finance-field">
              Decision reason
              <Textarea
                value={reason}
                maxLength={2000}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            {active ? (
              <Button
                disabled={busy || !reason.trim()}
                onClick={() =>
                  run(() =>
                    setupApi.withdrawBook(scope, active.id, reason.trim()),
                  )
                }
              >
                Withdraw book activation
              </Button>
            ) : (
              <Button
                disabled={
                  busy ||
                  !reason.trim() ||
                  !release ||
                  !final ||
                  !overview.complete ||
                  overview.completionMeaning === 'DEMONSTRATION_ONLY'
                }
                onClick={() => {
                  if (release && final)
                    run(() =>
                      setupApi.activateBook(
                        scope,
                        final,
                        release,
                        reason.trim(),
                      ),
                    );
                }}
              >
                Activate reviewed book
              </Button>
            )}
          </div>
        )}
    </section>
  );
}
