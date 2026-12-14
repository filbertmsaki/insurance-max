import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  displayPercentageFromRate,
  rateFromDisplayPercentage,
} from '@insurance-max/portal-shared/utils/pricing-calculation.util';
import {
  Plus,
  Pencil,
  Trash2,
  ChevronDown,
  ChevronRight,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/form';
import { Textarea } from '@/components/ui/textarea';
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
import { PageHeader } from '@/components/shared/PageHeader';
import { ConfirmDialog } from '@/components/shared/ConfirmDialog';
import { ActionMenu } from '@/components/shared/ActionMenu';
import { SectionCard } from '@/components/shared/DetailSections';
import { EmptyState } from '@/components/shared/ContentStates';
import { StatusBadge, humanizeStatus } from '@/components/shared/StatusBadge';
import type { BadgeProps } from '@/components/ui/badge';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  useAllActiveProducts,
  useRisksByProduct,
  useRuleList,
  useCreateRule,
  useUpdateRule,
  useDeleteRule,
  useConditionsByRule,
  useCreateCondition,
  useUpdateCondition,
  useDeleteCondition,
  useAllFactors,
} from '@/modules/tenant/product-engine/hooks';
import type {
  RiskRatingRule,
  RiskRuleCondition,
  RateType,
  ConditionOperator,
  PricingRateBookStatus,
} from '@/types/product-engine';

// ─── Constants ────────────────────────────────────────────────────────────────

const RATE_TYPES: RateType[] = [
  'PERCENTAGE',
  'FIXED',
  'PERCENTAGE_PLUS_FIXED',
  'PERCENTAGE_PLUS_PER_UNIT',
  'PER_UNIT',
  'FORMULA',
];
/** FORMULA is legacy shorthand only — the backend rejects it for NEW rules. */
const CREATABLE_RATE_TYPES: RateType[] = RATE_TYPES.filter(
  (t) => t !== 'FORMULA',
);
const OPERATORS: ConditionOperator[] = [
  'EQUALS',
  'NOT_EQUALS',
  'GREATER_THAN',
  'GREATER_THAN_OR_EQUAL',
  'LESS_THAN',
  'LESS_THAN_OR_EQUAL',
  'BETWEEN',
  'IN',
  'NOT_IN',
];

// ─── Schemas ─────────────────────────────────────────────────────────────────

const ruleSchema = z.object({
  rule_name: z.string().min(1).max(150),
  rate_type: z.enum([
    'PERCENTAGE',
    'FIXED',
    'PERCENTAGE_PLUS_FIXED',
    'PERCENTAGE_PLUS_PER_UNIT',
    'PER_UNIT',
    'FORMULA',
  ]),
  percentage_rate: z.number().nullable().optional(),
  fixed_amount: z.number().nullable().optional(),
  per_unit_amount: z.number().nullable().optional(),
  per_unit_factor_code: z.string().nullable().optional(),
  minimum_amount: z.number().nullable().optional(),
  maximum_amount: z.number().nullable().optional(),
  max_discount_rate: z.number().nullable().optional(),
  max_discount_amount: z.number().nullable().optional(),
  discount_approval_threshold_rate: z.number().nullable().optional(),
  discount_approval_threshold_amount: z.number().nullable().optional(),
  max_loading_rate: z.number().nullable().optional(),
  max_loading_amount: z.number().nullable().optional(),
  loading_approval_threshold_rate: z.number().nullable().optional(),
  loading_approval_threshold_amount: z.number().nullable().optional(),
  adjustment_effective_from: z.string().nullable().optional(),
  adjustment_effective_to: z.string().nullable().optional(),
  formula: z.string().nullable().optional(),
  priority: z.number().int().min(1),
  is_active: z.boolean(),
});
type RuleFormValues = z.infer<typeof ruleSchema>;

const conditionSchema = z.object({
  factor_code: z.string().min(1, 'Factor is required'),
  operator: z.enum([
    'EQUALS',
    'NOT_EQUALS',
    'GREATER_THAN',
    'GREATER_THAN_OR_EQUAL',
    'LESS_THAN',
    'LESS_THAN_OR_EQUAL',
    'BETWEEN',
    'IN',
    'NOT_IN',
  ]),
  value_from: z.string().min(1, 'Value is required'),
  value_to: z.string().optional(),
  logical_operator: z.enum(['AND', 'OR']),
});
type ConditionFormValues = z.infer<typeof conditionSchema>;

