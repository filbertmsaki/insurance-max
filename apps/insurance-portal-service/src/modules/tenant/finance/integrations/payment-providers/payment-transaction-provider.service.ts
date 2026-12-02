import { ConflictException, Injectable } from '@nestjs/common';
import { PaymentTransactionStatus } from '@insurance-max/contracts';
import { EntityManager } from 'typeorm';

import { DecimalUtil } from '../../../../shared/finance/decimal.util';
import { IdentifierGeneratorService } from '../../../../shared/identifiers/identifier-generator.service';
import { Invoice } from '../../receivables/invoices/entities/invoice.entity';
import { PaymentTransaction } from '../../receivables/payment-transactions/entities/payment-transaction.entity';
import { PaymentProviderEvent } from './payment-provider.adapter';

@Injectable()
export class PaymentTransactionProviderService {
  constructor(private readonly identifierService: IdentifierGeneratorService) {}

  async applyProviderEvent(
    manager: EntityManager,
    event: PaymentProviderEvent,
    payloadHash: string,
    payloadRedacted: Record<string, unknown>,
  ): Promise<PaymentTransaction | null> {
    if (event.providerTransactionId?.trim()) {
      // Distinct webhook event IDs can refer to the same provider transaction.
      // Serialize their state transitions within the caller's transaction.
      await manager.query(
        'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [
          `provider-transaction:${event.providerCode}:${event.providerTransactionId.trim()}`,
        ],
      );
    }
    const existing = await this.findExistingTransaction(manager, event);

    if (existing) {
      if (event.companyId && existing.company_id !== event.companyId)
        throw new ConflictException(
          'Provider transaction company differs from the signed event.',
        );
      if (
        event.companyId &&
        existing.payment_reference &&
        existing.payment_reference !== event.paymentReference
      )
        throw new ConflictException(
          'Provider transaction reference differs from the original payment.',
        );
      if (event.status === PaymentTransactionStatus.SUCCESSFUL) {
        const expectedAmount = DecimalUtil.value(
          existing.provider_amount ?? existing.amount,
        );
        const receivedAmount = DecimalUtil.value(event.amount);
        const expectedCurrency = (
          existing.provider_currency_code ?? existing.currency
        )
          .trim()
          .toUpperCase();
        if (
          !receivedAmount.isFinite() ||
          receivedAmount.lessThanOrEqualTo(0) ||
          !receivedAmount.equals(expectedAmount) ||
          event.currencyCode.trim().toUpperCase() !== expectedCurrency
        ) {
          throw new ConflictException({
            code: 'PAYMENT_PROVIDER_AMOUNT_OR_CURRENCY_MISMATCH',
            message:
              'Provider confirmation does not match the recorded payment amount and currency.',
          });
        }
      }
      if (
        !this.canApplyStatusTransition(
          existing.status as PaymentTransactionStatus,
          event.status,
        )
      ) {
        throw new ConflictException({
          code: 'PAYMENT_PROVIDER_STATE_REGRESSION',
          message:
            'The provider event attempted to move the payment transaction backwards.',
        });
      }

      existing.status = event.status;
      existing.provider_event_id = event.eventId;
      existing.payment_method = existing.payment_method ?? null;
      existing.provider_payload_hash = payloadHash;
      existing.provider_payload_redacted = payloadRedacted;
      existing.payer_name = event.payerName ?? existing.payer_name;
      existing.payer_phone = event.payerPhone ?? existing.payer_phone;
      existing.payer_email = event.payerEmail ?? existing.payer_email;
      existing.payment_reference =
        event.paymentReference ?? existing.payment_reference;
      existing.received_at = event.receivedAt ?? existing.received_at;
      existing.settled_at = event.settledAt ?? existing.settled_at;

      if (
        event.status === PaymentTransactionStatus.FAILED ||
        event.status === PaymentTransactionStatus.CANCELLED ||
        event.status === PaymentTransactionStatus.EXPIRED
      ) {
        existing.failed_at = event.receivedAt ?? new Date();
      }

      return manager.getRepository(PaymentTransaction).save(existing);
    }

    if (
      event.companyId &&
      [
        PaymentTransactionStatus.REFUNDED,
        PaymentTransactionStatus.PARTIALLY_REFUNDED,
        PaymentTransactionStatus.REVERSED,
      ].some((status) => status === event.status)
    )
      return null;
    const match = await this.resolveInvoiceByReference(manager, event);
    const invoice = match?.invoice;

    if (!invoice) {
      return null;
    }

    const transactionNo =
      await this.identifierService.generatePaymentTransactionNumber(
        invoice.company_id,
        manager,
      );

