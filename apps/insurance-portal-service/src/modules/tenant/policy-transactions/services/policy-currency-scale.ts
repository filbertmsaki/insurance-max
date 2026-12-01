import { UnprocessableEntityException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

/** Policy transactions store four decimal places. An active book may require fewer. */
export async function policyCurrencyScale(
  m: EntityManager,
  company: string,
  currency: string,
) {
  const [book] = await m.query(
    "SELECT (controls->'currencyScales'->>$2)::int scale FROM finance_operating_setups WHERE company_id=$1 AND book_role='PRIMARY' AND withdrawn_at IS NULL FOR SHARE",
    [company, currency],
  );
  if (!book) return 4;
  if (!Number.isInteger(book.scale) || book.scale < 0)
    throw new UnprocessableEntityException(
      'Configure the policy currency in the primary finance book.',
    );
  return Math.min(book.scale, 4);
}
