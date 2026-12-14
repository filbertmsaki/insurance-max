import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Radio } from '@/components/ui/radio';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { FormField } from '@/components/ui/form-field';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionCard } from '@/components/shared/DetailSections';
import { EmptyState } from '@/components/shared/ContentStates';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import {
  useProduct,
  useProductVersion,
  useProductVersions,
  useCreateProductVersion,
  useUpdateProductVersionDraft,
  useSubmitProductVersionForReview,
  useRejectProductVersion,
  useReturnProductVersionToDraft,
  usePublishProductVersion,
  useRetireProductVersion,
  useSubClassesByProduct,
} from '@/modules/tenant/product-engine/hooks';
import type {
  InsuranceProductVersion,
  ProductDefinitionItemType,
  ProductDocumentRequirementType,
  ProductRequirementAppliesTo,
  UpsertProductVersionDto,
} from '@/types/product-engine';
import { usePageTitle } from '@/modules/shared/meta/page-title';

const ITEM_TYPES: ProductDefinitionItemType[] = [
  'COVERAGE',
  'BENEFIT',
  'CONDITION',
  'WARRANTY',
  'EXCLUSION',
];
const DOC_TYPES: ProductDocumentRequirementType[] = [
  'IDENTITY',
  'OWNERSHIP',
  'FINANCIAL',
  'RISK_INFORMATION',
  'REGULATORY',
  'OTHER',
];
const DOC_STAGES: ProductRequirementAppliesTo[] = [
  'QUOTATION',
  'APPROVAL',
  'PAYMENT',
  'POLICY_ISSUANCE',
  'CLAIM',
];

function toFormValues(
  version: InsuranceProductVersion,
): UpsertProductVersionDto {
  return {
    product_name: version.product_name,
    description: version.description ?? '',
    supports_fleet: version.supports_fleet,
    tiramis_product_code: version.tiramis_product_code ?? '',
    cover_note_type: version.cover_note_type,
    default_cover_duration_days: version.default_cover_duration_days,
    currency_code: version.currency_code,
    cover_note_description: version.cover_note_description ?? '',
    operative_clause: version.operative_clause ?? '',
    policy_operative_clause: version.policy_operative_clause ?? '',
    special_conditions: version.special_conditions ?? '',
    exclusions: version.exclusions ?? '',
    allows_cover_text_override: version.allows_cover_text_override,
    effective_from: version.effective_from ?? '',
    effective_to: version.effective_to ?? '',
    sub_class_ids: version.sub_classes.map((s) => s.sub_class_id),
    default_sub_class_id:
      version.sub_classes.find((s) => s.is_default)?.sub_class_id ?? null,
    definition_items: version.definition_items.map((i) => ({ ...i })),
    addons: version.addons.map((a) => ({ ...a })),
    document_requirements: version.document_requirements.map((d) => ({
      ...d,
    })),
  };
}

function VersionStatusBadge({ version }: { version: InsuranceProductVersion }) {
  return (
    <div className="flex flex-wrap gap-2">
      <StatusBadge
        status={version.status}
        tone={
          version.status === 'PUBLISHED'
            ? 'success'
            : version.status === 'DRAFT'
              ? 'warning'
              : 'muted'
        }
      />
      <StatusBadge
        status={version.review_status}
        tone={
          version.review_status === 'REQUIRES_REVIEW' ? 'warning' : undefined
        }
      />
    </div>
  );
}

