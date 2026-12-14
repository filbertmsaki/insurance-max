import { useMemo, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';

import { EmptyState } from '@/components/shared/ContentStates';
import { DashboardCard } from '@/components/shared/DashboardCard';
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { PageHeader } from '@/components/shared/PageHeader';
import { humanizeStatus } from '@/components/shared/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Switch } from '@/components/ui/switch';
import {
  formatMoney,
  formatNumber,
} from '@/modules/shared/formatting/number-format';

import { analyticsApi, type MetricCompareResponse } from '../api';

type MetricFormState = {
  metricCode: string;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  branchId: string;
  dimensionKey: string;
  dimensionValue: string;
  compareEnabled: boolean;
  comparePeriodStart: string;
  comparePeriodEnd: string;
};

const defaultDates = {
  start: '2026-08-01',
  end: '2026-08-07',
  compareStart: '2026-07-25',
  compareEnd: '2026-07-31',
};

function formatMetricValue(value: string | null, currencyCode?: string | null) {
  if (value === null) {
    return 'No data';
  }

  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return value;
  }

  if (currencyCode) {
    return formatMoney(numeric, currencyCode);
  }

  return formatNumber(numeric, 4);
}

export function AnalyticsMetricsPage() {
  const definitionsQuery = useQuery({
    queryKey: ['analytics', 'metrics', 'definitions'],
    queryFn: analyticsApi.getMetricDefinitions,
  });

  const [form, setForm] = useState<MetricFormState>({
    metricCode: '',
    periodType: 'MONTH',
    periodStart: defaultDates.start,
    periodEnd: defaultDates.end,
    branchId: '',
    dimensionKey: '',
    dimensionValue: '',
    compareEnabled: true,
    comparePeriodStart: defaultDates.compareStart,
    comparePeriodEnd: defaultDates.compareEnd,
  });

  const queryMutation = useMutation({
    mutationFn: (payload: Parameters<typeof analyticsApi.queryMetric>[0]) =>
      analyticsApi.queryMetric(payload),
  });

  const compareMutation = useMutation({
    mutationFn: (payload: Parameters<typeof analyticsApi.compareMetric>[0]) =>
      analyticsApi.compareMetric(payload),
  });

  const selectedDefinition = useMemo(() => {
    return (
      definitionsQuery.data?.find((item) => item.code === form.metricCode) ??
      null
    );
  }, [definitionsQuery.data, form.metricCode]);

  const latestCompareResult =
    compareMutation.data ??
    (queryMutation.data
      ? ({
          primary: queryMutation.data,
          comparison: null,
          delta: null,
        } as unknown as MetricCompareResponse)
      : null);

  const currentValue =
    latestCompareResult?.primary?.values[
      latestCompareResult.primary.values.length - 1
    ] ?? null;
  const comparisonValue =
    compareMutation.data?.comparison.values[
      compareMutation.data.comparison.values.length - 1
    ] ?? null;

  const isBusy = queryMutation.isPending || compareMutation.isPending;

  function updateField<Key extends keyof MetricFormState>(
    key: Key,
    value: MetricFormState[Key],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function handleRun() {
    if (!form.metricCode) {
      return;
    }

    const dimensions =
      form.dimensionKey.trim() && form.dimensionValue.trim()
        ? { [form.dimensionKey.trim()]: form.dimensionValue.trim() }
        : undefined;

    const payload = {
      metricCode: form.metricCode,
      periodType: form.periodType,
      periodStart: form.periodStart,
      periodEnd: form.periodEnd,
      branchId: form.branchId.trim() || undefined,
      dimensions,
      valueKind: 'ACTUAL',
    };

    if (form.compareEnabled) {
      compareMutation.mutate({
        ...payload,
        comparePeriodStart: form.comparePeriodStart,
        comparePeriodEnd: form.comparePeriodEnd,
      });
      return;
    }

    queryMutation.mutate(payload);
  }

  const values = latestCompareResult?.primary.values ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Analytics metrics"
        description="Explore and compare metrics from the governed metric catalogue."
      />

      <div className="grid gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
        <SectionCard title="Metric explorer" className="self-start">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="metric-code">Metric</Label>
              <Select
                value={form.metricCode}
                onValueChange={(value) => updateField('metricCode', value)}
              >
                <SelectTrigger id="metric-code">
                  <SelectValue placeholder="Select a metric" />
                </SelectTrigger>
                <SelectContent>
                  {(definitionsQuery.data ?? []).map((metric) => (
                    <SelectItem key={metric.code} value={metric.code}>
                      {metric.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="metric-period-type">Period</Label>
              <Select
                value={form.periodType}
                onValueChange={(value) => updateField('periodType', value)}
              >
                <SelectTrigger id="metric-period-type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[
                    'DAY',
                    'WEEK',
                    'MONTH',
                    'QUARTER',
                    'YEAR',
                    'ROLLING_30_DAYS',
                    'ROLLING_12_MONTHS',
                  ].map((period) => (
                    <SelectItem key={period} value={period}>
                      {humanizeStatus(period)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <FormField id="metric-branch" label="Branch scope">
              <Input
                placeholder="Optional branch UUID"
                value={form.branchId}
                onChange={(event) => updateField('branchId', event.target.value)}
              />
            </FormField>
            <FormField id="metric-period-start" label="Period start">
              <Input
                type="date"
                value={form.periodStart}
                onChange={(event) => updateField('periodStart', event.target.value)}
              />
            </FormField>
            <FormField id="metric-period-end" label="Period end">
              <Input
                type="date"
                value={form.periodEnd}
                onChange={(event) => updateField('periodEnd', event.target.value)}
              />
            </FormField>
            <FormField id="dimension-key" label="Dimension key">
              <Input
                placeholder="branch_id"
                value={form.dimensionKey}
                onChange={(event) => updateField('dimensionKey', event.target.value)}
              />
            </FormField>
            <FormField id="dimension-value" label="Dimension value">
              <Input
                placeholder="Dimension value"
                value={form.dimensionValue}
                onChange={(event) => updateField('dimensionValue', event.target.value)}
              />
            </FormField>
            <label className="flex items-center justify-between gap-4 border-t border-slate-200 pt-4 text-sm font-medium text-slate-900 sm:col-span-2">
              Compare prior period
              <Switch
                checked={form.compareEnabled}
                onCheckedChange={(checked) =>
                  updateField('compareEnabled', checked === true)
                }
              />
            </label>
            {form.compareEnabled && (
              <>
            <FormField id="compare-period-start" label="Compare start">
              <Input
                type="date"
                value={form.comparePeriodStart}
                onChange={(event) => updateField('comparePeriodStart', event.target.value)}
              />
            </FormField>
            <FormField id="compare-period-end" label="Compare end">
              <Input
                type="date"
                value={form.comparePeriodEnd}
                onChange={(event) => updateField('comparePeriodEnd', event.target.value)}
              />
            </FormField>
              </>
            )}
            <div className="flex justify-end sm:col-span-2">
              <Button
                className="max-sm:w-full"
                onClick={handleRun}
                disabled={!form.metricCode || isBusy}
              >
                {isBusy ? 'Running query...' : 'Run metric query'}
              </Button>
            </div>
          </div>
        </SectionCard>

        <div className="min-w-0 space-y-5">
          {selectedDefinition ? (
            <SectionCard
              title={selectedDefinition.name}
              action={
                <div className="flex flex-wrap gap-1.5">
                  <Badge variant="secondary">
                    {selectedDefinition.category}
                  </Badge>
                  <Badge variant="outline">{selectedDefinition.valueType}</Badge>
                  <Badge variant="outline">
                    v{selectedDefinition.formulaVersion}
                  </Badge>
                  <Badge variant="outline">
                    {selectedDefinition.aggregationType}
                  </Badge>
                </div>
              }
            >
              <div className="space-y-4">
                {selectedDefinition.description ? (
                  <p className="text-sm text-slate-600">
                    {selectedDefinition.description}
                  </p>
                ) : null}
                <KeyValueGrid
                  items={[
                    {
                      label: 'Formula',
                      value: selectedDefinition.formulaDescription,
                    },
                    {
                      label: 'Supported periods',
                      value: selectedDefinition.supportedPeriods.join(', '),
                    },
                    {
                      label: 'Supported dimensions',
                      value:
                        selectedDefinition.supportedDimensions.length > 0
                          ? selectedDefinition.supportedDimensions.join(', ')
                          : 'None',
                    },
                  ]}
                />
              </div>
            </SectionCard>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-3">
            <DashboardCard
              title="Current value"
              value={formatMetricValue(
                currentValue?.value ?? null,
                currentValue?.currencyCode,
              )}
              description={`Freshness: ${currentValue?.freshness ?? 'Not queried'}`}
            />
            <DashboardCard
              title="Comparison value"
              value={formatMetricValue(
                comparisonValue?.value ?? null,
                comparisonValue?.currencyCode,
              )}
            />
            <DashboardCard
              title="Delta"
              value={formatMetricValue(compareMutation.data?.delta ?? null)}
            />
          </div>

          <SectionCard title="Metric values" flush>
            {values.length === 0 ? (
              <EmptyState
                title="No values yet"
                description="Run a metric query to view values, freshness and formula version."
              />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Period</TableHead>
                    <TableHead>Value</TableHead>
                    <TableHead>Freshness</TableHead>
                    <TableHead>Calculated at</TableHead>
                    <TableHead>Formula</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {values.map((value) => (
                    <TableRow key={`${value.metricCode}-${value.periodStart}`}>
                      <TableCell className="whitespace-nowrap">
                        {value.periodStart} to {value.periodEnd}
                      </TableCell>
                      <TableCell className="tabular-nums">
                        {formatMetricValue(value.value, value.currencyCode)}
                      </TableCell>
                      <TableCell>
                        <div className="space-y-1">
                          <Badge variant="outline">{value.freshness}</Badge>
                          {value.freshnessReason && (
                            <p className="text-xs text-slate-500">
                              {value.freshnessReason}
                            </p>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>{value.calculatedAt}</TableCell>
                      <TableCell>v{value.formulaVersion}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
