import { useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { getApiErrorMessage } from '@/lib/api-error';
import { financeApi } from './api';
import { createIdempotencyKey, partyName } from './components';
import type { FinanceInvoice } from './types';

type InvoicePayment = {
  invoice: FinanceInvoice;
  method: string;
  amount: string;
  reference: string;
  payerName: string;
};

export function useRecordInvoicePayment(onSuccess: () => void) {
  const attempt = useRef<{
    details: string;
    command: Parameters<typeof financeApi.recordInvoicePayment>[1];
  } | null>(null);
  return useMutation({
    mutationFn: ({
      invoice,
      method,
      amount,
      reference,
      payerName,
    }: InvoicePayment) => {
      const details = JSON.stringify([
        invoice.id,
        method,
        amount,
        reference,
        payerName,
      ]);
      if (attempt.current?.details !== details)
        attempt.current = {
          details,
          command: {
            customer_id: invoice.customer_id,
            payment_method: method,
            provider_code: 'MANUAL',
            payment_reference: reference,
            amount: String(amount || invoice.balance_amount || 0).trim(),
            currency_code: invoice.currency ?? invoice.currency_code ?? 'TZS',
            payer_name: payerName || partyName(invoice.customer),
            idempotency_key: createIdempotencyKey('invoice-payment'),
          },
        };
      return financeApi.recordInvoicePayment(
        invoice.id,
        attempt.current.command,
      );
    },
    onSuccess: () => {
      attempt.current = null;
      onSuccess();
    },
    onError: (error) => toast.error(getApiErrorMessage(error)),
  });
}
