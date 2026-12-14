import { StatusBadge } from '@/components/shared/StatusBadge';

export function MotorStatusBadge({ status }: { status: string }) {
  const value = status ?? 'ACTIVE';
  const tone =
    value.toUpperCase() === 'ACTIVE'
      ? 'success'
      : value.toUpperCase() === 'INACTIVE'
        ? 'muted'
        : 'danger';
  return <StatusBadge status={value} tone={tone} />;
}