function humanize(value: string) {
  const words = value.toLowerCase().replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function ProductDetailPage() {
  const { productId } = useParams<{ productId: string }>();
  const { hasPermission, user } = useAuthStore();

  const canUpdate = hasPermission('product-definitions:update');
  const canCreateVersion = hasPermission('product-definitions:create-version');
  const canSubmitReview = hasPermission('product-definitions:submit-review');
  const canReview = hasPermission('product-definitions:review');
  const canPublish = hasPermission('product-definitions:publish');
  const canRetire = hasPermission('product-definitions:retire');

  const { data: product } = useProduct(productId);
  usePageTitle(
    product && `Product ${product.product_code} - ${product.product_name}`,
  );
  const { data: versions = [] } = useProductVersions(productId ?? '');
  const { data: subClasses = [] } = useSubClassesByProduct(productId ?? '');

  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(
    null,
  );

  const effectiveSelectedVersionId =
    selectedVersionId && versions.some((item) => item.id === selectedVersionId)
      ? selectedVersionId
      : (versions.find((item) => item.status === 'DRAFT')?.id ??
        versions[0]?.id ??
        null);

  const { data: version } = useProductVersion(
    productId ?? '',
    effectiveSelectedVersionId ?? '',
  );

  const createVersion = useCreateProductVersion(productId ?? '');
  const updateDraft = useUpdateProductVersionDraft(productId ?? '');
  const submitReview = useSubmitProductVersionForReview(productId ?? '');
  const rejectVersion = useRejectProductVersion(productId ?? '');
  const returnToDraft = useReturnProductVersionToDraft(productId ?? '');
  const publishVersion = usePublishProductVersion(productId ?? '');
  const retireVersion = useRetireProductVersion(productId ?? '');

  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectComments, setRejectComments] = useState('');

  const readOnly =
    !version ||
    version.status !== 'DRAFT' ||
    version.review_status === 'IN_REVIEW';

  const form = useForm<UpsertProductVersionDto>({
    values: version ? toFormValues(version) : undefined,
  });

  const definitionItems = useFieldArray({
    control: form.control,
    name: 'definition_items',
  });
  const addons = useFieldArray({ control: form.control, name: 'addons' });
  const documentRequirements = useFieldArray({
    control: form.control,
    name: 'document_requirements',
  });

  const selectedSubClassIds =
    useWatch({
      control: form.control,
      name: 'sub_class_ids',
    }) ?? [];
  const defaultSubClassId = useWatch({
    control: form.control,
    name: 'default_sub_class_id',
  });
  const allowsCoverTextOverride = useWatch({
    control: form.control,
    name: 'allows_cover_text_override',
  });
  const supportsFleet = useWatch({
    control: form.control,
    name: 'supports_fleet',
  });
  const definitionItemValues =
    useWatch({
      control: form.control,
      name: 'definition_items',
    }) ?? [];
  const addonValues =
    useWatch({
      control: form.control,
      name: 'addons',
    }) ?? [];
  const documentRequirementValues =
    useWatch({
      control: form.control,
      name: 'document_requirements',
    }) ?? [];

  const canSave = canUpdate && !readOnly;

  function onSave(values: UpsertProductVersionDto) {
    if (!version) return;
    updateDraft.mutate({ versionId: version.id, data: values });
  }

  async function onSaveThenSubmitReview(values: UpsertProductVersionDto) {
    if (!version) return;
    await updateDraft.mutateAsync({ versionId: version.id, data: values });
    submitReview.mutate(version.id);
  }

  // Approvers publish drafts they authored directly; the server re-checks
  // that nobody else has edited the draft.
  const canSelfPublish =
    canPublish && !!version && version.created_by === user?.id;

  async function onSaveThenPublish(values: UpsertProductVersionDto) {
    if (!version) return;
    await updateDraft.mutateAsync({ versionId: version.id, data: values });
    publishVersion.mutate(version.id);
  }

  if (!product) {
    return (
      <div className="space-y-5" role="status" aria-label="Loading product">
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  const createNewVersion = () =>
    createVersion.mutate(undefined, {
      onSuccess: (created) => setSelectedVersionId(created.id),
    });

  const headerActions = (
    <>
      {version?.status === 'DRAFT' && version.review_status !== 'IN_REVIEW' && (
        <>
          {canSave && (
            <Button
              variant="outline"
              onClick={form.handleSubmit(onSave)}
              disabled={updateDraft.isPending}
            >
              Save
            </Button>
          )}
          {canSubmitReview && (
            <Button
              onClick={form.handleSubmit(onSaveThenSubmitReview)}
              disabled={updateDraft.isPending || submitReview.isPending}
            >
              Submit for review
            </Button>
          )}
          {canSelfPublish && (
            <Button
              onClick={form.handleSubmit(onSaveThenPublish)}
              disabled={updateDraft.isPending || publishVersion.isPending}
            >
              Publish
            </Button>
          )}
        </>
      )}

      {version?.status === 'DRAFT' && version.review_status === 'IN_REVIEW' && (
        <>
          {canReview && (
            <Button
              variant="outline"
              onClick={() => setRejectOpen(true)}
              disabled={rejectVersion.isPending}
            >
              Reject
            </Button>
          )}
          {canReview && (
            <Button
              variant="outline"
              onClick={() => returnToDraft.mutate(version.id)}
              disabled={returnToDraft.isPending}
            >
              Return to draft
            </Button>
          )}
          {canPublish && (
            <Button
              onClick={() => publishVersion.mutate(version.id)}
              disabled={publishVersion.isPending}
            >
              Publish
            </Button>
          )}
        </>
      )}

      {version?.status === 'PUBLISHED' && (
        <>
          {canRetire && (
            <Button
              variant="destructive"
              onClick={() => retireVersion.mutate(version.id)}
              disabled={retireVersion.isPending}
            >
              Retire
            </Button>
          )}
          {canCreateVersion && (
            <Button
              onClick={createNewVersion}
              disabled={createVersion.isPending}
            >
              Create new version
            </Button>
          )}
        </>
      )}

      {version?.status === 'RETIRED' && canCreateVersion && (
        <Button onClick={createNewVersion} disabled={createVersion.isPending}>
          Create new version
        </Button>
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={product.product_name}
        status={<StatusBadge status={product.lifecycle_status} />}
        meta={[
          product.product_code,
          product.category?.name,
          product.business_line === 'MOTOR' ? 'Motor' : 'Non-motor',
        ]
          .filter(Boolean)
          .join(' · ')}
        action={headerActions}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Select
          value={effectiveSelectedVersionId ?? undefined}
          onValueChange={setSelectedVersionId}
        >
          <SelectTrigger className="w-full sm:w-64" aria-label="Version">
            <SelectValue placeholder="Select version" />
          </SelectTrigger>
          <SelectContent>
            {versions.map((v) => (
              <SelectItem key={v.id} value={v.id}>
                v{v.version_number} — {humanize(v.status)} /{' '}
                {humanize(v.review_status)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {version && <VersionStatusBadge version={version} />}
      </div>

      {!version ? (
        <EmptyState title="No versions found for this product" />
      ) : (
        <Tabs defaultValue="wording" className="space-y-4">
          <TabsList>
            <TabsTrigger value="wording">Cover wording</TabsTrigger>
            <TabsTrigger value="coverages">
              Coverages &amp; benefits
            </TabsTrigger>
            <TabsTrigger value="addons">Add-ons</TabsTrigger>
            <TabsTrigger value="documents">Required documents</TabsTrigger>
            <TabsTrigger value="subclasses">Subclasses</TabsTrigger>
          </TabsList>

          <TabsContent value="wording">
            <SectionCard title="Cover wording">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <FormField id="pv-product-name" label="Product name">
                  <Input
                    {...form.register('product_name')}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField id="pv-tiramis-code" label="TIRAMIS product code">
                  <Input
                    {...form.register('tiramis_product_code')}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField id="pv-cover-note-type" label="Cover note type">
                  <Input
                    type="number"
                    {...form.register('cover_note_type', {
                      valueAsNumber: true,
                    })}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField
                  id="pv-cover-duration"
                  label="Default cover duration (days)"
                >
                  <Input
                    type="number"
                    {...form.register('default_cover_duration_days', {
                      valueAsNumber: true,
                    })}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField id="pv-currency" label="Currency">
                  <Input
                    {...form.register('currency_code')}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField id="pv-effective-from" label="Effective from">
                  <Input
                    type="date"
                    {...form.register('effective_from')}
                    disabled={readOnly}
                  />
                </FormField>
                <FormField id="pv-effective-to" label="Effective to">
                  <Input
                    type="date"
                    {...form.register('effective_to')}
                    disabled={readOnly}
                  />
                </FormField>
              </div>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                <FormField id="pv-description" label="Description">
                  <Textarea
                    {...form.register('description')}
                    disabled={readOnly}
                    rows={2}
                  />
                </FormField>
                <FormField
                  id="pv-cover-note-description"
                  label="Cover note description"
                >
                  <Textarea
                    {...form.register('cover_note_description')}
                    disabled={readOnly}
                    rows={2}
                  />
                </FormField>
                <FormField id="pv-operative-clause" label="Operative clause">
                  <Textarea
                    {...form.register('operative_clause')}
                    disabled={readOnly}
                    rows={3}
                  />
                </FormField>
                <FormField
                  id="pv-policy-operative-clause"
                  label="Policy operative clause"
                >
                  <Textarea
                    {...form.register('policy_operative_clause')}
                    disabled={readOnly}
                    rows={3}
                  />
                </FormField>
                <FormField
                  id="pv-special-conditions"
                  label="Special conditions"
                >
                  <Textarea
                    {...form.register('special_conditions')}
                    disabled={readOnly}
                    rows={2}
                  />
                </FormField>
                <FormField id="pv-exclusions" label="Exclusions">
                  <Textarea
                    {...form.register('exclusions')}
                    disabled={readOnly}
                    rows={2}
                  />
                </FormField>
              </div>

              <div className="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-4">
                <label className="flex items-center gap-3 text-sm text-slate-900">
                  <Switch
                    checked={allowsCoverTextOverride}
                    onCheckedChange={(v) =>
                      form.setValue('allows_cover_text_override', v)
                    }
                    disabled={readOnly}
                  />
                  Allow quotation wording overrides
                </label>
                {product.business_line === 'MOTOR' && (
                  <label className="flex items-center gap-3 text-sm text-slate-900">
                    <Switch
                      checked={supportsFleet}
                      onCheckedChange={(v) =>
                        form.setValue('supports_fleet', v)
                      }
                      disabled={readOnly}
                    />
                    Supports motor fleet
                  </label>
                )}
              </div>
            </SectionCard>
          </TabsContent>

          <TabsContent value="coverages">
            <SectionCard
              title="Coverages & benefits"
              flush
              action={
                !readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      definitionItems.append({
                        code: '',
                        item_type: 'COVERAGE',
                        title: '',
                        description: '',
                        is_mandatory: true,
                        sort_order: 100,
                      })
                    }
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" /> Add item
                  </Button>
                )
              }
            >
              {definitionItems.fields.length === 0 ? (
                <EmptyState title="No coverages or benefits" />
              ) : (
                <div className="divide-y divide-slate-200">
                  {definitionItems.fields.map((field, index) => (
                    <div
                      key={field.id}
                      className="grid gap-2 px-5 py-3 sm:grid-cols-12"
                    >
                      <Input
                        className="sm:col-span-2"
                        placeholder="Code"
                        aria-label="Code"
                        disabled={readOnly}
                        {...form.register(`definition_items.${index}.code`)}
                      />
                      <Select
                        value={definitionItemValues[index]?.item_type}
                        onValueChange={(v) =>
                          form.setValue(
                            `definition_items.${index}.item_type`,
                            v as ProductDefinitionItemType,
                          )
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger
                          className="sm:col-span-2"
                          aria-label="Item type"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ITEM_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {humanize(t)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Input
                        className="sm:col-span-3"
                        placeholder="Title"
                        aria-label="Title"
                        disabled={readOnly}
                        {...form.register(`definition_items.${index}.title`)}
                      />
                      <Input
                        className="sm:col-span-4"
                        placeholder="Description"
                        aria-label="Description"
                        disabled={readOnly}
                        {...form.register(
                          `definition_items.${index}.description`,
                        )}
                      />
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="sm:col-span-1"
                          aria-label="Remove item"
                          onClick={() => definitionItems.remove(index)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </TabsContent>

          <TabsContent value="addons">
            <SectionCard
              title="Add-ons"
              flush
              action={
                !readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      addons.append({
                        code: '',
                        name: '',
                        is_optional: true,
                        is_default_selected: false,
                        allows_separate_sum_insured: false,
                      })
                    }
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" /> Add add-on
                  </Button>
                )
              }
            >
              {addons.fields.length === 0 ? (
                <EmptyState title="No add-ons" />
              ) : (
                <div className="divide-y divide-slate-200">
                  {addons.fields.map((field, index) => (
                    <div
                      key={field.id}
                      className="grid items-center gap-2 px-5 py-3 sm:grid-cols-12"
                    >
                      <Input
                        className="sm:col-span-2"
                        placeholder="Code"
                        aria-label="Code"
                        disabled={readOnly}
                        {...form.register(`addons.${index}.code`)}
                      />
                      <Input
                        className="sm:col-span-4"
                        placeholder="Name"
                        aria-label="Name"
                        disabled={readOnly}
                        {...form.register(`addons.${index}.name`)}
                      />
                      <Input
                        className="sm:col-span-2"
                        placeholder="TIRAMIS code"
                        aria-label="TIRAMIS code"
                        disabled={readOnly}
                        {...form.register(`addons.${index}.tiramis_addon_code`)}
                      />
                      <Input
                        className="sm:col-span-2"
                        type="number"
                        placeholder="Max qty"
                        aria-label="Maximum quantity"
                        disabled={readOnly}
                        {...form.register(`addons.${index}.maximum_quantity`, {
                          valueAsNumber: true,
                        })}
                      />
                      <label className="flex items-center gap-2 text-xs font-medium text-slate-600 sm:col-span-1">
                        <Checkbox
                          checked={addonValues[index]?.is_optional}
                          onCheckedChange={(v) =>
                            form.setValue(`addons.${index}.is_optional`, !!v)
                          }
                          disabled={readOnly}
                        />
                        Optional
                      </label>
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="sm:col-span-1"
                          aria-label="Remove add-on"
                          onClick={() => addons.remove(index)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </TabsContent>

          <TabsContent value="documents">
            <SectionCard
              title="Required documents"
              flush
              action={
                !readOnly && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      documentRequirements.append({
                        code: '',
                        requirement_type: 'OTHER',
                        applies_to: 'QUOTATION',
                        name: '',
                        is_mandatory: true,
                      })
                    }
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" /> Add
                    requirement
                  </Button>
                )
              }
            >
              {documentRequirements.fields.length === 0 ? (
                <EmptyState title="No required documents" />
              ) : (
                <div className="divide-y divide-slate-200">
                  {documentRequirements.fields.map((field, index) => (
                    <div
                      key={field.id}
                      className="grid gap-2 px-5 py-3 sm:grid-cols-12"
                    >
                      <Input
                        className="sm:col-span-2"
                        placeholder="Code"
                        aria-label="Code"
                        disabled={readOnly}
                        {...form.register(
                          `document_requirements.${index}.code`,
                        )}
                      />
                      <Input
                        className="sm:col-span-3"
                        placeholder="Name"
                        aria-label="Name"
                        disabled={readOnly}
                        {...form.register(
                          `document_requirements.${index}.name`,
                        )}
                      />
                      <Select
                        value={
                          documentRequirementValues[index]?.requirement_type
                        }
                        onValueChange={(v) =>
                          form.setValue(
                            `document_requirements.${index}.requirement_type`,
                            v as ProductDocumentRequirementType,
                          )
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger
                          className="sm:col-span-3"
                          aria-label="Document type"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {DOC_TYPES.map((t) => (
                            <SelectItem key={t} value={t}>
                              {humanize(t)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Select
                        value={documentRequirementValues[index]?.applies_to}
                        onValueChange={(v) =>
                          form.setValue(
                            `document_requirements.${index}.applies_to`,
                            v as ProductRequirementAppliesTo,
                          )
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger
                          className="sm:col-span-3"
                          aria-label="Required at"
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {DOC_STAGES.map((stage) => (
                            <SelectItem key={stage} value={stage}>
                              {humanize(stage)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {!readOnly && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="sm:col-span-1"
                          aria-label="Remove requirement"
                          onClick={() => documentRequirements.remove(index)}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </TabsContent>

          <TabsContent value="subclasses">
            <SectionCard title="Subclasses" flush>
              {subClasses.length === 0 ? (
                <EmptyState title="No subclasses for this product" />
              ) : (
                <div className="divide-y divide-slate-200">
                  {subClasses.map((sc) => {
                    const checked = selectedSubClassIds.includes(sc.id);
                    return (
                      <div
                        key={sc.id}
                        className="flex items-center gap-3 px-5 py-3"
                      >
                        <Checkbox
                          checked={checked}
                          disabled={readOnly}
                          aria-label={`Include ${sc.name}`}
                          onCheckedChange={(v) => {
                            const next = v
                              ? [...selectedSubClassIds, sc.id]
                              : selectedSubClassIds.filter(
                                  (id) => id !== sc.id,
                                );
                            form.setValue('sub_class_ids', next);
                            if (!v && defaultSubClassId === sc.id) {
                              form.setValue('default_sub_class_id', null);
                            }
                          }}
                        />
                        <span className="flex-1 text-sm text-slate-900">
                          <span className="font-mono text-xs text-slate-500">
                            {sc.code}
                          </span>{' '}
                          {sc.name}
                        </span>
                        <label className="flex items-center gap-2 text-xs font-medium text-slate-500">
                          <Radio
                            name="default_sub_class"
                            disabled={readOnly || !checked}
                            checked={defaultSubClassId === sc.id}
                            onChange={() =>
                              form.setValue('default_sub_class_id', sc.id)
                            }
                          />
                          Default
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          </TabsContent>
        </Tabs>
      )}

      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Reject version</DialogTitle>
          </DialogHeader>
          <Textarea
            value={rejectComments}
            onChange={(e) => setRejectComments(e.target.value)}
            rows={4}
            aria-label="Reason for rejection"
            placeholder="Explain what needs to change…"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRejectOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={!rejectComments.trim() || rejectVersion.isPending}
              onClick={() => {
                if (!version) return;
                rejectVersion.mutate(
                  { versionId: version.id, comments: rejectComments },
                  {
                    onSuccess: () => {
                      setRejectOpen(false);
                      setRejectComments('');
                    },
                  },
                );
              }}
            >
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
