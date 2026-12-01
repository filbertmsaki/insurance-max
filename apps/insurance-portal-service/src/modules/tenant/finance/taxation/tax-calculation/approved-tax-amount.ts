import Decimal from 'decimal.js';

const Money = Decimal.clone({ precision: 52 });

export const taxRounding = {
  HALF_UP: Decimal.ROUND_HALF_UP,
  HALF_EVEN: Decimal.ROUND_HALF_EVEN,
  DOWN: Decimal.ROUND_DOWN,
} as const;
export function calculateTax(
  basis: Decimal,
  rule: Record<string, any>,
  scale: number,
) {
  const taxable = new Money(basis);
  const raw =
    rule.method === 'FIXED'
      ? new Money(rule.rate)
      : rule.method === 'EXEMPT'
        ? new Money(0)
        : rule.basis === 'INCLUSIVE'
          ? taxable.mul(rule.rate).div(new Money(100).plus(rule.rate))
          : taxable.mul(rule.rate).div(100);
  return raw.toDecimalPlaces(
    scale,
    taxRounding[rule.rounding as keyof typeof taxRounding],
  );
}
