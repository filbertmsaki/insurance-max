import { BadRequestException, Injectable } from '@nestjs/common';

import { calculateTax } from '../../finance/taxation/tax-calculation/approved-tax-amount';
import { DecimalUtil } from '../../../shared/finance/decimal.util';
import { RegulatoryLevyRule } from '../entities/regulatory-levy-rule.entity';

@Injectable()
export class RegulatoryLevyCalculationService {
  calculate(rule: RegulatoryLevyRule, basisAmount: string | number) {
    const basisValue = DecimalUtil.value(basisAmount);
    let amount = DecimalUtil.value(0);

    switch (rule.rate_type) {
      case 'PERCENTAGE':
        amount = basisValue.mul(DecimalUtil.value(rule.rate_value)).div(100);
        break;
      case 'FIXED':
        amount = DecimalUtil.value(rule.rate_value);
        break;
      default:
        throw new BadRequestException('Unsupported levy rate type.');
    }

    const approved = rule.calculation_configuration;
    let precision = 4;
    if (rule.statutory_rule_id && approved) {
      const scale = approved.currencyScale;
      if (
        typeof scale !== 'number' ||
        !Number.isInteger(scale) ||
        scale < 0 ||
        scale > 12
      )
        throw new BadRequestException(
          'The approved levy rule requires its book currency precision.',
        );
      amount = calculateTax(basisValue, approved, scale);
      precision = Math.max(4, scale);
    }
    if (rule.minimum_amount != null) {
      amount = amount.greaterThan(rule.minimum_amount)
        ? amount
        : DecimalUtil.value(rule.minimum_amount);
    }

    if (rule.maximum_amount != null) {
      amount = amount.lessThan(rule.maximum_amount)
        ? amount
        : DecimalUtil.value(rule.maximum_amount);
    }

    return amount.toFixed(precision);
  }
}
