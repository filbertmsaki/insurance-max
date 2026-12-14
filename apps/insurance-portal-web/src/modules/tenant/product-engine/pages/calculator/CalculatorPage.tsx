import { useState } from 'react';
import { Calculator, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { PageHeader } from '@/components/shared/PageHeader';
import { SectionCard } from '@/components/shared/DetailSections';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  useAllActiveCategories,
  useAllActiveProducts,
  useRisksByProduct,
} from '@/modules/tenant/product-engine/hooks';
import { createBrowserSafeId } from '@/lib/ids';
import { getApiErrorMessage } from '@/lib/api-error';
import type { RiskPremiumResult } from '@/types/product-engine';
import {
  PremiumBreakdown,
  PricingSummary,
  RiskPricingForm,
  resolvePricingSumInsured,
  usePricingCalculator,
  type PricingCalculationState,
  type PricingFactorValues,
} from '@/modules/pricing';

interface RiskEntry {
  id: string;
  risk_id: string;
  risk_name: string;
  risk_code: string;
  factorValues: PricingFactorValues;
}

export function CalculatorPage() {
  const [selectedCategoryId, setSelectedCategoryId] = useState('');
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedRiskId, setSelectedRiskId] = useState('');
  const [entries, setEntries] = useState<RiskEntry[]>([]);
  const [results, setResults] = useState<RiskPremiumResult[]>([]);
  const [grandTotal, setGrandTotal] = useState<number | null>(null);
  const [singleResult, setSingleResult] = useState<RiskPremiumResult | null>(
    null,
  );
  const { calculateSingleMutation, calculateMultiMutation } =
    usePricingCalculator();

  const { data: categories = [] } = useAllActiveCategories();
  const { data: products = [] } = useAllActiveProducts(selectedCategoryId);
  const { data: risks = [] } = useRisksByProduct({
    category_id: selectedCategoryId,
    product_id: selectedProductId,
  });

  const selectedRisk = risks.find((risk) => risk.id === selectedRiskId);
  const isSingle = entries.length === 1;
  const isCalculating =
    calculateSingleMutation.isPending || calculateMultiMutation.isPending;
  const hasResults = singleResult !== null || results.length > 0;
  const pricingState: PricingCalculationState = isCalculating
    ? 'LOADING'
    : calculateSingleMutation.isError || calculateMultiMutation.isError
      ? 'ERROR'
      : hasResults
        ? 'CALCULATED'
        : 'IDLE';

  function addRisk() {
    if (!selectedRisk) {
      return;
    }

    setEntries((previous) => [
      ...previous,
      {
        id: createBrowserSafeId(),
        risk_id: selectedRisk.id,
        risk_name: selectedRisk.risk_name,
        risk_code: selectedRisk.risk_code,
        factorValues: {},
      },
    ]);
    setSingleResult(null);
    setResults([]);
    setGrandTotal(null);
  }

  function removeEntry(id: string) {
    setEntries((previous) => previous.filter((entry) => entry.id !== id));
  }

  function updateEntry(id: string, factorValues: PricingFactorValues) {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.id === id ? { ...entry, factorValues } : entry,
      ),
    );
  }

  async function calculateSingle() {
    if (entries.length !== 1) {
      return;
    }

    try {
      const entry = entries[0];
      const result = await calculateSingleMutation.mutateAsync({
        risk_id: entry.risk_id,
        sum_insured: resolvePricingSumInsured(entry.factorValues),
        factors: entry.factorValues,
      });
      setSingleResult(result);
      setResults([]);
      setGrandTotal(
        result.premium_breakdown?.totals.payable_premium ??
          result.premium_including_charges ??
          result.final_premium,
      );
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  async function calculateAll() {
    try {
      const response = await calculateMultiMutation.mutateAsync({
        risks: entries.map((entry) => ({
          risk_id: entry.risk_id,
          sum_insured: resolvePricingSumInsured(entry.factorValues),
          factors: entry.factorValues,
        })),
      });
      setResults(response.risks);
      setGrandTotal(
        response.premium_breakdown?.totals.payable_premium ??
          response.grand_total,
      );
      setSingleResult(null);
    } catch (error) {
      toast.error(getApiErrorMessage(error));
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Premium calculator" />

      <SectionCard title="Select risk">
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto]">
          <div className="space-y-1.5">
            <Label htmlFor="calculator-category">Category</Label>
            <Select
              value={selectedCategoryId || 'none'}
              onValueChange={(value) => {
                setSelectedCategoryId(value === 'none' ? '' : value);
                setSelectedProductId('');
                setSelectedRiskId('');
              }}
            >
              <SelectTrigger id="calculator-category">
                <SelectValue placeholder="Category..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">- Select -</SelectItem>
                {categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="calculator-product">Product</Label>
            <Select
              value={selectedProductId || 'none'}
              onValueChange={(value) => {
                setSelectedProductId(value === 'none' ? '' : value);
                setSelectedRiskId('');
              }}
              disabled={!selectedCategoryId}
            >
              <SelectTrigger id="calculator-product">
                <SelectValue placeholder="Product..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">- Select -</SelectItem>
                {products.map((product) => (
                  <SelectItem key={product.id} value={product.id}>
                    {product.product_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="calculator-risk">Risk</Label>
            <Select
              value={selectedRiskId || 'none'}
              onValueChange={(value) =>
                setSelectedRiskId(value === 'none' ? '' : value)
              }
              disabled={!selectedProductId}
            >
              <SelectTrigger id="calculator-risk">
                <SelectValue placeholder="Risk..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">- Select -</SelectItem>
                {risks.map((risk) => (
                  <SelectItem key={risk.id} value={risk.id}>
                    {risk.risk_name} ({risk.risk_code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button onClick={addRisk} disabled={!selectedRiskId}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add risk
          </Button>
        </div>
      </SectionCard>

      {entries.length > 0 ? (
        <>
          {entries.map((entry, index) => (
            <RiskPricingForm
              key={entry.id}
              index={index}
              riskId={entry.risk_id}
              riskName={entry.risk_name}
              riskCode={entry.risk_code}
              factorValues={entry.factorValues}
              onChange={(factorValues) => updateEntry(entry.id, factorValues)}
              onRemove={() => removeEntry(entry.id)}
            />
          ))}

          <div className="flex justify-end">
            {isSingle ? (
              <Button onClick={calculateSingle} disabled={isCalculating}>
                <Calculator className="h-4 w-4" aria-hidden="true" />
                {isCalculating ? 'Calculating...' : 'Calculate premium'}
              </Button>
            ) : (
              <Button onClick={calculateAll} disabled={isCalculating}>
                <Calculator className="h-4 w-4" aria-hidden="true" />
                {isCalculating
                  ? 'Calculating...'
                  : `Calculate all (${entries.length} risks)`}
              </Button>
            )}
          </div>
        </>
      ) : null}

      <PricingSummary total={grandTotal} state={pricingState} />

      {singleResult ? <PremiumBreakdown result={singleResult} /> : null}
      {results.map((result) => (
        <PremiumBreakdown
          key={`${result.risk_id}-${result.rule_id}`}
          result={result}
        />
      ))}
    </div>
  );
}
