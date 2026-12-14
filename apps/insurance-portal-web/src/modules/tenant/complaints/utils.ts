import type { StatusTone } from '@/components/shared/StatusBadge';

/** Maps a complaint status onto the shared status tones. */
export function complaintTone(value?: string | null): StatusTone {
  const normalized = String(value ?? '').toUpperCase();
  if (['RESOLVED', 'CLOSED'].includes(normalized)) return 'success';
  if (['CANCELLED', 'REJECTED'].includes(normalized)) return 'danger';
  if (['ESCALATED', 'APPEAL'].some((term) => normalized.includes(term)))
    return 'danger';
  if (
    ['OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS'].some((term) =>
      normalized.includes(term),
    )
  )
    return 'warning';
  return 'info';
}

export function formatComplaintDate(value?: string | null) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}
