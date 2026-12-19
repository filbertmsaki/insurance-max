import { Button } from '@/components/ui/button';
import type { SetupOverview } from './api';
import { setupAccess } from './setupAccess';

export function FinanceSetupNextAction({
  overview,
  permissions,
  task,
  disabled,
  resume,
}: {
  overview: SetupOverview;
  permissions: string[];
  task: SetupOverview['steps'][number];
  disabled: boolean;
  resume: () => void;
}) {
  const waiting = task.latest?.state === 'SUBMITTED' && !task.issues.length;
  const releasing = overview.complete;
  const assigned = overview.appointments?.filter(
    (appointment) =>
      appointment.permission === (waiting ? 'REVIEW_CONFIG' : 'PREPARE_CONFIG'),
  );
  const people =
    !releasing && assigned?.length === 1
      ? overview.inventory.people.find(
          (person) => person.binding_id === assigned[0].bindingId,
        )
      : undefined;
  const role = releasing
    ? 'Finance release officer'
    : waiting
      ? 'Finance reviewer'
      : 'Finance preparer';
  const maker =
    !!task.latest &&
    (task.latest.makerSubjectId === overview.viewerIdentity.subjectId ||
      task.latest.makerNaturalPersonId ===
        overview.viewerIdentity.naturalPersonId);
  const access = setupAccess(overview, permissions);
  const canAct = releasing
    ? permissions.includes('finance-foundation:release')
    : waiting
      ? access.canReview &&
        (!maker || !!overview.viewerIdentity.singleUserReview)
      : access.canPrepare;
  const action = releasing
    ? 'Review the release'
    : waiting
      ? 'Review this task'
      : 'Open next task';

  return (
    <section
      aria-label="Next action"
      className="finance-form-surface flex flex-wrap items-center justify-between gap-4"
    >
      <div className="space-y-1">
        <h2 className="font-semibold">
          {releasing ? 'Review and go live' : task.title}
        </h2>
        <p className="text-sm text-muted-foreground">
          {canAct ? 'Next action for ' : 'Waiting for '}
          {people ? `${people.first_name} ${people.last_name} · ${role}` : role}
        </p>
      </div>
      <Button type="button" disabled={disabled} onClick={resume}>
        {canAct ? action : 'View status'}
      </Button>
    </section>
  );
}