    return manager.getRepository(PaymentTransaction).save(
      manager.getRepository(PaymentTransaction).create({
        company_id: invoice.company_id,
        customer_id: invoice.customer_id,
        invoice_id: invoice.id,
        receipt_id: null,
        transaction_no: transactionNo,
        provider: event.providerCode,
        provider_code: event.providerCode,
        provider_reference: event.paymentReference ?? transactionNo,
        provider_transaction_id: event.providerTransactionId,
        provider_event_id: event.eventId,
        internal_reference: transactionNo,
        payment_method: match?.method ?? null,
        status: event.status,
        amount: DecimalUtil.value(event.amount).toFixed(4),
        currency: event.currencyCode.trim().toUpperCase(),
        provider_amount: DecimalUtil.value(event.amount).toFixed(4),
        provider_currency_code: event.currencyCode.trim().toUpperCase(),
        exchange_rate: DecimalUtil.rate(1),
        payer_name: event.payerName,
        payer_phone: event.payerPhone,
        payer_email: event.payerEmail,
        payment_reference: event.paymentReference,
        provider_payload_hash: payloadHash,
        provider_payload_redacted: payloadRedacted,
        received_at: event.receivedAt,
        settled_at: event.settledAt,
        failed_at:
          event.status === PaymentTransactionStatus.FAILED
            ? (event.receivedAt ?? new Date())
            : null,
      }),
    );
  }

  private async findExistingTransaction(
    manager: EntityManager,
    event: PaymentProviderEvent,
  ): Promise<PaymentTransaction | null> {
    const repository = manager.getRepository(PaymentTransaction);

    if (event.providerTransactionId?.trim()) {
      const byProviderTransaction = await repository.findOne({
        where: {
          provider_code: event.providerCode,
          provider_transaction_id: event.providerTransactionId.trim(),
        },
      });

      if (byProviderTransaction) {
        return byProviderTransaction;
      }
    }

    if (event.eventId.trim()) {
      return repository.findOne({
        where: {
          provider_code: event.providerCode,
          provider_event_id: event.eventId.trim(),
        },
      });
    }

    return null;
  }

  private async resolveInvoiceByReference(
    manager: EntityManager,
    event: PaymentProviderEvent,
  ): Promise<{ invoice: Invoice; method: string | null } | null> {
    const paymentReference = event.paymentReference?.trim();

    if (!paymentReference) {
      return null;
    }

    if (event.companyId) {
      const refs: { invoice_id: string; method: string }[] =
        await manager.query(
          `SELECT p.invoice_id,p.method FROM payment_references p
          JOIN finance_exchange_reference_channels x ON x.reference_id=p.id
          JOIN finance_exchange_channels c ON c.id=x.channel_id AND c.company_id=p.company_id
          WHERE p.company_id=$1 AND p.currency=$3 AND p.status='ACTIVE' AND p.deleted_at IS NULL
            AND ((c.purpose='PAYMENT' AND c.alias=$2 AND p.provider_reference=$4)
              OR (c.purpose='CRN' AND p.control_number=$4 AND EXISTS (
                SELECT 1 FROM finance_exchange_crns n WHERE n.reference_id=p.id AND n.acknowledgement IS NOT NULL)))
            AND p.created_at<=$5 AND (p.expires_at IS NULL OR p.expires_at>=$5) AND p.amount>=$6 LIMIT 2`,
          [
            event.companyId,
            event.providerCode,
            event.currencyCode,
            paymentReference,
            event.settledAt ?? event.receivedAt,
            event.amount,
          ],
        );
      if (refs.length !== 1) return null;
      const invoice = await manager
        .getRepository(Invoice)
        .findOneBy({ id: refs[0].invoice_id, company_id: event.companyId });
      return invoice ? { invoice, method: refs[0].method } : null;
    }
    const matches = await manager.getRepository(Invoice).find({
      where: {
        invoice_no: paymentReference,
      },
      take: 2,
    });

    return matches.length === 1 ? { invoice: matches[0], method: null } : null;
  }

  private canApplyStatusTransition(
    current: PaymentTransactionStatus,
    next: PaymentTransactionStatus,
  ): boolean {
    if (current === next) {
      return true;
    }

    switch (current) {
      case PaymentTransactionStatus.INITIATED:
      case PaymentTransactionStatus.PENDING:
        return (
          next === PaymentTransactionStatus.PENDING ||
          next === PaymentTransactionStatus.SUCCESSFUL ||
          next === PaymentTransactionStatus.FAILED ||
          next === PaymentTransactionStatus.CANCELLED ||
          next === PaymentTransactionStatus.EXPIRED
        );

      case PaymentTransactionStatus.SUCCESSFUL:
        return (
          next === PaymentTransactionStatus.PARTIALLY_REFUNDED ||
          next === PaymentTransactionStatus.REFUNDED ||
          next === PaymentTransactionStatus.REVERSED
        );

      case PaymentTransactionStatus.PARTIALLY_REFUNDED:
        return next === PaymentTransactionStatus.REFUNDED;

      default:
        return false;
    }
  }
}