// ─── Helpers ─────────────────────────────────────────────────────────────────

const RATE_TYPE_VARIANTS: Record<RateType, BadgeProps['variant']> = {
  PERCENTAGE: 'primary',
  FIXED: 'muted',
  PERCENTAGE_PLUS_FIXED: 'info',
  PERCENTAGE_PLUS_PER_UNIT: 'info',
  PER_UNIT: 'warning',
  FORMULA: 'outline',
};

function RateTypeBadge({ type }: { type: RateType }) {
  return <Badge variant={RATE_TYPE_VARIANTS[type]}>{type}</Badge>;
}

function rateValueSummary(rule: RiskRatingRule): string {
  switch (rule.rate_type) {
    case 'PERCENTAGE':
      return `${displayPercentageFromRate(rule.percentage_rate ?? 0)}%`;
    case 'FIXED':
      return `${rule.fixed_amount ?? 0}`;
    case 'PERCENTAGE_PLUS_FIXED':
      return `${displayPercentageFromRate(rule.percentage_rate ?? 0)}% + ${rule.fixed_amount ?? 0}`;
    case 'PERCENTAGE_PLUS_PER_UNIT':
      return `${displayPercentageFromRate(rule.percentage_rate ?? 0)}% + ${rule.per_unit_amount ?? 0} per ${rule.per_unit_factor_code ?? 'unit'}`;
    case 'PER_UNIT':
      return `${rule.per_unit_amount ?? 0} per ${rule.per_unit_factor_code ?? 'unit'}`;
    case 'FORMULA':
      return rule.formula ?? '—';
    default:
      return '—';
  }
}

// ─── Conditions sub-panel ─────────────────────────────────────────────────────

