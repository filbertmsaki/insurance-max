import { StatusBadge } from '@/components/shared/StatusBadge';

export function SubjectMatterStatusBadge({
  status,
}: {
  status: string | null | undefined;
}) {
  const value = status ?? 'ACTIVE';
  const tone = value.toUpperCase() === 'ACTIVE' ? 'success' : 'muted';
  return <StatusBadge status={value} tone={tone} />;
}
