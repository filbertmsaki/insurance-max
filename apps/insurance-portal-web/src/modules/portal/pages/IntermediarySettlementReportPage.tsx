import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import {
  EmptyState,
  ErrorState,
  TableSkeleton,
} from '@/components/shared/ContentStates';
import { DashboardCard } from '@/components/shared/DashboardCard';
import { SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { portalApi } from '../api';

export function IntermediarySettlementReportPage() {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const reportQuery = useQuery({
    queryKey: ['portal', 'intermediary', 'settlement-report', fromDate, toDate],
    queryFn: () =>
      portalApi.getIntermediarySettlementReport({
        from_date: fromDate || undefined,
        to_date: toDate || undefined,
      }),
  });

  const title = 'Commission settlement report';

  if (reportQuery.isError) {
    return (
      <div className="space-y-5">
        <PageHeader title={title} />
        <ErrorState
          description={getApiErrorMessage(reportQuery.error)}
          onRetry={() => void reportQuery.refetch()}
        />
      </div>
    );
  }

  const report = reportQuery.data;
  const money = (value: string | number) =>
    Number(value ?? 0).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const groups = report?.groups ?? [];
  const loading = reportQuery.isLoading;

  return (
    <div className="space-y-5">
      <PageHeader title={title} />

      <Card className="flex flex-wrap items-end gap-4 p-4">
        <div className="w-full space-y-2 sm:w-48">
          <Label htmlFor="settlement-from">From</Label>
          <Input
            id="settlement-from"
            type="date"
            value={fromDate}
            onChange={(event) => setFromDate(event.target.value)}
          />
        </div>
        <div className="w-full space-y-2 sm:w-48">
          <Label htmlFor="settlement-to">To</Label>
          <Input
            id="settlement-to"
            type="date"
            value={toDate}
            onChange={(event) => setToDate(event.target.value)}
          />
        </div>
        <Button
          variant="outline"
          onClick={() => {
            setFromDate('');
            setToDate('');
          }}
        >
          Clear dates
        </Button>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <DashboardCard
          title="Transactions"
          loading={loading}
          value={report?.totals.transaction_count ?? 0}
        />
        <DashboardCard
          title="Commission"
          loading={loading}
          value={money(report?.totals.commission_amount ?? 0)}
        />
        <DashboardCard
          title="Paid"
          loading={loading}
          value={money(report?.totals.paid_amount ?? 0)}
        />
        <DashboardCard
          title="Outstanding"
          loading={loading}
          value={money(report?.totals.balance_amount ?? 0)}
        />
      </div>

      <SectionCard title="By distribution location and status" flush>
        {loading ? (
          <TableSkeleton rows={4} columns={8} bare />
        ) : groups.length === 0 ? (
          <EmptyState title="No commission transactions found for this period." />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Insurer</TableHead>
                <TableHead>Bank branch</TableHead>
                <TableHead>Sales point</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Count</TableHead>
                <TableHead className="text-right">Commission</TableHead>
                <TableHead className="text-right">Paid</TableHead>
                <TableHead className="text-right">Balance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((group, index) => (
                <TableRow
                  key={`${group.insurer_company_id}-${group.branch_id}-${group.sale_point_id}-${group.status}-${index}`}
                >
                  <TableCell>
                    {group.insurer_name ?? group.insurer_company_id}
                  </TableCell>
                  <TableCell>{group.branch_name}</TableCell>
                  <TableCell>
                    {group.sale_point_name}
                    {group.sale_point_code ? ` (${group.sale_point_code})` : ''}
                  </TableCell>
                  <TableCell>
                    <StatusBadge status={group.status} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {group.transaction_count}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(group.commission_amount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(group.paid_amount)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {money(group.balance_amount)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}
