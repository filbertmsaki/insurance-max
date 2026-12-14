import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { toast } from 'sonner';
import {
  Calculator,
  CheckCircle2,
  Copy,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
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
import { KeyValueGrid, SectionCard } from '@/components/shared/DetailSections';
import { EmptyState, ErrorState } from '@/components/shared/ContentStates';
import { StatusBadge, type StatusTone } from '@/components/shared/StatusBadge';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { getApiErrorMessage } from '@/lib/api-error';
import { useQuery } from '@tanstack/react-query';
import { auditApi } from '@/modules/shared/audit/api/audit';
import {
  PremiumBreakdown,
  RiskPricingForm,
  resolvePricingSumInsured,
  usePricingCalculator,
  type PricingFactorValues,
} from '@/modules/pricing';
import {
  useRateBook,
  useSubmitRateBookForReview,
  useApproveRateBook,
  useRejectRateBook,
  usePublishRateBook,
  useRetireRateBook,
  useCloneRateBook,
  useProductVersion,
  useAllFactors,
  useRequiredFactorsByRisk,
  useAddRequiredFactor,
  useUpdateRequiredFactor,
  useRemoveRequiredFactor,
  useAddonRateRulesByRateBook,
  useCreateAddonRateRule,
  useUpdateAddonRateRule,
  useDeleteAddonRateRule,
} from '@/modules/tenant/product-engine/hooks';
import { RatingRulesPage } from '@/modules/tenant/product-engine/pages/rating-rules/RatingRulesPage';
import type {
  AddonPricingType,
  ProductAddonRateRule,
  RiskPremiumResult,
  RiskRequiredFactor,
} from '@/types/product-engine';
import { usePageTitle } from '@/modules/shared/meta/page-title';

// ─── Constants ────────────────────────────────────────────────────────────────

const STATUS_TONES: Record<string, StatusTone> = {
  DRAFT: 'muted',
  UNDER_REVIEW: 'info',
  APPROVED: 'warning',
  PUBLISHED: 'success',
  RETIRED: 'muted',
  REJECTED: 'danger',
};

const ADDON_PRICING_TYPES: AddonPricingType[] = [
  'PERCENTAGE',
  'FIXED',
  'PER_UNIT',
  'INCLUDED',
];

function addonRateSummary(rule: ProductAddonRateRule): string {
  switch (rule.pricing_type) {
    case 'PERCENTAGE':
      return `${((rule.percentage_rate ?? 0) * 100).toFixed(2)}%`;
    case 'FIXED':
      return `${rule.fixed_amount ?? 0}`;
    case 'PER_UNIT':
      return `${rule.per_unit_amount ?? 0} per ${rule.per_unit_factor_code ?? 'unit'}`;
    case 'INCLUDED':
      return 'Included';
    default:
      return '—';
  }
}

// ─── Lifecycle Actions ────────────────────────────────────────────────────────

function LifecycleActions({ rateBookId }: { rateBookId: string }) {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('pricing.manage_rate_books');
  const canPublish = hasPermission('pricing.publish_rate_books');

  const { data: rateBook } = useRateBook(rateBookId);
  const submitReview = useSubmitRateBookForReview();
  const approve = useApproveRateBook();
  const reject = useRejectRateBook();
  const publish = usePublishRateBook();
  const retire = useRetireRateBook();
  const clone = useCloneRateBook();

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectComments, setRejectComments] = useState('');
  const [cloneOpen, setCloneOpen] = useState(false);
  const [cloneVersion, setCloneVersion] = useState('');

  if (!rateBook) {
    return null;
  }

  const status = rateBook.status;

  return (
    <>
      {canManage && (
        <Button
          variant="outline"
          onClick={() => {
            setCloneVersion('');
            setCloneOpen(true);
          }}
          disabled={clone.isPending}
        >
          <Copy className="h-4 w-4" aria-hidden="true" /> Clone
        </Button>
      )}
      {(status === 'UNDER_REVIEW' || status === 'APPROVED') && canPublish && (
        <Button
          variant="outline"
          onClick={() => setRejectOpen(true)}
          disabled={reject.isPending}
        >
          <XCircle className="h-4 w-4" aria-hidden="true" /> Reject
        </Button>
      )}
      {(status === 'DRAFT' || status === 'REJECTED') && canManage && (
        <Button
          onClick={() => submitReview.mutate(rateBookId)}
          disabled={submitReview.isPending}
        >
          <Send className="h-4 w-4" aria-hidden="true" /> Submit for review
        </Button>
      )}
      {status === 'UNDER_REVIEW' && canPublish && (
        <Button
          onClick={() => approve.mutate(rateBookId)}
          disabled={approve.isPending}
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Approve
        </Button>
      )}
      {status === 'APPROVED' && canPublish && (
        <Button
          onClick={() => publish.mutate(rateBookId)}
          disabled={publish.isPending}
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" /> Publish
        </Button>
      )}
      {status === 'PUBLISHED' && canPublish && (
        <Button
          variant="destructive"
          onClick={() => retire.mutate(rateBookId)}
          disabled={retire.isPending}
        >
          Retire
        </Button>
      )}

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Reject rate book</DialogTitle>
          </DialogHeader>
          <Textarea
            value={rejectComments}
            onChange={(e) => setRejectComments(e.target.value)}
            rows={4}
            placeholder="Explain what needs to change…"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectComments.trim() || reject.isPending}
              onClick={() =>
                reject.mutate(
                  { id: rateBookId, comments: rejectComments },
                  {
                    onSuccess: () => {
                      setRejectOpen(false);
                      setRejectComments('');
                    },
                  },
                )
              }
            >
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cloneOpen} onOpenChange={setCloneOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Clone rate book</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-slate-500">
              Creates a draft rate book with all rules copied from{' '}
              {rateBook.code}.
            </p>
            <Input
              value={cloneVersion}
              onChange={(e) => setCloneVersion(e.target.value)}
              placeholder="New version label, e.g. 2026.2"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCloneOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!cloneVersion.trim() || clone.isPending}
              onClick={() =>
                clone.mutate(
                  {
                    source_rate_book_id: rateBookId,
                    version: cloneVersion.trim(),
                  },
                  { onSuccess: () => setCloneOpen(false) },
                )
              }
            >
              Clone
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ─── Overview Tab ─────────────────────────────────────────────────────────────

