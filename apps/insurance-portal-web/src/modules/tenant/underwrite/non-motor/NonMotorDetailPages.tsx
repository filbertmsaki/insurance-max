import { lazy, Suspense } from 'react';
import { useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { ErrorState, TableSkeleton } from '@/components/shared/ContentStates';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { formatDateTime } from '@/components/shared/detailFormat';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { nonMotorApi } from '../api';
import { UnderwriteRecordGate } from '../components/UnderwriteRecordGate';
import { underwriteKeys } from '../hooks';
import type { RiskDetailsView, RiskFieldDefinition } from '../types';
import { formatRiskValue, groupRiskFields } from './riskFields';
import { quotationDocumentsKey } from './useNonMotorDocuments';

const QuotationDetailPage = lazy(() =>
  import('@/modules/tenant/quotations/pages/QuotationDetailPage').then(
    (module) => ({ default: module.QuotationDetailPage }),
  ),
);
const PolicyDetailPage = lazy(() =>
  import('@/modules/tenant/policies/pages/PolicyDetailPage').then((module) => ({
    default: module.PolicyDetailPage,
  })),
);

function RiskDetailsPanel({
  details,
  loading,
  error,
  onRetry,
}: {
  details: RiskDetailsView | null | undefined;
  loading: boolean;
  error: unknown;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <SectionCard title="Risk details">
        <ErrorState onRetry={onRetry} />
      </SectionCard>
    );
  }
  if (loading) {
    return (
      <SectionCard title="Risk details">
        <TableSkeleton rows={2} columns={3} />
      </SectionCard>
    );
  }

  // What was captured is shown against the schema it was captured with.
  const fields: RiskFieldDefinition[] = details?.schema_snapshot?.length
    ? details.schema_snapshot
    : (details?.fields ?? []);
  const general = [
    { label: 'Risk location', value: details?.risk_location || '—' },
    {
      label: 'Limit of liability',
      value:
        details?.limit_of_liability == null
          ? '—'
          : details.limit_of_liability.toLocaleString(undefined, {
              minimumFractionDigits: 2,
            }),
    },
  ];

  return (
    <SectionCard
      title="Risk details"
      description={
        details?.updated_at
          ? `Last updated ${formatDateTime(details.updated_at)}`
          : 'No class-specific risk details were captured.'
      }
    >
      <div className="space-y-5">
        <KeyValueGrid items={general} />
        {groupRiskFields(fields).map((group) => (
          <div key={group.section} className="space-y-2">
            <h3 className="text-sm font-semibold text-slate-900">
              {group.section}
            </h3>
            <KeyValueGrid
              items={group.fields.map((field) => ({
                label: field.label,
                value: formatRiskValue(
                  field,
                  details?.risk_data?.[field.field_key],
                ),
              }))}
            />
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

function QuotationDocumentsPanel({ quotationId }: { quotationId: string }) {
  const documents = useQuery({
    queryKey: quotationDocumentsKey(quotationId),
    queryFn: () => nonMotorApi.getQuotationDocuments(quotationId),
  });
  const items = documents.data ?? [];

  return (
    <SectionCard title="Documents" flush>
      {documents.isLoading ? (
        <TableSkeleton rows={1} columns={3} bare />
      ) : items.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500">
          No documents attached.
        </p>
      ) : (
        <ul className="divide-y divide-slate-200">
          {items.map((document) => (
            <li
              key={document.id}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-5 py-3 text-sm"
            >
              <span className="flex min-w-0 items-center gap-2">
                <FileText
                  className="h-4 w-4 shrink-0 text-slate-500"
                  aria-hidden="true"
                />
                <span className="truncate">
                  {document.title || document.file_name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2 text-xs text-slate-500">
                <StatusBadge status={document.status} />
                {formatDateTime(document.uploaded_at)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

/** Non-Motor quotation: risk details and documents, then the shared screen. */
export function NonMotorQuotationDetailPage() {
  const { id } = useParams<{ id: string }>();
  const details = useQuery({
    queryKey: [...underwriteKeys.all, 'non-motor', 'risk-details', id ?? ''],
    queryFn: () => nonMotorApi.getRiskDetails(id!),
    enabled: Boolean(id),
  });

  return (
    <UnderwriteRecordGate kind="quotation">
      <Suspense fallback={<TableSkeleton />}>
        {/* Summary header first, then the risk panels, then the tabs. */}
        <QuotationDetailPage
          belowHeader={
            <div className="grid gap-4 xl:grid-cols-3">
              <div className="xl:col-span-2">
                <RiskDetailsPanel
                  details={details.data}
                  loading={details.isLoading}
                  error={details.error}
                  onRetry={() => void details.refetch()}
                />
              </div>
              <QuotationDocumentsPanel quotationId={id!} />
            </div>
          }
        />
      </Suspense>
    </UnderwriteRecordGate>
  );
}

/** Non-Motor policy: the risk as quoted, then the shared policy screen. */
export function NonMotorPolicyDetailPage() {
  const { id } = useParams<{ id: string }>();
  const details = useQuery({
    queryKey: [...underwriteKeys.all, 'non-motor', 'policy-risk', id ?? ''],
    queryFn: () => nonMotorApi.getPolicyRiskDetails(id!),
    enabled: Boolean(id),
  });

  return (
    <UnderwriteRecordGate kind="policy">
      <Suspense fallback={<TableSkeleton />}>
        <PolicyDetailPage
          storedBusinessLine="NON_MOTOR"
          insuredItems={
            <RiskDetailsPanel
              details={details.data}
              loading={details.isLoading}
              error={details.error}
              onRetry={() => void details.refetch()}
            />
          }
        />
      </Suspense>
    </UnderwriteRecordGate>
  );
}
