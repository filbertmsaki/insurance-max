import type { ReactNode } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Circle,
  Clock,
  PencilLine,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { SetupOverview } from './api';
import { setupStatus, stepTone } from './setupStatus';

type SetupStep = SetupOverview['steps'][number];

export type WizardStage = { title: string; steps: readonly string[] };

const toneIcon = {
  done: Check,
  waiting: Clock,
  attention: AlertCircle,
  draft: PencilLine,
  todo: Circle,
} as const;

export function StepStatusBadge({ item }: { item: SetupStep }) {
  const tone = stepTone(item);
  const Icon = toneIcon[tone];
  return (
    <span className="finance-wizard-status" data-tone={tone}>
      <Icon aria-hidden className="size-3.5" />
      {setupStatus(item)}
    </span>
  );
}

export type WizardMarkerState = 'done' | 'current' | 'attention' | 'todo';

/** The step rail: overall progress, then one entry per stage. */
export function WizardRail({
  label,
  listLabel,
  heading,
  progress,
  progressLabel,
  note,
  children,
}: {
  label: string;
  listLabel?: string;
  heading: ReactNode;
  progress: { value: number; max: number };
  progressLabel: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <nav aria-label={label} className="finance-wizard-rail">
      <div className="space-y-2">
        <p className="text-sm font-semibold">{heading}</p>
        <progress
          className="finance-wizard-progress"
          value={progress.value}
          max={progress.max}
          aria-label={progressLabel}
        />
      </div>
      <ol className="finance-wizard-stages" aria-label={listLabel}>
        {children}
      </ol>
      {note && <p className="text-sm text-[var(--color-text-muted)]">{note}</p>}
    </nav>
  );
}

export function WizardRailStage({
  number,
  title,
  summary,
  state,
  current,
  disabled,
  onSelect,
  children,
}: {
  number: number;
  title: string;
  summary: string;
  state: WizardMarkerState;
  current: boolean;
  disabled: boolean;
  onSelect: () => void;
  children?: ReactNode;
}) {
  return (
    <li className="finance-wizard-stage-item">
      <button
        type="button"
        className="finance-wizard-stage"
        disabled={disabled}
        aria-current={current ? 'step' : undefined}
        aria-label={`${title}, ${summary.toLowerCase()}`}
        onClick={onSelect}
      >
        <span className="finance-wizard-marker" data-state={state} aria-hidden>
          {state === 'done' ? <Check className="size-3.5" /> : number}
        </span>
        <span className="min-w-0 text-left">
          <span className="block font-semibold">{title}</span>
          <span className="block text-xs text-[var(--color-text-muted)]">
            {summary}
          </span>
        </span>
      </button>
      {children}
    </li>
  );
}

/** Heading for the step shown in the main column of a wizard. */
export function WizardStepHeader({
  eyebrow,
  title,
  description,
  status,
}: {
  eyebrow: string;
  title: string;
  description: ReactNode;
  status?: ReactNode;
}) {
  return (
    <header className="finance-form-surface space-y-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-[var(--color-text-muted)]">
        {eyebrow}
      </p>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="text-lg font-semibold">{title}</h2>
        {status}
      </div>
      <p className="text-sm text-[var(--color-text-muted)]">{description}</p>
    </header>
  );
}

export function SetupWizardRail({
  label,
  stages,
  steps,
  selectedId,
  disabled,
  locked,
  onSelect,
  stageComplete,
}: {
  label: string;
  stages: readonly WizardStage[];
  steps: SetupStep[];
  selectedId: string;
  disabled: boolean;
  locked: boolean;
  onSelect: (id: string) => void;
  stageComplete: (tasks: SetupStep[], index: number) => boolean;
}) {
  const reviewed = steps.filter((item) => item.complete).length;
  return (
    <WizardRail
      label={label}
      heading={`${reviewed} of ${steps.length} steps reviewed`}
      progress={{ value: reviewed, max: steps.length }}
      progressLabel="Reviewed setup steps"
      note={locked && 'Save or cancel your changes before changing steps.'}
    >
      {stages.map((stage, index) => {
        const tasks = steps.filter((item) => stage.steps.includes(item.id));
        const current = stage.steps.includes(selectedId);
        const complete = stageComplete(tasks, index);
        const single = tasks.length === 1 ? tasks[0] : undefined;
        const summary = single
          ? setupStatus(single)
          : complete
            ? 'Complete'
            : `${tasks.filter((item) => item.complete).length} of ${tasks.length} reviewed`;
        const attention =
          !complete && tasks.some((item) => stepTone(item) === 'attention');
        return (
          <WizardRailStage
            key={stage.title}
            number={index + 1}
            title={stage.title}
            summary={summary}
            state={
              complete
                ? 'done'
                : current
                  ? 'current'
                  : attention
                    ? 'attention'
                    : 'todo'
            }
            current={current}
            disabled={disabled}
            onSelect={() => {
              const next = tasks.find((item) => !item.complete) ?? tasks[0];
              if (next) onSelect(next.id);
            }}
          >
            {current && tasks.length > 1 && (
              <ol
                className="finance-wizard-tasks"
                aria-label="Tasks in this stage"
              >
                {tasks.map((item) => {
                  const tone = stepTone(item);
                  const Icon = toneIcon[tone];
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="finance-wizard-task"
                        disabled={disabled}
                        aria-current={
                          item.id === selectedId ? 'step' : undefined
                        }
                        onClick={() => onSelect(item.id)}
                      >
                        <Icon
                          aria-hidden
                          data-tone={tone}
                          className="finance-wizard-task-icon"
                        />
                        <span className="min-w-0 text-left">
                          <span className="block">
                            {steps.indexOf(item) + 1}. {item.title}
                          </span>
                          <span className="block text-xs text-[var(--color-text-muted)]">
                            {setupStatus(item)}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </WizardRailStage>
        );
      })}
    </WizardRail>
  );
}

/**
 * One part of a progressive form. While a step is being prepared only one
 * section is open at a time; the rest collapse to a one-line summary that
 * can be reopened. When the step is only being read, every section is open.
 */
export function WizardFormSection({
  index,
  title,
  summary,
  done,
  open,
  collapsible,
  onOpen,
  children,
}: {
  index: number;
  title: string;
  summary: string;
  done: boolean;
  open: boolean;
  collapsible: boolean;
  onOpen: () => void;
  children: ReactNode;
}) {
  const marker = (
    <span
      className="finance-wizard-marker"
      data-state={open && collapsible ? 'current' : done ? 'done' : 'todo'}
      aria-hidden
    >
      {done && !(open && collapsible) ? <Check className="size-3.5" /> : index}
    </span>
  );
  return (
    <section className="finance-wizard-section" data-open={open || undefined}>
      {collapsible ? (
        <button
          type="button"
          className="finance-wizard-section-header"
          aria-expanded={open}
          onClick={onOpen}
        >
          {marker}
          <span className="min-w-0 flex-1 text-left">
            <span className="block font-semibold">{title}</span>
            {!open && (
              <span className="block text-xs text-[var(--color-text-muted)]">
                {summary}
              </span>
            )}
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 shrink-0 transition-transform',
              open && 'rotate-180',
            )}
          />
        </button>
      ) : (
        <h3 className="finance-wizard-section-header">
          {marker}
          <span className="font-semibold">{title}</span>
        </h3>
      )}
      {open && <div className="finance-wizard-section-body">{children}</div>}
    </section>
  );
}
