import { BadRequestException } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import type { Tax } from '../../taxes/entities/tax.entity';
import type { PricingChargeCalculationInput } from '../domain/pricing.types';
import { assertTaxEffective } from '../../../shared/finance/tax-calculation';

type Rule = {
  id: string;
  code: string;
  starts: string;
  ends: string;
  currency: string;
  definition: Record<string, any>;
  account: string;
  version: number;
};
const rounding = {
  HALF_UP: Decimal.ROUND_HALF_UP,
  HALF_EVEN: Decimal.ROUND_HALF_EVEN,
  DOWN: Decimal.ROUND_DOWN,
} as const;
const exact = Decimal.clone({ precision: 52 });
export async function statutoryPricing(
  m: EntityManager | undefined,
  company: string,
  codes: string[],
  catalogue: Map<string, Tax>,
  input: PricingChargeCalculationInput,
  day: string,
) {
  if (!codes.length || !m?.query) return;
  const [schema] = await m.query(
    "SELECT to_regclass('public.finance_statutory_rules') IS NOT NULL installed",
  );
  if (!schema?.installed) return;
  const rows: Rule[] = await m.query(
    `SELECT r.id,r.code,r.starts::text,r.ends::text,r.currency,r.definition,r.version,r.definition->>'payableAccount' account
   FROM finance_statutory_rules r WHERE r.company_id=$1 AND r.code=ANY($2)`,
    [company, codes],
  );
  if (!rows.length) return;
  const currency =
    input.currency_code ??
    (
      await m.query(
        "SELECT controls->>'functionalCurrency' code FROM finance_fin01_primary($1)",
        [company],
      )
    )[0]?.code;
  const inclusive = input.tax_inclusive_premium != null;
  const items = await Promise.all(
    codes.map(async (code) => {
      const versions = rows.filter((r) => r.code === code),
        matches = versions.filter(
          (r) => r.currency === currency && r.starts <= day && r.ends >= day,
        );
      const tax = catalogue.get(code);
      if (!tax || (versions.length && matches.length !== 1))
        throw new BadRequestException(
          'Select one approved premium tax version for ' +
            code +
            ' on ' +
            day +
            ' in ' +
            currency +
            '.',
        );
      const r = matches[0],
        d = r?.definition;
      if (
        d &&
        ![
          'ALL',
          'PREMIUM',
          'GROSS_WRITTEN_PREMIUM',
          input.product_id,
          input.risk_id,
          input.category_id,
        ].includes(d.applies)
      )
        throw new BadRequestException(
          'Selected tax rule does not apply to this premium.',
        );
      if (
        d &&
        (d.basis === 'PROFIT' ||
          d.basis !== (inclusive ? 'INCLUSIVE' : 'EXCLUSIVE'))
      )
        throw new BadRequestException(
          'Premium calculation basis differs from the approved tax rule.',
        );
      if (!d) assertTaxEffective(tax.calculation_options, day);
      const exemption = input.tax_exemptions?.find((x) => x.tax_code === code);
      if (
        exemption &&
        (!exemption.type?.trim() || !exemption.reference?.trim())
      )
        throw new BadRequestException(
          'Specify the exemption type and authority reference.',
        );
      if (r && exemption) {
        const [record] = await m.query(
          "SELECT id FROM finance_cycle_documents WHERE kind='EXEMPTION' AND company_id=$1 AND state='APPROVED' AND data->>'rule'=$2 AND data->>'authorityReference'=$3 AND data->>'party'=$4 AND day<=$5 AND (data->>'ends')::date>=$5",
          [company, r.id, exemption.reference, input.taxpayer_id ?? '', day],
        );
        if (!record)
          throw new BadRequestException(
            'The exemption must cover the taxpayer, tax version and premium date.',
          );
      }
      const exempt = !!exemption || d?.method === 'EXEMPT',
        fixed = d?.method === 'FIXED';
      return {
        r,
        exempt,
        fixed,
        rate: new exact(
          exempt || fixed ? 0 : d ? new exact(d.rate).div(100) : tax.tax_rate,
        ),
        fixedAmount: new exact(!exempt && fixed ? d!.rate : 0),
        round: d
          ? rounding[d.rounding as keyof typeof rounding]
          : Decimal.ROUND_HALF_UP,
      };
    }),
  );
  const governedScales = new Set(
    items.flatMap((i) => (i.r ? [i.r.definition.currencyScale ?? 2] : [])),
  );
  if (governedScales.size > 1)
    throw new BadRequestException(
      'Approved tax versions disagree on the currency scale.',
    );
  const scale = Number(Array.from(governedScales)[0] ?? 2);
  const gross = new exact(input.tax_inclusive_premium ?? input.net_premium);
  const fixed = items.reduce((sum, i) => sum.plus(i.fixedAmount), new exact(0)),
    rates = items.reduce((sum, i) => sum.plus(i.rate), new exact(0));
  const net = inclusive ? gross.minus(fixed).div(rates.plus(1)) : gross;
  if (!net.isFinite() || net.lt(0))
    throw new BadRequestException(
      'Premium cannot cover the selected statutory charges.',
    );
  const amounts = items.map((i) =>
    net.mul(i.rate).plus(i.fixedAmount).toDecimalPlaces(scale, i.round),
  );
  const total = amounts.reduce((sum, a) => sum.plus(a), new exact(0));
  return {
    items,
    charges: amounts.map((amount) => ({
      amount: amount.toFixed(scale),
      baseAmount: (inclusive ? gross.minus(total) : net).toFixed(scale),
    })),
    total: (inclusive ? gross : gross.plus(total)).toFixed(scale),
  };
}
