import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { roundMoney } from '@insurance-max/portal-shared/utils/pricing-calculation.util';
import { In, Repository } from 'typeorm';
import { Tax } from '../../taxes/entities/tax.entity';
import { statutoryPricing } from './statutory-pricing';
import type {
  PricingChargeBreakdown,
  PricingChargeCalculationInput,
  PricingChargeSummary,
} from '../domain/pricing.types';
import {
  assertTaxEffective,
  calculatePercentageTaxes,
} from '../../../shared/finance/tax-calculation';

@Injectable()
export class PricingChargeService {
  constructor(
    @InjectRepository(Tax) private readonly taxRepository: Repository<Tax>,
  ) {}

  async calculateCharges(
    companyId: string,
    input: PricingChargeCalculationInput,
  ): Promise<PricingChargeSummary & { charges: PricingChargeBreakdown[] }> {
    if (input.tax_rule_ids?.length)
      throw new BadRequestException(
        'Tax rules are no longer supported. Select catalogue taxes using tax_codes.',
      );
    const selectedCodes =
      input.tax_codes === undefined || input.tax_codes === null
        ? null
        : input.tax_codes;
    const defaultTax =
      selectedCodes === null
        ? await this.taxRepository.findOne({
            where: {
              company_id: companyId,
              is_active: true,
              is_default: true,
            },
          })
        : null;
    const codes = [
      ...new Set(
        (selectedCodes ?? (defaultTax ? [defaultTax.tax_code] : []))
          .map((code) => code.trim().toUpperCase())
          .filter(Boolean),
      ),
    ];
    if (selectedCodes === null && !defaultTax) {
      throw new BadRequestException(
        'No active default tax is configured. Configure a default tax before calculating taxable premium.',
      );
    }
    const taxes = codes.length
      ? await this.taxRepository.find({
          where: {
            company_id: companyId,
            is_active: true,
            tax_code: In(codes),
          },
        })
      : [];
    const byCode = new Map(taxes.map((tax) => [tax.tax_code, tax]));
    const date = (input.effective_date ?? new Date().toISOString()).slice(
      0,
      10,
    );
    const exemptions = new Map<string, { type: string; reference: string }>();
    for (const exemption of input.tax_exemptions ?? []) {
      if (
        !codes.includes(exemption.tax_code) ||
        exemptions.has(exemption.tax_code) ||
        !exemption.type?.trim() ||
        !exemption.reference?.trim()
      )
        throw new BadRequestException(
          'Each exemption requires a selected tax code, type and reference.',
        );
      exemptions.set(exemption.tax_code, exemption);
    }
    const governed = await statutoryPricing(
      this.taxRepository.manager,
      companyId,
      codes,
      byCode,
      input,
      date,
    );
    const calculation =
      governed ??
      calculatePercentageTaxes(
        input.tax_inclusive_premium ?? input.net_premium,
        codes.map((code) => {
          const tax = byCode.get(code);
          if (!tax)
            throw new BadRequestException(
              `Tax ${code} is unavailable. Select an active tax from the tax catalogue.`,
            );
          assertTaxEffective(tax.calculation_options, date);
          const exemption = exemptions.get(code);
          return {
            code,
            rate: tax.tax_rate,
            exempt: !!exemption,
            exemptionType: exemption?.type,
            exemptionReference: exemption?.reference,
          };
        }),
        input.tax_inclusive_premium === undefined ? 'EXCLUSIVE' : 'INCLUSIVE',
      );
    const charges: PricingChargeBreakdown[] = codes.map((code, index) => {
      const tax = byCode.get(code);
      if (!tax)
        throw new BadRequestException(
          'Tax ' +
            code +
            ' is unavailable. Select an active tax from the tax catalogue.',
        );
      const line = governed?.items[index],
        rule = line?.r;
      return {
        ...(rule
          ? { statutory_rule_id: rule.id, statutory_rule_version: rule.version }
          : {}),
        is_exempt: line?.exempt ?? exemptions.has(code),
        exemption_type: exemptions.get(code)?.type ?? null,
        exemption_reference: exemptions.get(code)?.reference ?? null,
        applied_rule_id: tax.id,
        charge_code: tax.tax_code,
        charge_name: tax.tax_name,
        charge_category: rule
          ? rule.definition.family === 'STAMP'
            ? 'STAMP_DUTY'
            : rule.definition.family === 'LEVY'
              ? 'LEVY'
              : 'TAX'
          : assertTaxEffective(tax.calculation_options, date).category,
        charge_scope: 'COMPANY',
        charge_type: line?.fixed ? 'FIXED' : 'PERCENTAGE',
        calculation_base: 'NET_PREMIUM',
        base_amount: Number(calculation.charges[index].baseAmount),
        rate: line?.fixed ? null : Number(line?.rate ?? tax.tax_rate),
        fixed_amount: line?.fixed ? line.fixedAmount.toNumber() : null,
        minimum_charge_amount: null,
        maximum_charge_amount: null,
        computed_amount: Number(calculation.charges[index].amount),
        is_taxable: false,
        effective_from:
          rule?.starts ?? tax.calculation_options?.effective_from ?? '',
        effective_to: rule?.ends ?? tax.calculation_options?.effective_to ?? '',
        ledger_account_code:
          rule?.account ?? tax.calculation_options?.ledger_account_code ?? null,
        price_basis:
          input.tax_inclusive_premium === undefined ? 'EXCLUSIVE' : 'INCLUSIVE',
      };
    });
    const total = roundMoney(
      charges.reduce((sum, charge) => sum + charge.computed_amount, 0),
    );
    return {
      charges,
      total_charge_amount: total,
      taxable_charge_amount: 0,
      non_taxable_charge_amount: total,
      premium_including_charges: Number(calculation.total),
    };
  }
}
