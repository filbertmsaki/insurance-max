import { StatusBadge } from '@/components/shared/StatusBadge';
import type { CustomerStatus } from '../types';

export function CustomerStatusBadge({ status }: { status: CustomerStatus }) {
  return (
    <StatusBadge
      status={status}
      tone={
        status === 'BLACKLISTED'
          ? 'danger'
          : status === 'MERGED'
            ? 'info'
            : undefined
      }
    />
  );
}
