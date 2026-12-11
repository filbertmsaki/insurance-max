import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/PageHeader';
import {
  DataTable,
  useServerTable,
  type Column,
} from '@/components/data-table';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { financeApi, financeTableApi } from '../api';
import type { FinanceReconciliationBatch } from '../types';
import { FinanceStatusBadge, formatMoney } from '../components';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage, parseApiError } from '@/lib/api-error';

export function FinanceReconciliationPage() {
  const permissions = useAuthStore(
    (store) => store.authorizationContext?.permissions,
  );
  return (
    <div className="space-y-6">
      <PageHeader
        title="Payment reconciliation"
        description="Import, match, approve, and post provider settlement batches."
      />
      {permissions?.includes('finance-foundation:read') && (
        <Link
          className="underline"
          to="/apps/finance/cash-bank?view=payment-batches"
        >
          Open in Cash and bank
        </Link>
      )}
      <PaymentBatchReconciliation />
    </div>
  );
}

export function PaymentBatchReconciliation({
  cashBook,
}: {
  cashBook?: string;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const identity = useAuthStore((store) => store.authorizationContext);
  const canCreate = identity?.permissions.includes('reconciliation:create');
  const queryKey = [
    'finance',
    'reconciliation',
    'batches',
    identity?.sessionId,
    identity?.companyId,
    identity?.authorizationVersion,
  ];
  const openBatch = (id: string) =>
    navigate(`/apps/finance/reconciliation/${id}`, {
      state: cashBook === undefined ? undefined : { cashBook },
    });
  const [providerCode, setProviderCode] = useState('BANK');
  const [statementDate, setStatementDate] = useState('');
  const [currencyCode, setCurrencyCode] = useState('TZS');
  const { tableProps, query } = useServerTable<FinanceReconciliationBatch>({
    queryKey,
    fetcher: (params, signal) =>
      financeTableApi.reconciliationBatches(params, signal),
    defaultSortBy: 'created_at',
  });
  const loadError = query.error ? parseApiError(query.error) : null;

  const columns: Column<FinanceReconciliationBatch>[] = [
    {
      key: 'batch_no',
      header: 'Batch',
      sortable: true,
      cell: (row) => (
        <span className="font-medium text-slate-900">{row.batch_no}</span>
      ),
    },
    {
      key: 'provider_code',
      header: 'Provider',
      sortable: true,
      cell: (row) => row.provider_code,
    },
    {
      key: 'statement_date',
      header: 'Statement date',
      sortable: true,
      cell: (row) => row.statement_date,
    },
    {
      key: 'statement_total',
      header: 'Statement total',
      sortable: true,
      cell: (row) => formatMoney(row.statement_total, row.currency_code),
    },
    {
      key: 'status',
      header: 'Status',
      sortable: true,
      cell: (row) => <FinanceStatusBadge status={row.status} />,
    },
    {
      key: 'actions',
      header: 'Action',
      cell: (row) => (
        <Button size="sm" variant="outline" onClick={() => openBatch(row.id)}>
          Open
        </Button>
      ),
    },
  ];

  const createMutation = useMutation({
    mutationFn: () =>
      financeApi.createReconciliationBatch({
        provider_code: providerCode,
        statement_date: statementDate,
        currency_code: currencyCode,
      }),
    onSuccess: (batch) => {
      queryClient.invalidateQueries({
        queryKey,
      });
      openBatch(batch.id);
    },
  });

  return (
    <section aria-label="Payment batch reconciliation" className="space-y-6">
      {canCreate && loadError?.status !== 403 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Create payment batch</CardTitle>
          </CardHeader>
          <CardContent className="grid min-w-0 items-end gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="grid min-w-0 gap-1">
              <Label htmlFor="provider-code">Provider code</Label>
              <Input
                id="provider-code"
                value={providerCode}
                onChange={(event) =>
                  setProviderCode(event.target.value.toUpperCase())
                }
              />
            </div>
            <div className="grid min-w-0 gap-1">
              <Label htmlFor="statement-date">Statement date</Label>
              <Input
                id="statement-date"
                type="date"
                value={statementDate}
                onChange={(event) => setStatementDate(event.target.value)}
              />
            </div>
            <div className="grid min-w-0 gap-1">
              <Label htmlFor="currency-code">Currency</Label>
              <Input
                id="currency-code"
                value={currencyCode}
                onChange={(event) =>
                  setCurrencyCode(event.target.value.toUpperCase())
                }
              />
            </div>
            <div className="finance-form-actions col-span-full border-t border-slate-100 pt-3">
              <Button
                onClick={() => createMutation.mutate()}
                disabled={createMutation.isPending || !statementDate}
              >
                {createMutation.isPending ? 'Creating...' : 'Create Batch'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
      {createMutation.isError && (
        <p role="alert">{getApiErrorMessage(createMutation.error)}</p>
      )}

      <DataTable
        {...tableProps}
        error={loadError?.message}
        columns={columns}
        searchPlaceholder="Search batches"
        showColumnVisibility={false}
      />
    </section>
  );
}
