import type { EntityManager } from 'typeorm';
import { usesInsuranceMeasurement } from '../../accounting/general-ledger/finance-book-request';
import type { CurrencyContextInput } from '../../accounting/general-ledger/finance-ledger-foundation.types';
import { reviewedNativeComponent } from '../../accounting/general-ledger/finance-native-sources';
import { hasApprovedMeasurementIssuer } from '../../accounting/general-ledger/finance-ifrs-premiums';
import { approvedFiscalConnection } from '../../cycles/fiscal-delivery';

type ReadinessAction =
  | 'RELEASE'
  | 'SOURCE_POSTING'
  | 'POSTING_RULES'
  | 'CASH_ACCOUNTS'
  | 'MEASUREMENT'
  | 'FISCAL_CONNECTION';

type Status =
  | { state: 'READY' }
  | { state: 'ACTION_REQUIRED'; instruction: string; action: ReadinessAction }
  | { state: 'NOT_APPLICABLE'; instruction: string };

const areas = [
  'journals',
  'invoicing',
  'premiumBilling',
  'collections',
  'collectionFunding',
  'payoutFunding',
  'measurement',
  'fiscalConnection',
] as const;

const action = (instruction: string, target: ReadinessAction): Status => ({
  state: 'ACTION_REQUIRED',
  instruction,
  action: target,
});
const ready = (
  enabled: boolean,
  instruction: string,
  target: ReadinessAction = 'POSTING_RULES',
): Status => (enabled ? { state: 'READY' } : action(instruction, target));
const unavailable = (instruction: string): Status => ({
  state: 'NOT_APPLICABLE',
  instruction,
});

export async function operatingBookReadiness(
  m: EntityManager,
  activationId: string | undefined,
  bookId: string,
  companyId: string,
  setupBlockers: string[],
): Promise<Record<(typeof areas)[number], Status>> {
  const blocked = (instruction: string, target: ReadinessAction = 'RELEASE') =>
    Object.fromEntries(
      areas.map((key) => [key, action(instruction, target)]),
    ) as Record<(typeof areas)[number], Status>;
  if (!activationId) return blocked('Activate a reviewed accounting book.');
  if (setupBlockers.length) return blocked(setupBlockers[0]);

  const [book]: {
    context: CurrencyContextInput;
    company_type: string;
    primaryBook: boolean;
    postingEnabled: boolean;
    collectionRoles: string[];
    payoutsFunded: boolean;
  }[] = await m.query(
    `SELECT a.context, co.company_type, a.book_role='PRIMARY' AS "primaryBook",
        a.source_posting_enabled AS "postingEnabled",
        ARRAY(SELECT DISTINCT cash.role FROM finance_cb_accounts cash
          CROSS JOIN LATERAL jsonb_array_elements(a.controls->'paymentMethods') AS method
          WHERE cash.book_id=a.book_id AND cash.active
            AND cash.starts<=a.local_date
            AND cash.account_code=method->>'accountCode'
            AND method->>'direction' IN ('INCOMING','BOTH')) AS "collectionRoles",
        EXISTS (SELECT 1 FROM finance_cb_accounts cash
          CROSS JOIN LATERAL jsonb_array_elements(a.controls->'paymentMethods') AS method
          WHERE cash.book_id=a.book_id AND cash.active
            AND cash.starts<=a.local_date
            AND cash.account_code=method->>'accountCode'
            AND method->>'direction' IN ('OUTGOING','BOTH')) AS "payoutsFunded"
     FROM finance_effective_book_settings a
     JOIN companies co ON co.id=a.company_id
     WHERE a.id=$1 AND a.book_id=$2 AND a.company_id=$3`,
    [activationId, bookId, companyId],
  );
  if (!book?.postingEnabled)
    return blocked(
      'Enable source posting for the reviewed ledger release.',
      'SOURCE_POSTING',
    );

  const components = book.context.allowedComponents;
  const measurement = usesInsuranceMeasurement(book);
  const invoice = reviewedNativeComponent(
    book.context,
    'INVOICE_ISSUED',
    'INVOICE',
    'ORDINARY',
  );
  const premium = measurement
    ? reviewedNativeComponent(
        book.context,
        'INVOICE_ISSUED',
        'INVOICE',
        'BILLING_MEMORANDUM',
      )
    : invoice;
  const receipt = reviewedNativeComponent(
    book.context,
    measurement ? 'PREMIUM_RECEIPT_POSTED' : 'RECEIPT_POSTED',
    'RECEIPT',
    'CASH',
  );
  const requiresPrimary = unavailable(
    'Insurance operations use the primary accounting book.',
  );
  return {
    journals: ready(
      components.some(
        (component) =>
          component.origin === 'FIN02_GL' &&
          component.component === 'MANUAL' &&
          component.owner === 'FINANCE' &&
          component.sourceEventType === null,
      ),
      'Review the manual journal accounts and posting rule.',
    ),
    invoicing: book.primaryBook
      ? ready(!!invoice, 'Approve the posting rule for ordinary invoices.')
      : requiresPrimary,
    premiumBilling: book.primaryBook
      ? ready(
          !!premium,
          'Review the applicable premium billing policy and posting rule.',
        )
      : requiresPrimary,
    collections: !book.primaryBook
      ? requiresPrimary
      : ready(
          !!receipt && (!measurement || !!premium),
          'Review billing and collection posting rules for the primary book.',
        ),
    collectionFunding: book.primaryBook
      ? ready(
          book.collectionRoles.some((role) =>
            receipt?.debitRoles.includes(role),
          ),
          'Register an approved bank, wallet, or till linked to a collection posting account.',
          'CASH_ACCOUNTS',
        )
      : requiresPrimary,
    payoutFunding: book.primaryBook
      ? ready(
          book.payoutsFunded,
          'Register an approved bank, wallet, or till for outgoing payments.',
          'CASH_ACCOUNTS',
        )
      : requiresPrimary,
    measurement: !measurement
      ? unavailable(
          'An IFRS insurance measurement basis does not apply to this book.',
        )
      : !components.some(
            (component) =>
              component.origin === 'IFRS17_ENGINE' &&
              component.owner === 'IFRS17_ENGINE' &&
              component.effect === 'INSURANCE_MEASUREMENT' &&
              component.sourceEventType === 'IFRS17_MEASUREMENT_APPROVED',
          )
        ? action(
            'Approve measurement posting rules and account roles.',
            'POSTING_RULES',
          )
        : ready(
            hasApprovedMeasurementIssuer(companyId, bookId),
            'Register the approved measurement issuer for this book.',
            'MEASUREMENT',
          ),
    fiscalConnection: book.primaryBook
      ? ready(
          !!(await approvedFiscalConnection(m, bookId, companyId)),
          'For provider delivery, configure the approved fiscal connection.',
          'FISCAL_CONNECTION',
        )
      : requiresPrimary,
  };
}