function OverviewTab({ rateBookId }: { rateBookId: string }) {
  const { data: rateBook } = useRateBook(rateBookId);

  const risksById = useMemo(() => {
    const rules = rateBook?.rules ?? [];
    const map = new Map<
      string,
      { risk_id: string; risk_code: string; risk_name: string; count: number }
    >();
    for (const rule of rules) {
      const existing = map.get(rule.risk_id);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(rule.risk_id, {
          risk_id: rule.risk_id,
          risk_code: rule.risk?.risk_code ?? rule.risk_id.slice(0, 8),
          risk_name: rule.risk?.risk_name ?? '—',
          count: 1,
        });
      }
    }
    return Array.from(map.values());
  }, [rateBook?.rules]);

  if (!rateBook) {
    return <Skeleton className="h-64 w-full" />;
  }

  return (
    <div className="space-y-5">
      <SectionCard title="Details">
        <KeyValueGrid
          items={[
            {
              label: 'Code',
              value: <span className="font-mono">{rateBook.code}</span>,
            },
            { label: 'Name', value: rateBook.name ?? '—' },
            { label: 'Version', value: rateBook.version },
            { label: 'Product', value: rateBook.product?.product_name ?? '—' },
            {
              label: 'Product version',
              value: (
                <span className="font-mono text-xs">
                  {rateBook.product_version_id ?? '—'}
                </span>
              ),
            },
            { label: 'Currency', value: rateBook.currency_code ?? '—' },
            {
              label: 'Effective period',
              value: `${rateBook.effective_from} → ${rateBook.effective_to ?? 'open'}`,
            },
            { label: 'Calculation version', value: rateBook.calculation_version },
            {
              label: 'Rounding',
              value: `${rateBook.rounding_mode} · increment ${rateBook.rounding_increment}`,
            },
            { label: 'Proration method', value: rateBook.proration_method },
            {
              label: 'Definition hash',
              value: (
                <span className="font-mono text-xs text-slate-500">
                  {rateBook.definition_hash
                    ? rateBook.definition_hash.slice(0, 16)
                    : '—'}
                </span>
              ),
            },
          ]}
        />
      </SectionCard>

      <SectionCard title="Risks" flush>
        {risksById.length === 0 ? (
          <EmptyState
            title="No risks yet"
            description="Add rating rules to use risks in this rate book."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Risk code</TableHead>
                <TableHead>Risk name</TableHead>
                <TableHead>Rules</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {risksById.map((r) => (
                <TableRow key={r.risk_id}>
                  <TableCell className="font-mono text-xs">
                    {r.risk_code}
                  </TableCell>
                  <TableCell>{r.risk_name}</TableCell>
                  <TableCell className="tabular-nums">{r.count}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>
    </div>
  );
}

// ─── Required Factors Tab ─────────────────────────────────────────────────────

function RequiredFactorsTab({ rateBookId }: { rateBookId: string }) {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('rating-factors:create');
  const { data: rateBook } = useRateBook(rateBookId);

  const risks = useMemo(() => {
    const rules = rateBook?.rules ?? [];
    const map = new Map<string, { id: string; label: string }>();
    for (const rule of rules) {
      if (!map.has(rule.risk_id)) {
        map.set(rule.risk_id, {
          id: rule.risk_id,
          label: rule.risk
            ? `${rule.risk.risk_name} (${rule.risk.risk_code})`
            : rule.risk_id.slice(0, 8),
        });
      }
    }
    return Array.from(map.values());
  }, [rateBook?.rules]);

  const [selectedRiskId, setSelectedRiskId] = useState('');
  const { data: allFactors = [] } = useAllFactors();
  const { data: requiredFactors = [], isLoading } =
    useRequiredFactorsByRisk(selectedRiskId);
  const addMutation = useAddRequiredFactor();
  const updateMutation = useUpdateRequiredFactor();
  const removeMutation = useRemoveRequiredFactor();

  const [selectedFactorId, setSelectedFactorId] = useState('');
  const [deleteItem, setDeleteItem] = useState<RiskRequiredFactor | null>(null);

  const assignedIds = new Set(requiredFactors.map((f) => f.factor_id));
  const availableFactors = allFactors.filter((f) => !assignedIds.has(f.id));

  function handleAdd() {
    if (!selectedRiskId || !selectedFactorId) return;
    addMutation.mutate(
      {
        rate_book_id: rateBookId,
        risk_id: selectedRiskId,
        factor_id: selectedFactorId,
        is_required: true,
        sort_order: requiredFactors.length,
      },
      { onSuccess: () => setSelectedFactorId('') },
    );
  }

  return (
    <div className="space-y-5">
      <SectionCard
        title="Required factors"
        flush
        action={
          <Select
            value={selectedRiskId || 'none'}
            onValueChange={(v) => setSelectedRiskId(v === 'none' ? '' : v)}
          >
            <SelectTrigger className="w-full sm:w-72" aria-label="Risk">
              <SelectValue placeholder="Select risk…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— Select risk —</SelectItem>
              {risks.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        }
      >
        {!selectedRiskId ? (
          <EmptyState
            title="Select a risk"
            description="Choose a risk to manage its required rating factors."
          />
        ) : isLoading ? (
          <div className="p-5">
            <Skeleton className="h-32 w-full" />
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Factor</TableHead>
                <TableHead>Required</TableHead>
                <TableHead>Sort order</TableHead>
                {canManage && <TableHead className="w-12" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {requiredFactors.length === 0 ? (
                <TableRow>
                  <TableCell
                    colSpan={canManage ? 4 : 3}
                    className="py-8 text-center text-slate-500"
                  >
                    No required factors assigned yet.
                  </TableCell>
                </TableRow>
              ) : (
                requiredFactors.map((rf) => (
                  <TableRow key={rf.id}>
                    <TableCell>
                      {rf.factor.name}{' '}
                      <span className="text-slate-500">({rf.factor.code})</span>
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        checked={rf.is_required}
                        disabled={!canManage}
                        aria-label={`${rf.factor.name} required`}
                        onCheckedChange={(v) =>
                          updateMutation.mutate({
                            id: rf.id,
                            riskId: selectedRiskId,
                            data: { is_required: !!v },
                          })
                        }
                      />
                    </TableCell>
                    <TableCell>{rf.sort_order}</TableCell>
                    {canManage && (
                      <TableCell>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-red-600 hover:bg-red-50 hover:text-red-700"
                          aria-label={`Remove ${rf.factor.name}`}
                          onClick={() => setDeleteItem(rf)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        )}

        {selectedRiskId && canManage && (
          <div className="flex flex-col gap-2 border-t border-slate-200 p-5 sm:flex-row sm:items-end">
            <div className="space-y-1.5">
              <Label htmlFor="rate-book-add-factor">Add factor</Label>
              <Select
                value={selectedFactorId || 'none'}
                onValueChange={(v) =>
                  setSelectedFactorId(v === 'none' ? '' : v)
                }
              >
                <SelectTrigger
                  id="rate-book-add-factor"
                  className="w-full sm:w-72"
                >
                  <SelectValue placeholder="Select factor…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">— Select factor —</SelectItem>
                  {availableFactors.map((f) => (
                    <SelectItem key={f.id} value={f.id}>
                      {f.name} ({f.code})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button
              onClick={handleAdd}
              disabled={!selectedFactorId || addMutation.isPending}
            >
              <Plus className="h-4 w-4" aria-hidden="true" /> Add
            </Button>
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        open={!!deleteItem}
        onOpenChange={(o) => {
          if (!o) setDeleteItem(null);
        }}
        title="Remove required factor?"
        description="This factor will no longer be required for the selected risk."
        confirmLabel="Remove"
        loading={removeMutation.isPending}
        onConfirm={() => {
          if (deleteItem) {
            removeMutation.mutate(
              { id: deleteItem.id, riskId: selectedRiskId },
              { onSuccess: () => setDeleteItem(null) },
            );
          }
        }}
      />
    </div>
  );
}

// ─── Add-on Pricing Tab ───────────────────────────────────────────────────────

function AddonPricingTab({
  rateBookId,
  productId,
  productVersionId,
}: {
  rateBookId: string;
  productId: string;
  productVersionId: string | null;
}) {
  const { hasPermission } = useAuthStore();
  const canManage = hasPermission('pricing.manage_rate_books');

  const { data: rules = [], isLoading } =
    useAddonRateRulesByRateBook(rateBookId);
  const { data: productVersion } = useProductVersion(
    productId,
    productVersionId ?? '',
  );
  const addonDefinitions = productVersion?.addons ?? [];

  const createMutation = useCreateAddonRateRule();
  const updateMutation = useUpdateAddonRateRule();
  const deleteMutation = useDeleteAddonRateRule();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editRule, setEditRule] = useState<ProductAddonRateRule | null>(null);
  const [deleteRule, setDeleteRule] = useState<ProductAddonRateRule | null>(
    null,
  );

  const [form, setForm] = useState({
    addon_definition_id: '',
    rule_code: '',
    pricing_type: 'PERCENTAGE' as AddonPricingType,
    percentage_rate: '',
    fixed_amount: '',
    per_unit_amount: '',
    per_unit_factor_code: '',
    minimum_amount: '',
    maximum_amount: '',
    priority: 100,
    is_active: true,
  });

  function openCreate() {
    setEditRule(null);
    setForm({
      addon_definition_id: addonDefinitions[0]?.id ?? '',
      rule_code: '',
      pricing_type: 'PERCENTAGE',
      percentage_rate: '',
      fixed_amount: '',
      per_unit_amount: '',
      per_unit_factor_code: '',
      minimum_amount: '',
      maximum_amount: '',
      priority: 100,
      is_active: true,
    });
    setDialogOpen(true);
  }

  function openEdit(rule: ProductAddonRateRule) {
    setEditRule(rule);
    setForm({
      addon_definition_id: rule.addon_definition_id,
      rule_code: rule.rule_code,
      pricing_type: rule.pricing_type,
      percentage_rate:
        rule.percentage_rate != null ? String(rule.percentage_rate) : '',
      fixed_amount: rule.fixed_amount != null ? String(rule.fixed_amount) : '',
      per_unit_amount:
        rule.per_unit_amount != null ? String(rule.per_unit_amount) : '',
      per_unit_factor_code: rule.per_unit_factor_code ?? '',
      minimum_amount:
        rule.minimum_amount != null ? String(rule.minimum_amount) : '',
      maximum_amount:
        rule.maximum_amount != null ? String(rule.maximum_amount) : '',
      priority: rule.priority,
      is_active: rule.is_active,
    });
    setDialogOpen(true);
  }

  function handleSubmit() {
    const payload = {
      rule_code: form.rule_code,
      pricing_type: form.pricing_type,
      percentage_rate:
        form.pricing_type === 'PERCENTAGE' && form.percentage_rate !== ''
          ? Number(form.percentage_rate)
          : null,
      fixed_amount:
        form.pricing_type === 'FIXED' && form.fixed_amount !== ''
          ? Number(form.fixed_amount)
          : null,
      per_unit_amount:
        form.pricing_type === 'PER_UNIT' && form.per_unit_amount !== ''
          ? Number(form.per_unit_amount)
          : null,
      per_unit_factor_code:
        form.pricing_type === 'PER_UNIT'
          ? form.per_unit_factor_code || null
          : null,
      minimum_amount:
        form.minimum_amount !== '' ? Number(form.minimum_amount) : null,
      maximum_amount:
        form.maximum_amount !== '' ? Number(form.maximum_amount) : null,
      priority: form.priority,
      is_active: form.is_active,
    };

    if (editRule) {
      updateMutation.mutate(
        { rateBookId, ruleId: editRule.id, data: payload },
        { onSuccess: () => setDialogOpen(false) },
      );
    } else {
      if (!form.addon_definition_id) {
        toast.error('Select an add-on');
        return;
      }
      createMutation.mutate(
        {
          rateBookId,
          data: { addon_definition_id: form.addon_definition_id, ...payload },
        },
        { onSuccess: () => setDialogOpen(false) },
      );
    }
  }

  return (
    <div className="space-y-5">
      <SectionCard
        title="Add-on pricing"
        flush
        action={
          canManage ? (
            <Button size="sm" onClick={openCreate}>
              <Plus className="h-4 w-4" aria-hidden="true" /> New add-on rule
            </Button>
          ) : undefined
        }
      >
        {isLoading ? (
          <div className="p-5">
            <Skeleton className="h-32 w-full" />
          </div>
        ) : rules.length === 0 ? (
          <EmptyState title="No add-on pricing rules yet" />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rule code</TableHead>
                <TableHead>Add-on</TableHead>
                <TableHead>Pricing type</TableHead>
                <TableHead>Rate / amount</TableHead>
                <TableHead>Min</TableHead>
                <TableHead>Max</TableHead>
                <TableHead>Status</TableHead>
                {canManage && <TableHead className="w-12" />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rules.map((rule) => (
                <TableRow key={rule.id}>
                  <TableCell className="font-mono text-xs">
                    {rule.rule_code}
                  </TableCell>
                  <TableCell>
                    {rule.addon_definition?.name ?? rule.addon_definition_id}
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{rule.pricing_type}</Badge>
                  </TableCell>
                  <TableCell className="font-mono">
                    {addonRateSummary(rule)}
                  </TableCell>
                  <TableCell className="text-slate-500">
                    {rule.minimum_amount ?? '—'}
                  </TableCell>
                  <TableCell className="text-slate-500">
                    {rule.maximum_amount ?? '—'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge
                      status={rule.is_active ? 'active' : 'inactive'}
                    />
                  </TableCell>
                  {canManage && (
                    <TableCell>
                      <ActionMenu
                        ariaLabel={`Actions for ${rule.rule_code}`}
                        items={[
                          {
                            label: 'Edit',
                            icon: <Pencil className="h-4 w-4" />,
                            onClick: () => openEdit(rule),
                          },
                          {
                            label: 'Delete',
                            icon: <Trash2 className="h-4 w-4" />,
                            destructive: true,
                            separatorBefore: true,
                            onClick: () => setDeleteRule(rule),
                          },
                        ]}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </SectionCard>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent side="right" size="md">
          <DialogHeader>
            <DialogTitle>
              {editRule ? 'Edit add-on rate rule' : 'New add-on rate rule'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            {!editRule && (
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-addon">Add-on</Label>
                <Select
                  value={form.addon_definition_id}
                  onValueChange={(v) =>
                    setForm((f) => ({ ...f, addon_definition_id: v }))
                  }
                >
                  <SelectTrigger id="addon-rule-addon">
                    <SelectValue placeholder="Select add-on…" />
                  </SelectTrigger>
                  <SelectContent>
                    {addonDefinitions.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name} ({a.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-code">Rule code</Label>
                <Input
                  id="addon-rule-code"
                  value={form.rule_code}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, rule_code: e.target.value }))
                  }
                  placeholder="e.g. ADDON-PA-BASE"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-pricing-type">Pricing type</Label>
                <Select
                  value={form.pricing_type}
                  onValueChange={(v) =>
                    setForm((f) => ({
                      ...f,
                      pricing_type: v as AddonPricingType,
                    }))
                  }
                >
                  <SelectTrigger id="addon-rule-pricing-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ADDON_PRICING_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {form.pricing_type === 'PERCENTAGE' && (
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-percentage">
                  Percentage rate (decimal, e.g. 0.02 = 2%)
                </Label>
                <Input
                  id="addon-rule-percentage"
                  type="number"
                  step="0.0001"
                  value={form.percentage_rate}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, percentage_rate: e.target.value }))
                  }
                />
              </div>
            )}
            {form.pricing_type === 'FIXED' && (
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-fixed">Fixed amount</Label>
                <Input
                  id="addon-rule-fixed"
                  type="number"
                  step="0.01"
                  value={form.fixed_amount}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, fixed_amount: e.target.value }))
                  }
                />
              </div>
            )}
            {form.pricing_type === 'PER_UNIT' && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="addon-rule-per-unit">Per unit amount</Label>
                  <Input
                    id="addon-rule-per-unit"
                    type="number"
                    step="0.01"
                    value={form.per_unit_amount}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        per_unit_amount: e.target.value,
                      }))
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="addon-rule-unit-factor">
                    Per unit factor code
                  </Label>
                  <Input
                    id="addon-rule-unit-factor"
                    value={form.per_unit_factor_code}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        per_unit_factor_code: e.target.value,
                      }))
                    }
                  />
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-min">Minimum amount</Label>
                <Input
                  id="addon-rule-min"
                  type="number"
                  step="0.01"
                  value={form.minimum_amount}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, minimum_amount: e.target.value }))
                  }
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="addon-rule-max">Maximum amount</Label>
                <Input
                  id="addon-rule-max"
                  type="number"
                  step="0.01"
                  value={form.maximum_amount}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, maximum_amount: e.target.value }))
                  }
                />
              </div>
            </div>
            <div className="flex items-center gap-3">
              <Checkbox
                id="addon-rule-active"
                checked={form.is_active}
                onCheckedChange={(v) =>
                  setForm((f) => ({ ...f, is_active: !!v }))
                }
              />
              <Label htmlFor="addon-rule-active">Active</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={createMutation.isPending || updateMutation.isPending}
            >
              {editRule ? 'Save changes' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleteRule}
        onOpenChange={(o) => {
          if (!o) setDeleteRule(null);
        }}
        title="Delete add-on rate rule?"
        description={`Delete rule "${deleteRule?.rule_code}"? This cannot be undone.`}
        confirmLabel="Delete"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteRule) {
            deleteMutation.mutate(
              { rateBookId, ruleId: deleteRule.id },
              { onSuccess: () => setDeleteRule(null) },
            );
          }
        }}
      />
    </div>
  );
}

