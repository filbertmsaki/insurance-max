import { useNavigate, useParams } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { ClaimsPermissions } from '@insurance-max/contracts';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  DateCell,
  ListPage,
  ToneBadge,
  TwoLineCell,
  type FilterDef,
  type ListColumn,
  type RowAction,
  type Tone,
} from '@/components/list-page';
import {
  CLAIM_STATUSES,
  CLAIM_STATUS_META,
  getClaimQueueMeta,
  type ClaimQueueMeta,
} from '../constants';
import { claimsApi } from '../api';
import { claimsKeys } from '../hooks';
import { claimsPaths } from '../paths';
import type { ClaimListItem, ClaimListParams, ClaimStatus } from '../types';
import { claimCustomerName, formatClaimDate, formatClaimMoney } from '../utils';

const EDITABLE = new Set(['DRAFT', 'NOTIFICATION_FAILED']);

/** Claim status on the list page's badge scale. */
function statusOf(status: ClaimStatus) {
  const meta = CLAIM_STATUS_META[status];
  const tone: Tone =
    meta?.tone === 'muted'
      ? 'neutral'
      : meta?.tone === 'primary'
        ? 'info'
        : (meta?.tone ?? 'neutral');
  return { label: meta?.label ?? status, tone };
}

function reference(row: ClaimListItem) {
  return row.claim_reference_number
    ? `TIRA ${row.claim_reference_number}`
    : row.claim_notification_number;
}

const COLUMNS: ListColumn<ClaimListItem>[] = [
  {
    key: 'claim_no',
    header: 'Claim',
    sortKey: 'claim_no',
    mandatory: true,
    className: 'min-w-[150px]',
    cell: (row) => (
      <span className="whitespace-nowrap font-semibold">{row.claim_no}</span>
    ),
    secondary: (row) => (
      <span className="text-xs text-slate-600">{reference(row)}</span>
    ),
  },
  {
    key: 'policy',
    header: 'Policy',
    hideOnTablet: true,
    className: 'min-w-[140px]',
    cell: (row) => (
      <TwoLineCell
        main={row.policy?.policy_no ?? '—'}
        secondary={row.cover_note_reference_number ?? undefined}
      />
    ),
  },
  {
    key: 'customer',
    header: 'Customer',
    mandatory: true,
    className: 'min-w-[160px] max-w-[240px]',
    cell: (row) => claimCustomerName(row.customer),
  },
  {
    key: 'loss',
    header: 'Loss',
    sortKey: 'loss',
    className: 'min-w-[140px]',
    cell: (row) => (
      <TwoLineCell
        main={row.loss_nature ?? row.loss_type ?? '—'}
        secondary={formatClaimDate(row.loss_date)}
      />
    ),
  },
  {
    key: 'created_at',
    header: 'Registered',
    sortKey: 'created_at',
    className: 'min-w-[96px]',
    cell: (row) => <DateCell value={row.created_at} />,
  },
  {
    key: 'status',
    header: 'Status',
    sortKey: 'status',
    mandatory: true,
    className: 'min-w-[140px]',
    cell: (row) => {
      const status = statusOf(row.status);
      return <ToneBadge tone={status.tone}>{status.label}</ToneBadge>;
    },
  },
  {
    key: 'branch',
    header: 'Branch',
    hideOnTablet: true,
    cell: (row) => row.branch?.name ?? '—',
  },
  {
    key: 'estimated_amount',
    header: 'Estimated',
    sortKey: 'estimated_amount',
    align: 'right',
    className: 'min-w-[120px]',
    cell: (row) => (
      <span className="tabular-nums">
        {formatClaimMoney(row.estimated_amount, row.currency_code)}
      </span>
    ),
  },
];

function ClaimsList({ queue }: { queue: ClaimQueueMeta | null }) {
  const navigate = useNavigate();
  const hasPermission = useAuthStore((state) => state.hasPermission);
  const canCreate = hasPermission(ClaimsPermissions.CREATE);
  const canEdit = hasPermission(ClaimsPermissions.UPDATE);
  const title = queue?.title ?? 'All claims';

  const filters: FilterDef[] = [
    {
      kind: 'select',
      key: 'status',
      label: 'Status',
      allLabel: 'All statuses',
      options: (queue?.statuses ?? CLAIM_STATUSES).map((status) => ({
        value: status,
        label: CLAIM_STATUS_META[status].label,
      })),
    },
    {
      kind: 'date-range',
      fromKey: 'from',
      toKey: 'to',
      label: 'Date registered',
    },
  ];

  const rowActions: RowAction<ClaimListItem>[] = [
    {
      label: 'Edit claim',
      icon: Pencil,
      hidden: (row) => !canEdit || !EDITABLE.has(row.status),
      onSelect: (row) => navigate(claimsPaths.edit(row.id)),
    },
  ];

  return (
    <ListPage<ClaimListItem>
      entity="claim"
      noun={{ one: 'claim', many: 'claims' }}
      title={title}
      breadcrumb={[
        { label: 'Claims', href: claimsPaths.root },
        { label: title },
      ]}
      primaryAction={
        canCreate
          ? { label: 'New claim', onClick: () => navigate(claimsPaths.create) }
          : undefined
      }
      queryKey={[...claimsKeys.lists(), queue?.queue ?? 'all']}
      stateKey={`claims-${queue?.queue ?? 'all'}`}
      fetchRows={async (query, signal) => {
        const page = await claimsApi.list(
          {
            page: query.page,
            limit: query.limit,
            search: query.search,
            sortBy: query.sortBy,
            sortOrder: query.sortOrder,
            ...query.filters,
            ...(queue ? { queue: queue.queue } : {}),
          } as ClaimListParams,
          signal,
        );
        return { rows: page.data, total: page.pagination.total };
      }}
      filters={filters}
      columns={COLUMNS}
      rowActions={rowActions}
      mobileRow={(row) => {
        const status = statusOf(row.status);
        return {
          title: row.claim_no,
          subtitle: `${claimCustomerName(row.customer)} · ${row.policy?.policy_no ?? 'No policy'}`,
          amount: formatClaimMoney(row.estimated_amount, row.currency_code),
          status,
          issued: row.created_at,
          ariaLabel: `Claim ${row.claim_no}, ${claimCustomerName(row.customer)}, ${status.label}`,
        };
      }}
      rowId={(row) => row.id}
      getRowHref={(row) => claimsPaths.detail(row.id)}
      searchPlaceholder="Search claim, TIRA ref, policy or customer"
      defaultSort={{ key: 'created_at', order: 'DESC' }}
    />
  );
}

export function ClaimsListPage() {
  return <ClaimsList queue={null} />;
}

/** One page for every stage menu; `:queue` selects the filtered view. */
export function ClaimQueuePage() {
  const { queue } = useParams<{ queue: string }>();
  const meta = getClaimQueueMeta(queue);

  if (!meta) {
    return (
      <p className="py-12 text-center text-sm text-slate-500">
        Unknown claim queue.
      </p>
    );
  }

  return <ClaimsList key={meta.queue} queue={meta} />;
}
