import { StatusBadge, type StatusTone } from '@/components/shared/StatusBadge';
import type { TiramisSubmissionStatus } from '../types';

const tones: Record<string, StatusTone> = {
  DRAFT: 'muted',
  VALIDATED: 'info',
  SUBMITTED_TO_TIRAMIS: 'info',
  SENT_TO_TIRA: 'info',
  ACK_SUCCESS: 'success',
  ACK_FAILED: 'danger',
  WAITING_FINAL_RESPONSE: 'warning',
  FINAL_SUCCESS: 'success',
  FINAL_FAILED: 'danger',
  FINAL_CALLBACK_OVERDUE: 'warning',
  COMPLETED: 'success',
  FAILED: 'danger',
  CALLBACK_REJECTED: 'danger',
  RETRY_PENDING: 'warning',
  RETRYING: 'info',
  RETRY_EXHAUSTED: 'danger',
  UNKNOWN: 'muted',
};

export function TiramisStatusBadge({
  status,
}: {
  status: TiramisSubmissionStatus | string;
}) {
  const normalized = String(status || 'UNKNOWN').toUpperCase();
  return <StatusBadge status={normalized} tone={tones[normalized]} />;
}
