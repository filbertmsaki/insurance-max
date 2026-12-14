import { Badge } from '@/components/ui/badge';
import type { UserStatus } from '@/types';

export type StatusTone = 'success' | 'warning' | 'danger' | 'info' | 'muted';

/*
 * One colour language for record states across the application:
 *   success: complete or in force; warning: needs attention or in progress;
 *   danger: failed, rejected or blocked; info: submitted or awaiting others;
 *   muted: draft, inactive or closed.
 */
const TONES: Record<string, StatusTone> = {
  active: 'success',
  approved: 'success',
  completed: 'success',
  complete: 'success',
  confirmed: 'success',
  connected: 'success',
  enabled: 'success',
  issued: 'success',
  paid: 'success',
  posted: 'success',
  reconciled: 'success',
  resolved: 'success',
  settled: 'success',
  success: 'success',
  successful: 'success',
  succeeded: 'success',
  trusted: 'success',
  verified: 'success',
  in_force: 'success',
  accepted: 'success',
  delivered: 'success',
  healthy: 'success',
  live: 'success',
  open: 'info',
  submitted: 'info',
  sent: 'info',
  queued: 'info',
  scheduled: 'info',
  in_review: 'info',
  under_review: 'info',
  awaiting_approval: 'info',
  pending_approval: 'info',
  quoted: 'info',
  processing: 'info',
  in_progress: 'warning',
  pending: 'warning',
  partial: 'warning',
  partially_paid: 'warning',
  unpaid: 'warning',
  due: 'warning',
  expiring: 'warning',
  expiring_soon: 'warning',
  suspended: 'warning',
  on_hold: 'warning',
  retrying: 'warning',
  warning: 'warning',
  degraded: 'warning',
  overdue: 'danger',
  failed: 'danger',
  failure: 'danger',
  error: 'danger',
  rejected: 'danger',
  declined: 'danger',
  revoked: 'danger',
  locked: 'danger',
  blocked: 'danger',
  cancelled: 'danger',
  canceled: 'danger',
  voided: 'danger',
  void: 'danger',
  terminated: 'danger',
  disconnected: 'danger',
  draft: 'muted',
  inactive: 'muted',
  disabled: 'muted',
  closed: 'muted',
  expired: 'muted',
  archived: 'muted',
  lapsed: 'muted',
  reversed: 'muted',
  not_required: 'muted',
  unknown: 'muted',
};

const LABELS: Record<string, string> = {
  in_force: 'In force',
};

/** "PENDING_APPROVAL" → "Pending approval". */
// eslint-disable-next-line react-refresh/only-export-components -- shared formatter for status labels
export function humanizeStatus(status: string): string {
  const key = status
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  if (LABELS[key]) return LABELS[key];
  const words = key.replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// eslint-disable-next-line react-refresh/only-export-components -- shared tone lookup for status displays
export function statusTone(status: string | null | undefined): StatusTone {
  const key = (status ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return TONES[key] ?? 'muted';
}

interface StatusBadgeProps {
  status: UserStatus | string;
  /** Overrides the label derived from the status value. */
  label?: string;
  /** Overrides the tone derived from the status value. */
  tone?: StatusTone;
  className?: string;
}

export function StatusBadge({
  status,
  label,
  tone,
  className,
}: StatusBadgeProps) {
  return (
    <Badge variant={tone ?? statusTone(status)} className={className}>
      {label ?? humanizeStatus(status)}
    </Badge>
  );
}
