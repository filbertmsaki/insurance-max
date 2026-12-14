/*
 * Badge colour pairs and payment grouping shared by the list cells. Every
 * colour pair meets 4.5:1 contrast.
 */

export type Tone = 'success' | 'warning' | 'danger' | 'neutral' | 'info';

export const TONE_CLASS: Record<Tone, string> = {
  success: 'bg-success-bg text-success',
  warning: 'bg-warning-bg text-warning',
  danger: 'bg-danger-bg text-danger',
  neutral: 'bg-slate-100 text-slate-700',
  info: 'bg-info-bg text-info',
};

export const TONE_TEXT: Record<Tone, string> = {
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  neutral: 'text-slate-600',
  info: 'text-info',
};

export type PaymentState = 'paid' | 'partial' | 'unpaid' | null;

/** PAID / PARTIAL / UNPAID from any payment status value. */
export function paymentStateOf(
  status: string | null | undefined,
): PaymentState {
  const value = (status ?? '').toUpperCase();
  if (!value || value === 'NOT_REQUIRED') return null;
  if (value === 'PAID') return 'paid';
  if (value.startsWith('PARTIAL')) return 'partial';
  if (value === 'REFUNDED' || value === 'CANCELLED') return null;
  return 'unpaid';
}