function ConditionsPanel({
  rule,
  canUpdate,
}: {
  rule: RiskRatingRule;
  canUpdate: boolean;
}) {
  const { data: conditions = [], isLoading } = useConditionsByRule(rule.id);
  const { data: allFactors = [] } = useAllFactors();
  const createMutation = useCreateCondition();
  const updateMutation = useUpdateCondition();
  const deleteMutation = useDeleteCondition();
  const [deleteItem, setDeleteItem] = useState<RiskRuleCondition | null>(null);
  const [editingItem, setEditingItem] = useState<RiskRuleCondition | null>(
    null,
  );

  const condForm = useForm<ConditionFormValues>({
    resolver: zodResolver(conditionSchema),
    defaultValues: {
      factor_code: '',
      operator: 'EQUALS',
      value_from: '',
      value_to: '',
      logical_operator: 'AND',
    },
  });
  const watchedOp = useWatch({
    control: condForm.control,
    name: 'operator',
  });
  const isBetween = watchedOp === 'BETWEEN';

  function addCondition(values: ConditionFormValues) {
    const payload = {
      factor_code: values.factor_code,
      operator: values.operator,
      value_from: values.value_from,
      value_to: isBetween ? (values.value_to ?? null) : null,
      logical_operator: values.logical_operator,
    };

    if (editingItem) {
      updateMutation.mutate(
        { id: editingItem.id, ruleId: rule.id, data: payload },
        {
          onSuccess: () => {
            condForm.reset();
            setEditingItem(null);
          },
        },
      );
    } else {
      createMutation.mutate(
        { rule_id: rule.id, ...payload },
        { onSuccess: () => condForm.reset() },
      );
    }
  }

  return (
    <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-5 py-4">
      <p className="text-[13px] font-semibold text-slate-900">Conditions</p>

      {isLoading ? (
        <Skeleton className="h-20 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>Factor code</TableHead>
              <TableHead>Operator</TableHead>
              <TableHead>Value from</TableHead>
              <TableHead>Value to</TableHead>
              <TableHead>Logic</TableHead>
              {canUpdate && <TableHead className="w-20" />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {conditions.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={canUpdate ? 6 : 5}
                  className="py-4 text-center text-slate-500"
                >
                  No conditions — this rule always applies.
                </TableCell>
              </TableRow>
            ) : (
              conditions.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-mono text-xs">
                    {c.factor_code}
                  </TableCell>
                  <TableCell>{c.operator}</TableCell>
                  <TableCell>{c.value_from}</TableCell>
                  <TableCell>{c.value_to ?? '—'}</TableCell>
                  <TableCell>
                    <Badge variant="outline">{c.logical_operator}</Badge>
                  </TableCell>
                  {canUpdate && (
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          aria-label={`Edit condition on ${c.factor_code}`}
                          onClick={() => {
                            setEditingItem(c);
                            condForm.reset({
                              factor_code: c.factor_code,
                              operator: c.operator,
                              value_from: c.value_from ?? '',
                              value_to: c.value_to ?? '',
                              logical_operator: c.logical_operator,
                            });
                          }}
                        >
                          <Pencil className="h-4 w-4" aria-hidden="true" />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                          aria-label={`Remove condition on ${c.factor_code}`}
                          onClick={() => setDeleteItem(c)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      )}

      {/* Add Condition form */}
      {canUpdate && (
        <Form {...condForm}>
          <form
            onSubmit={condForm.handleSubmit(addCondition)}
            className="flex flex-wrap items-end gap-3"
          >
            <FormField
              control={condForm.control}
              name="factor_code"
              render={({ field }) => (
                <FormItem className="w-full sm:w-40">
                  <FormLabel>Factor</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue placeholder="Select…" />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {allFactors.map((f) => (
                        <SelectItem key={f.id} value={f.code}>
                          {f.name} ({f.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={condForm.control}
              name="operator"
              render={({ field }) => (
                <FormItem className="w-full sm:w-40">
                  <FormLabel>Operator</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {OPERATORS.map((o) => (
                        <SelectItem key={o} value={o}>
                          {o}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <FormField
              control={condForm.control}
              name="value_from"
              render={({ field }) => (
                <FormItem className="w-full sm:w-28">
                  <FormLabel>{isBetween ? 'From' : 'Value'}</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                </FormItem>
              )}
            />
            {isBetween && (
              <FormField
                control={condForm.control}
                name="value_to"
                render={({ field }) => (
                  <FormItem className="w-full sm:w-28">
                    <FormLabel>To</FormLabel>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                  </FormItem>
                )}
              />
            )}
            <FormField
              control={condForm.control}
              name="logical_operator"
              render={({ field }) => (
                <FormItem className="w-full sm:w-24">
                  <FormLabel>Logic</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="AND">AND</SelectItem>
                      <SelectItem value="OR">OR</SelectItem>
                    </SelectContent>
                  </Select>
                </FormItem>
              )}
            />
            <Button
              type="submit"
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden="true" />{' '}
              {editingItem ? 'Update' : 'Add'}
            </Button>
            {editingItem && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setEditingItem(null);
                  condForm.reset();
                }}
              >
                Cancel
              </Button>
            )}
          </form>
        </Form>
      )}

      <ConfirmDialog
        open={!!deleteItem}
        onOpenChange={(o) => {
          if (!o) setDeleteItem(null);
        }}
        title="Remove condition?"
        description="The rule will no longer check this condition."
        confirmLabel="Remove"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteItem) {
            deleteMutation.mutate(
              { id: deleteItem.id, ruleId: rule.id },
              { onSuccess: () => setDeleteItem(null) },
            );
          }
        }}
      />
    </div>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export interface RatingRulesPageProps {
  /** When set, scopes this page to a single pricing rate book: the rule list
   * is filtered to that rate book, new rules are created against it, and
   * create/edit is disabled unless the rate book is DRAFT or REJECTED. */
  rateBookId?: string;
  /** Locks the product selector to the rate book's product when scoped. */
  productId?: string;
  rateBookStatus?: PricingRateBookStatus;
}

export function RatingRulesPage({
  rateBookId,
  productId,
  rateBookStatus,
}: RatingRulesPageProps = {}) {
  const { hasPermission } = useAuthStore();
  const isScoped = !!rateBookId;
  const rateBookEditable =
    !isScoped || rateBookStatus === 'DRAFT' || rateBookStatus === 'REJECTED';
  const canCreate = hasPermission('pricing.manage_rules') && rateBookEditable;
  const canUpdate = hasPermission('pricing.manage_rules') && rateBookEditable;
  const canDelete = hasPermission('pricing.manage_rules') && rateBookEditable;

  const [unscopedSelectedProductId, setUnscopedSelectedProductId] =
    useState('');
  const [selectedRiskId, setSelectedRiskId] = useState('');
  const [expandedRuleIds, setExpandedRuleIds] = useState<Set<string>>(
    new Set(),
  );
  const selectedProductId = productId ?? unscopedSelectedProductId;

  const { data: products = [] } = useAllActiveProducts();
  const { data: risks = [] } = useRisksByProduct({
    product_id: selectedProductId,
  });
  // Rate-book scoping is applied by the API so the 100-row window holds only
  // this rate book's rules (previously filtered client-side after paging).
  const { data: rulesPage, isLoading: rulesLoading } = useRuleList({
    risk_id: selectedRiskId || undefined,
    rate_book_id: rateBookId || undefined,
    limit: 100,
  });
  const rules = useMemo(() => rulesPage?.data ?? [], [rulesPage]);

  const { data: allFactors = [] } = useAllFactors();
  const createMutation = useCreateRule();
  const updateMutation = useUpdateRule();
  const deleteMutation = useDeleteRule();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editRule, setEditRule] = useState<RiskRatingRule | null>(null);
  const [deleteRule, setDeleteRule] = useState<RiskRatingRule | null>(null);

  const form = useForm<RuleFormValues>({
    resolver: zodResolver(ruleSchema),
    defaultValues: {
      rule_name: '',
      rate_type: 'PERCENTAGE',
      percentage_rate: null,
      fixed_amount: null,
      per_unit_amount: null,
      per_unit_factor_code: null,
      minimum_amount: null,
      maximum_amount: null,
      max_discount_rate: null,
      max_discount_amount: null,
      discount_approval_threshold_rate: null,
      discount_approval_threshold_amount: null,
      max_loading_rate: null,
      max_loading_amount: null,
      loading_approval_threshold_rate: null,
      loading_approval_threshold_amount: null,
      adjustment_effective_from: null,
      adjustment_effective_to: null,
      formula: null,
      priority: 1,
      is_active: true,
    },
  });

  const watchedRateType = useWatch({
    control: form.control,
    name: 'rate_type',
  });

  function openCreate() {
    setEditRule(null);
    form.reset({
      rule_name: '',
      rate_type: 'PERCENTAGE',
      percentage_rate: null,
      fixed_amount: null,
      per_unit_amount: null,
      per_unit_factor_code: null,
      minimum_amount: null,
      maximum_amount: null,
      max_discount_rate: null,
      max_discount_amount: null,
      discount_approval_threshold_rate: null,
      discount_approval_threshold_amount: null,
      max_loading_rate: null,
      max_loading_amount: null,
      loading_approval_threshold_rate: null,
      loading_approval_threshold_amount: null,
      adjustment_effective_from: null,
      adjustment_effective_to: null,
      formula: null,
      priority: Math.max(1, rules.length + 1),
      is_active: true,
    });
    setDialogOpen(true);
  }

  function openEdit(rule: RiskRatingRule) {
    setEditRule(rule);
    form.reset({
      rule_name: rule.rule_name,
      rate_type: rule.rate_type,
      percentage_rate:
        rule.percentage_rate == null
          ? null
          : displayPercentageFromRate(rule.percentage_rate),
      fixed_amount: rule.fixed_amount,
      per_unit_amount: rule.per_unit_amount,
      per_unit_factor_code: rule.per_unit_factor_code,
      minimum_amount: rule.minimum_amount,
      maximum_amount: rule.maximum_amount ?? null,
      max_discount_rate:
        rule.max_discount_rate == null
          ? null
          : displayPercentageFromRate(rule.max_discount_rate),
      max_discount_amount: rule.max_discount_amount,
      discount_approval_threshold_rate:
        rule.discount_approval_threshold_rate == null
          ? null
          : displayPercentageFromRate(rule.discount_approval_threshold_rate),
      discount_approval_threshold_amount:
        rule.discount_approval_threshold_amount,
      max_loading_rate:
        rule.max_loading_rate == null
          ? null
          : displayPercentageFromRate(rule.max_loading_rate),
      max_loading_amount: rule.max_loading_amount,
      loading_approval_threshold_rate:
        rule.loading_approval_threshold_rate == null
          ? null
          : displayPercentageFromRate(rule.loading_approval_threshold_rate),
      loading_approval_threshold_amount: rule.loading_approval_threshold_amount,
      adjustment_effective_from: rule.adjustment_effective_from,
      adjustment_effective_to: rule.adjustment_effective_to,
      formula: rule.formula,
      priority: rule.priority,
      is_active: rule.is_active,
    });
    setDialogOpen(true);
  }

  function onSubmit(values: RuleFormValues) {
    if (!selectedRiskId) return;
    const payload = {
      ...values,
      percentage_rate:
        values.percentage_rate == null
          ? null
          : rateFromDisplayPercentage(values.percentage_rate),
      max_discount_rate:
        values.max_discount_rate == null
          ? null
          : rateFromDisplayPercentage(values.max_discount_rate),
      discount_approval_threshold_rate:
        values.discount_approval_threshold_rate == null
          ? null
          : rateFromDisplayPercentage(values.discount_approval_threshold_rate),
      max_loading_rate:
        values.max_loading_rate == null
          ? null
          : rateFromDisplayPercentage(values.max_loading_rate),
      loading_approval_threshold_rate:
        values.loading_approval_threshold_rate == null
          ? null
          : rateFromDisplayPercentage(values.loading_approval_threshold_rate),
    };
    if (editRule) {
      updateMutation.mutate(
        { id: editRule.id, data: payload },
        { onSuccess: () => setDialogOpen(false) },
      );
    } else {
      createMutation.mutate(
        {
          ...payload,
          risk_id: selectedRiskId,
          ...(rateBookId ? { rate_book_id: rateBookId } : {}),
        },
        { onSuccess: () => setDialogOpen(false) },
      );
    }
  }

  function toggleExpand(id: string) {
    setExpandedRuleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-5">
      {!isScoped && (
        <PageHeader
          title="Rating rules"
          action={
            canCreate && selectedRiskId ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" /> New rule
              </Button>
            ) : undefined
          }
        />
      )}

      {isScoped && !rateBookEditable && (
        <Alert variant="warning">
          <AlertDescription>
            This rate book is{' '}
            {rateBookStatus
              ? humanizeStatus(rateBookStatus).toLowerCase()
              : 'not editable'}
            . Rules cannot be added or changed until it returns to draft.
          </AlertDescription>
        </Alert>
      )}

      <SectionCard
        title="Rules"
        flush
        action={
          <>
            {!isScoped && (
              <Select
                value={selectedProductId || 'none'}
                onValueChange={(v) => {
                  setUnscopedSelectedProductId(v === 'none' ? '' : v);
                  setSelectedRiskId('');
                }}
              >
                <SelectTrigger className="w-full sm:w-56" aria-label="Product">
                  <SelectValue placeholder="Select product…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Select product —</SelectItem>
                  {products.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.product_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Select
              value={selectedRiskId || 'none'}
              onValueChange={(v) => setSelectedRiskId(v === 'none' ? '' : v)}
              disabled={!selectedProductId}
            >
              <SelectTrigger className="w-full sm:w-64" aria-label="Risk">
                <SelectValue placeholder="Select risk…" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">— Select risk —</SelectItem>
                {risks.map((r) => (
                  <SelectItem key={r.id} value={r.id}>
                    {r.risk_name} ({r.risk_code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isScoped && canCreate && selectedRiskId ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" /> New rule
              </Button>
            ) : null}
          </>
        }
      >
        {!selectedRiskId ? (
          <EmptyState
            title={isScoped ? 'Select a risk' : 'Select a product and risk'}
            description="Rating rules are listed per risk."
          />
        ) : rulesLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : rules.length === 0 ? (
          <EmptyState title="No rules for this risk yet" />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10" />
                  <TableHead>Priority</TableHead>
                  <TableHead>Rule name</TableHead>
                  <TableHead>Rate type</TableHead>
                  <TableHead>Rate value</TableHead>
                  <TableHead>Min amount</TableHead>
                  <TableHead>Max amount</TableHead>
                  <TableHead>Status</TableHead>
                  {(canUpdate || canDelete) && <TableHead className="w-12" />}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules
                  .sort((a, b) => a.priority - b.priority)
                  .flatMap((rule) => {
                    const isExpanded = expandedRuleIds.has(rule.id);
                    return [
                      <TableRow key={rule.id}>
                        <TableCell className="p-2">
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8"
                            aria-label={`${isExpanded ? 'Hide' : 'Show'} conditions for ${rule.rule_name}`}
                            aria-expanded={isExpanded}
                            onClick={() => toggleExpand(rule.id)}
                          >
                            {isExpanded ? (
                              <ChevronDown
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <ChevronRight
                                className="h-4 w-4"
                                aria-hidden="true"
                              />
                            )}
                          </Button>
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {rule.priority}
                        </TableCell>
                        <TableCell className="font-medium">
                          {rule.rule_name}
                        </TableCell>
                        <TableCell>
                          <RateTypeBadge type={rule.rate_type} />
                        </TableCell>
                        <TableCell className="font-mono">
                          {rateValueSummary(rule)}
                        </TableCell>
                        <TableCell className="text-slate-500">
                          {rule.minimum_amount != null
                            ? rule.minimum_amount
                            : '—'}
                        </TableCell>
                        <TableCell className="text-slate-500">
                          {rule.maximum_amount != null
                            ? rule.maximum_amount
                            : '—'}
                        </TableCell>
                        <TableCell>
                          <StatusBadge
                            status={rule.is_active ? 'active' : 'inactive'}
                          />
                        </TableCell>
                        {(canUpdate || canDelete) && (
                          <TableCell>
                            <ActionMenu
                              ariaLabel={`Actions for ${rule.rule_name}`}
                              items={[
                                ...(canUpdate
                                  ? [
                                      {
                                        label: 'Edit',
                                        icon: <Pencil className="h-4 w-4" />,
                                        onClick: () => openEdit(rule),
                                      },
                                      {
                                        label: rule.is_active
                                          ? 'Deactivate'
                                          : 'Activate',
                                        icon: rule.is_active ? (
                                          <ToggleLeft className="h-4 w-4" />
                                        ) : (
                                          <ToggleRight className="h-4 w-4" />
                                        ),
                                        onClick: () =>
                                          updateMutation.mutate({
                                            id: rule.id,
                                            data: {
                                              is_active: !rule.is_active,
                                            },
                                          }),
                                      },
                                    ]
                                  : []),
                                ...(canDelete
                                  ? [
                                      {
                                        label: 'Delete',
                                        icon: <Trash2 className="h-4 w-4" />,
                                        destructive: true,
                                        separatorBefore: canUpdate,
                                        onClick: () => setDeleteRule(rule),
                                      },
                                    ]
                                  : []),
                              ]}
                            />
                          </TableCell>
                        )}
                      </TableRow>,
                      isExpanded && (
                        <TableRow
                          key={`${rule.id}-conditions`}
                          className="hover:bg-transparent"
                        >
                          <TableCell colSpan={9} className="p-0">
                            <ConditionsPanel
                              rule={rule}
                              canUpdate={canUpdate}
                            />
                          </TableCell>
                        </TableRow>
                      ),
                    ].filter(Boolean);
                  })}
              </TableBody>
            </Table>
            {(rulesPage?.pagination?.total ?? 0) > rules.length && (
              <p
                role="status"
                className="border-t border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800"
              >
                Showing the first {rules.length} of{' '}
                {rulesPage?.pagination?.total} rules for this risk, in priority
                order.
              </p>
            )}
          </>
        )}
      </SectionCard>

      {/* Rule Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent side="right" size="lg">
          <DialogHeader>
            <DialogTitle>
              {editRule ? 'Edit rating rule' : 'New rating rule'}
            </DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="rule_name"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      Rule name <span className="text-red-500">*</span>
                    </FormLabel>
                    <FormControl>
                      <Input {...field} placeholder="e.g. Base Rate" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="rate_type"
                  render={({ field }) => {
                    const isFormulaLocked = editRule?.rate_type === 'FORMULA';
                    const options = isFormulaLocked
                      ? RATE_TYPES
                      : CREATABLE_RATE_TYPES;
                    return (
                      <FormItem>
                        <FormLabel>
                          Rate type <span className="text-red-500">*</span>
                        </FormLabel>
                        <Select
                          value={field.value}
                          onValueChange={field.onChange}
                          disabled={isFormulaLocked}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {options.map((t) => (
                              <SelectItem key={t} value={t}>
                                {t}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {isFormulaLocked && (
                          <FormDescription>
                            FORMULA is legacy shorthand and can no longer be
                            assigned to new or existing rules — only display of
                            this existing rule is supported.
                          </FormDescription>
                        )}
                        <FormMessage />
                      </FormItem>
                    );
                  }}
                />
                <FormField
                  control={form.control}
                  name="priority"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Priority</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min={1}
                          value={field.value ?? 1}
                          onChange={(e) =>
                            field.onChange(Number(e.target.value))
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {/* Dynamic fields by rate_type */}
              {(watchedRateType === 'PERCENTAGE' ||
                watchedRateType === 'PERCENTAGE_PLUS_FIXED' ||
                watchedRateType === 'PERCENTAGE_PLUS_PER_UNIT') && (
                <FormField
                  control={form.control}
                  name="percentage_rate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Percentage rate (%)</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          step="0.0001"
                          placeholder="e.g. 2.5"
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === ''
                                ? null
                                : Number(e.target.value),
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              {(watchedRateType === 'FIXED' ||
                watchedRateType === 'PERCENTAGE_PLUS_FIXED') && (
                <FormField
                  control={form.control}
                  name="fixed_amount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Fixed amount</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          step="0.01"
                          placeholder="e.g. 500"
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === ''
                                ? null
                                : Number(e.target.value),
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
              {(watchedRateType === 'PER_UNIT' ||
                watchedRateType === 'PERCENTAGE_PLUS_PER_UNIT') && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="per_unit_amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Per unit amount</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="per_unit_factor_code"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Per unit factor</FormLabel>
                        <Select
                          value={field.value ?? ''}
                          onValueChange={(v) => field.onChange(v || null)}
                        >
                          <FormControl>
                            <SelectTrigger>
                              <SelectValue placeholder="Select factor" />
                            </SelectTrigger>
                          </FormControl>
                          <SelectContent>
                            {allFactors.map((f) => (
                              <SelectItem key={f.id} value={f.code}>
                                {f.name} ({f.code})
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              )}
              {watchedRateType === 'FORMULA' && (
                <FormField
                  control={form.control}
                  name="formula"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Formula</FormLabel>
                      <FormControl>
                        <Textarea
                          {...field}
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(e.target.value || null)
                          }
                          rows={3}
                          placeholder="e.g. 2% + 200,000"
                          className="font-mono text-sm"
                        />
                      </FormControl>
                      <FormDescription>
                        Legacy shorthand only. Supported examples: 2% + 200,000,
                        15,000 per seat, 5.5% + 15,000 per seat.
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <FormField
                  control={form.control}
                  name="minimum_amount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Minimum amount</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          step="0.01"
                          placeholder="e.g. 100"
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === ''
                                ? null
                                : Number(e.target.value),
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="maximum_amount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Maximum amount</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          step="0.01"
                          placeholder="e.g. 5000000"
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(
                              e.target.value === ''
                                ? null
                                : Number(e.target.value),
                            )
                          }
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <div className="space-y-4 border-t border-slate-200 pt-4">
                <p className="text-[15px] font-semibold text-slate-900">
                  Discount controls
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="max_discount_rate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Max discount rate (%)</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.0001"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="max_discount_amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Max discount amount</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="discount_approval_threshold_rate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Approval threshold rate (%)</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.0001"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="discount_approval_threshold_amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Approval threshold amount</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>
              <div className="space-y-4 border-t border-slate-200 pt-4">
                <p className="text-[15px] font-semibold text-slate-900">
                  Loading controls
                </p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="max_loading_rate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Max loading rate (%)</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.0001"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="max_loading_amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Max loading amount</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="loading_approval_threshold_rate"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Approval threshold rate (%)</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.0001"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="loading_approval_threshold_amount"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Approval threshold amount</FormLabel>
                        <FormControl>
                          <Input
                            type="number"
                            step="0.01"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                              )
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="adjustment_effective_from"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Controls effective from</FormLabel>
                        <FormControl>
                          <Input
                            type="date"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(e.target.value || null)
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="adjustment_effective_to"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>Controls effective to</FormLabel>
                        <FormControl>
                          <Input
                            type="date"
                            value={field.value ?? ''}
                            onChange={(e) =>
                              field.onChange(e.target.value || null)
                            }
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>
              <FormField
                control={form.control}
                name="is_active"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-3">
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                    <FormLabel className="!mt-0">Active</FormLabel>
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createMutation.isPending || updateMutation.isPending
                  }
                >
                  {editRule ? 'Save changes' : 'Create'}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteRule}
        onOpenChange={(o) => {
          if (!o) setDeleteRule(null);
        }}
        title="Delete rule?"
        description={`Delete rule "${deleteRule?.rule_name}"? This cannot be undone.`}
        confirmLabel="Delete"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteRule)
            deleteMutation.mutate(deleteRule.id, {
              onSuccess: () => setDeleteRule(null),
            });
        }}
      />
    </div>
  );
}