// ─── Simulator Tab ────────────────────────────────────────────────────────────

function SimulatorTab({ rateBookId }: { rateBookId: string }) {
  const { data: rateBook } = useRateBook(rateBookId);
  const risks = useMemo(() => {
    const rules = rateBook?.rules ?? [];
    const map = new Map<string, { id: string; code: string; name: string }>();
    for (const rule of rules) {
      if (!map.has(rule.risk_id)) {
        map.set(rule.risk_id, {
          id: rule.risk_id,
          code: rule.risk?.risk_code ?? rule.risk_id.slice(0, 8),
          name: rule.risk?.risk_name ?? '—',
        });
      }
    }
    return Array.from(map.values());
  }, [rateBook?.rules]);

  const [selectedRiskId, setSelectedRiskId] = useState('');
  const [factorValues, setFactorValues] = useState<PricingFactorValues>({});
  const [effectiveDate, setEffectiveDate] = useState('');
  const [result, setResult] = useState<RiskPremiumResult | null>(null);

  const { calculateSingleMutation } = usePricingCalculator();

  const selectedRisk = risks.find((r) => r.id === selectedRiskId);

  async function runSimulation() {
    if (!selectedRisk) return;
    try {
      const res = await calculateSingleMutation.mutateAsync({
        risk_id: selectedRisk.id,
        sum_insured: resolvePricingSumInsured(factorValues),
        factors: factorValues,
        effective_date: effectiveDate || undefined,
        currency_code: rateBook?.currency_code ?? undefined,
      });
      setResult(res);
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-5">
      <Alert variant="warning">
        <AlertTitle>Preview only</AlertTitle>
        <AlertDescription>
          This simulator calls the live premium-calculation engine but does not
          create a quotation, policy, or any persisted record.
        </AlertDescription>
      </Alert>

      <SectionCard title="Simulation">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="rate-book-sim-risk">Risk</Label>
          <Select
            value={selectedRiskId || 'none'}
            onValueChange={(v) => {
              setSelectedRiskId(v === 'none' ? '' : v);
              setFactorValues({});
              setResult(null);
            }}
          >
            <SelectTrigger id="rate-book-sim-risk">
              <SelectValue placeholder="Select risk…" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">— Select risk —</SelectItem>
              {risks.map((r) => (
                <SelectItem key={r.id} value={r.id}>
                  {r.name} ({r.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="rate-book-sim-date">Cover effective date</Label>
          <Input
            id="rate-book-sim-date"
            type="date"
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
          />
        </div>
        </div>
      </SectionCard>

      {selectedRisk && (
        <RiskPricingForm
          index={0}
          riskId={selectedRisk.id}
          riskName={selectedRisk.name}
          riskCode={selectedRisk.code}
          factorValues={factorValues}
          onChange={setFactorValues}
          onRemove={() => {
            setSelectedRiskId('');
            setFactorValues({});
          }}
        />
      )}

      {selectedRisk && (
        <div className="flex justify-end">
          <Button
            onClick={runSimulation}
            disabled={calculateSingleMutation.isPending}
          >
            <Calculator className="h-4 w-4" aria-hidden="true" />
            {calculateSingleMutation.isPending
              ? 'Simulating…'
              : 'Simulate premium'}
          </Button>
        </div>
      )}

      {result && <PremiumBreakdown result={result} />}
    </div>
  );
}

// ─── Audit History Tab ────────────────────────────────────────────────────────

function AuditHistoryTab({ rateBookId }: { rateBookId: string }) {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['pe', 'rate-books', 'audit', rateBookId],
    queryFn: () =>
      auditApi.search({
        resource: 'pricing_rate_books',
        resource_id: rateBookId,
        limit: 50,
      }),
    staleTime: 30_000,
  });

  // Filtered to this rate book on the server, so the 50 latest entries are
  // this record's own — not 50 company-wide entries narrowed afterwards.
  const entries = data?.data ?? [];

  if (isLoading) {
    return <Skeleton className="h-48 w-full" />;
  }

  return (
    <SectionCard title="Audit history" flush>
      {isError ? (
        <ErrorState
          title="Unable to load audit history"
          onRetry={() => void refetch()}
        />
      ) : entries.length === 0 ? (
        <EmptyState title="No audit history yet" />
      ) : (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Action</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Changed fields</TableHead>
            <TableHead>When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entries.map((entry) => (
            <TableRow key={entry.id}>
              <TableCell>{entry.action}</TableCell>
              <TableCell>
                <StatusBadge
                  status={entry.status}
                  tone={entry.status === 'success' ? 'success' : 'danger'}
                />
              </TableCell>
              <TableCell className="text-xs text-slate-500">
                {entry.changed_fields?.join(', ') ?? '—'}
              </TableCell>
              <TableCell className="text-xs text-slate-500">
                {new Date(entry.created_at).toLocaleString()}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      )}
    </SectionCard>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export function RateBookDetailPage() {
  const { rateBookId } = useParams<{ rateBookId: string }>();
  const { data: rateBook } = useRateBook(rateBookId);
  usePageTitle(rateBook && `Rate Book ${rateBook.code} - v${rateBook.version}`);

  if (!rateBookId) {
    return null;
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={rateBook ? `${rateBook.code} - v${rateBook.version}` : '…'}
        status={
          rateBook ? (
            <StatusBadge
              status={rateBook.status}
              tone={STATUS_TONES[rateBook.status]}
            />
          ) : undefined
        }
        meta={rateBook?.product?.product_name || undefined}
        action={<LifecycleActions rateBookId={rateBookId} />}
      />

      <Tabs defaultValue="overview" className="space-y-5">
        <TabsList>
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="required-factors">Required factors</TabsTrigger>
          <TabsTrigger value="rating-rules">Rating rules</TabsTrigger>
          <TabsTrigger value="addon-pricing">Add-on pricing</TabsTrigger>
          <TabsTrigger value="simulator">Simulator</TabsTrigger>
          <TabsTrigger value="audit-history">Audit history</TabsTrigger>
        </TabsList>

        <TabsContent value="overview">
          <OverviewTab rateBookId={rateBookId} />
        </TabsContent>
        <TabsContent value="required-factors">
          <RequiredFactorsTab rateBookId={rateBookId} />
        </TabsContent>
        <TabsContent value="rating-rules">
          {rateBook && (
            <RatingRulesPage
              rateBookId={rateBookId}
              productId={rateBook.product_id}
              rateBookStatus={rateBook.status}
            />
          )}
        </TabsContent>
        <TabsContent value="addon-pricing">
          {rateBook && (
            <AddonPricingTab
              rateBookId={rateBookId}
              productId={rateBook.product_id}
              productVersionId={rateBook.product_version_id}
            />
          )}
        </TabsContent>
        <TabsContent value="simulator">
          <SimulatorTab rateBookId={rateBookId} />
        </TabsContent>
        <TabsContent value="audit-history">
          <AuditHistoryTab rateBookId={rateBookId} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
