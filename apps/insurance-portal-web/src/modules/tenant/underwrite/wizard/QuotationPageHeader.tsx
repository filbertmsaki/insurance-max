import type { ReactNode } from 'react';
import { PageHeader } from '@/components/shared/PageHeader';

/**
 * Page header shared by the quotation create, edit and view screens. It is
 * the standard PageHeader: the route breadcrumb links back to the list, the
 * badge sits beside the title and actions align right.
 */
export function QuotationPageHeader({
  title,
  badge,
  meta,
  actions,
}: {
  title: string;
  badge?: ReactNode;
  /** Secondary line under the title, such as the quotation number. */
  meta?: ReactNode;
  /** @deprecated The breadcrumb links back to the list. */
  backLabel?: string;
  /** @deprecated The breadcrumb links back to the list. */
  onBack?: () => void;
  actions?: ReactNode;
}) {
  return (
    <PageHeader
      title={title}
      status={badge}
      meta={meta}
      action={actions}
      className="mb-0"
    />
  );
}
