import {
  UnderwriteAction,
  underwritePermission,
  underwriteLineFromQuotationFlow,
} from '@insurance-max/contracts';
import { MOTOR_INSURANCE_QUOTATIONS_GATE } from '@/modules/tenant/motor-insurance/access';
import { underwritePaths } from '@/modules/tenant/underwrite/paths';
import { useAuthStore } from '@/modules/shared/auth/store/auth.store';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Copy } from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { financeApi } from '../api';
import { collectionPercent } from '../receivables/customer-account-model';
import {
  DetailRow,
  FinanceStatusBadge,
  JsonCard,
  createIdempotencyKey,
  formatDate,
  formatMoney,
  partyName,
} from '../components';
import type { FinancePaymentReference } from '../types';
import { PdfDocumentActions } from '@/modules/shared/documents/PdfDocumentActions';
import { usePageTitle } from '@/modules/shared/meta/page-title';
import { InvoiceTaxBreakdown } from '../components/InvoiceTaxBreakdown';
import { invoiceTaxBreakdown } from '../utils/invoice-tax-breakdown';

const paymentMethods = [
  {
    value: 'CONTROL_NUMBER',
    label: 'Local control number',
    provider: 'CONTROL_NUMBER_PROVIDER',
  },
  {
    value: 'EXTERNAL_CRN',
    label: 'Provider-issued control number',
    provider: 'INTEGRATED',
  },
  {
    value: 'GATEWAY_CARD',
    label: 'Payment gateway (card)',
    provider: 'INTEGRATED',
  },
  { value: 'CASH', label: 'Cash', provider: 'CASH_DESK' },
  { value: 'EFT', label: 'EFT', provider: 'BANK' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer', provider: 'BANK' },
  { value: 'MOBILE_MONEY', label: 'Mobile money', provider: 'MOBILE_MONEY' },
  { value: 'CARD', label: 'Card', provider: 'CARD' },
] as const;

function referenceValue(reference?: FinancePaymentReference | null) {
  return reference?.control_number ?? reference?.provider_reference ?? '';
}

function referenceLabel(reference: FinancePaymentReference) {
  return reference.control_number ? 'Control number' : 'Reference';
}

import { DocumentDimensions } from '../components/DocumentDimensions';

export function FinanceInvoiceDetailPage() {
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const permissions = useAuthStore(
    (s) => s.authorizationContext?.permissions ?? s.user?.permissions,
  );
  const can = (name: string) => permissions?.includes(name);
  const record = can('payments:record-manual');
  const postReceipt = record && can('receipts:post');
  const [paymentMethod, setPaymentMethod] = useState('CONTROL_NUMBER');
  const referenceMethod =
    paymentMethod === 'EXTERNAL_CRN'
      ? 'CONTROL_NUMBER'
      : paymentMethod === 'GATEWAY_CARD'
        ? 'CARD'
        : paymentMethod;
  const gatewayReference =
    paymentMethod === 'EXTERNAL_CRN' || paymentMethod === 'GATEWAY_CARD';
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [payerName, setPayerName] = useState('');

  const invoiceQuery = useQuery({
    queryKey: ['finance', 'invoice', id],
    queryFn: () => financeApi.getInvoice(id!),
    enabled: !!id,
  });
  usePageTitle(
    invoiceQuery.data?.invoice_no && `Invoice ${invoiceQuery.data.invoice_no}`,
  );

  const referencesQuery = useQuery({
    queryKey: ['finance', 'invoice', id, 'payment-references'],
    queryFn: () => financeApi.getPaymentReferences(id!),
    enabled: !!id && can('payments:read'),
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['finance', 'invoice', id] });
    queryClient.invalidateQueries({
      queryKey: ['finance', 'invoice', id, 'payment-references'],
    });
    queryClient.invalidateQueries({ queryKey: ['finance', 'invoices'] });
    queryClient.invalidateQueries({ queryKey: ['finance', 'payments'] });
    queryClient.invalidateQueries({ queryKey: ['finance', 'receipts'] });
  };

  const issueMutation = useMutation({
    mutationFn: () =>
      financeApi.issueInvoice(id!, {
        expected_state_version: invoiceQuery.data?.state_version ?? 1,
        finance_dimensions: dimensions,
        idempotency_key: createIdempotencyKey('invoice-issue'),
      }),
    onSuccess: () => {
      toast.success('Invoice issued');
      refresh();
    },
  });

  const voidMutation = useMutation({
    mutationFn: async () => {
      const reason = window.prompt('Void reason');
      if (!reason?.trim()) return null;
      return financeApi.voidInvoice(id!, {
        reason: reason.trim(),
        idempotency_key: createIdempotencyKey('invoice-void'),
      });
    },
    onSuccess: (result) => {
      if (!result) return;
      toast.success('Invoice voided');
      refresh();
    },
  });

  const createReferenceMutation = useMutation({
    mutationFn: async () => {
      const invoice = invoiceQuery.data;
      if (!invoice) throw new Error('Invoice not loaded');
      const option = paymentMethods.find(
        (item) => item.value === paymentMethod,
      );
      return financeApi.createPaymentReference(invoice.id, {
        method: referenceMethod,
        provider: option?.provider,
        channel: referenceMethod,
        metadata: {
          payer_name: payerName || partyName(invoice.customer),
        },
      });
    },
    onSuccess: (reference) => {
      const value = referenceValue(reference);
      if (value) setPaymentReference(value);
      toast.success(
        reference.control_number
          ? 'Control number generated'
          : 'Payment reference generated',
      );
      refresh();
    },
  });

  const recordPaymentMutation = useMutation({
    mutationFn: async () => {
      const invoice = invoiceQuery.data;
      if (!invoice) throw new Error('Invoice not loaded');

      const amount = Number(paymentAmount || invoice.balance_amount || 0);
      const payment = await financeApi.recordManualPayment({
        invoice_id: invoice.id,
        customer_id: invoice.customer_id,
        payment_method: referenceMethod,
        provider_code: 'MANUAL',
        payment_reference: paymentReference || `INV-${invoice.invoice_no}`,
        amount,
        currency_code: invoice.currency ?? invoice.currency_code ?? 'TZS',
        payer_name: payerName || partyName(invoice.customer),
        idempotency_key: createIdempotencyKey('manual-payment'),
      });

      await financeApi.postReceipt({
        payment_transaction_id: payment.id,
        invoice_id: invoice.id,
        allocation_amount: amount,
        idempotency_key: createIdempotencyKey('receipt-post'),
      });

      return payment;
    },
    onSuccess: () => {
      toast.success('Payment transaction, receipt, and allocation posted');
      setPaymentAmount('');
      setPaymentReference('');
      refresh();
    },
  });

  if (invoiceQuery.isLoading) {
    return <Skeleton className="h-[720px] w-full" />;
  }

  const invoice = invoiceQuery.data;
  if (!invoice) {
    return (
      <div className="py-24 text-center text-sm text-slate-500">
        <p className="font-medium">Invoice not found</p>
        <Button
          variant="link"
          onClick={() => navigate('/apps/finance/invoices')}
        >
          Back to invoices
        </Button>
      </div>
    );
  }

  const currency = invoice.currency ?? invoice.currency_code ?? 'TZS';
  const nonMotor =
    underwriteLineFromQuotationFlow(invoice.quotation?.quotation_flow) ===
    'NON_MOTOR';
  const canOpenQuote =
    can('quotations:read') &&
    (nonMotor
      ? can(underwritePermission('NON_MOTOR', UnderwriteAction.VIEW))
      : MOTOR_INSURANCE_QUOTATIONS_GATE.anyPermissionGroups.every((group) =>
          group.some(can),
        ));
  const references = referencesQuery.data ?? [];
  const activeReference = references.find(
    (reference) =>
      reference.method === referenceMethod &&
      (reference.provider_metadata?.collection_channel ===
        'APPROVED_GATEWAY') ===
        gatewayReference &&
      ['ACTIVE', 'PENDING'].includes(reference.status),
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => navigate('/apps/finance/invoices')}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <PageHeader
          title={invoice.invoice_no}
          description="Finance invoice detail"
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardContent className="pt-6">
            <div className="space-y-1">
              <p className="text-xs text-slate-500">Status</p>
              <FinanceStatusBadge status={invoice.status} />
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-xs text-slate-500">Total</p>
            <p className="text-xl font-semibold">
              {formatMoney(invoice.total_amount, currency)}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-xs text-slate-500">Paid</p>
            <p className="text-xl font-semibold">
              {formatMoney(invoice.paid_amount, currency)}
            </p>
            <p className="text-xs text-slate-500">
              {collectionPercent(invoice.paid_amount, invoice.total_amount)}{' '}
              collected
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-6">
            <p className="text-xs text-slate-500">Balance</p>
            <p className="text-xl font-semibold">
              {formatMoney(invoice.balance_amount, currency)}
            </p>
            <p className="text-xs text-slate-500">
              {collectionPercent(invoice.balance_amount, invoice.total_amount)}{' '}
              outstanding
            </p>
          </CardContent>
        </Card>
      </div>

      {can('invoices:issue') && invoice.status === 'DRAFT' && (
        <DocumentDimensions
          kind="invoice"
          documentId={invoice.id}
          values={dimensions}
          onChange={setDimensions}
        />
      )}
      {invoice.opening_invoice && (
        <p>
          Opening invoice {invoice.opening_invoice.reference} dated{' '}
          {invoice.opening_invoice.invoice_date}.{' '}
          {invoice.accounting_status === 'VOIDED_OPENING'
            ? 'Corrected opening'
            : 'Certified opening'}{' '}
          as of {invoice.opening_invoice.cutoff}
        </p>
      )}
      {!invoice.opening_invoice && invoice.accounting_status && (
        <p>
          Journal status ·{' '}
          {invoice.accounting_status === 'POSTED'
            ? 'Posted'
            : invoice.accounting_status === 'REJECTED'
              ? 'Rejected'
              : 'Awaiting independent approval'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {invoice.source_type !== 'AR_OPENING' && (
          <PdfDocumentActions
            base={`/tenant/finance/invoices/${invoice.id}/document`}
            number={invoice.invoice_no}
            noun="tax invoice"
            filePrefix="Invoice"
          />
        )}
        {can('invoices:issue') && invoice.status === 'DRAFT' ? (
          <Button
            onClick={() => issueMutation.mutate()}
            disabled={
              issueMutation.isPending ||
              (['QUOTATION', 'ENDORSEMENT'].includes(
                invoice.source_type ?? '',
              ) &&
                !invoiceTaxBreakdown(invoice))
            }
          >
            {issueMutation.isPending ? 'Issuing...' : 'Issue Invoice'}
          </Button>
        ) : null}
        {invoice.source_type !== 'AR_OPENING' &&
        can('invoices:void') &&
        ['DRAFT', 'ISSUED'].includes(invoice.status) ? (
          <Button
            variant="outline"
            onClick={() => voidMutation.mutate()}
            disabled={voidMutation.isPending}
          >
            Void Invoice
          </Button>
        ) : null}
        {canOpenQuote && invoice.quotation_id ? (
          <Button variant="outline" asChild>
            <Link
              to={underwritePaths.quotationDetail(
                nonMotor ? 'non-motor' : 'motor',
                invoice.quotation_id,
              )}
            >
              Open Quotation Payment
            </Link>
          </Button>
        ) : null}
      </div>

      <InvoiceTaxBreakdown invoice={invoice} />
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Overview</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailRow label="Customer" value={partyName(invoice.customer)} />
          <DetailRow
            label="Quotation"
            value={
              invoice.quotation?.quotation_no ?? invoice.quotation_id ?? ' - '
            }
          />
          <DetailRow
            label="Policy"
            value={invoice.policy?.policy_no ?? invoice.policy_id ?? ' - '}
          />
          <DetailRow label="Source" value={invoice.source_type ?? 'MANUAL'} />
          <DetailRow label="Due date" value={invoice.due_date ?? ' - '} />
          {invoice.payment_term_code && (
            <DetailRow
              label="Payment terms"
              value={invoice.payment_term_code}
            />
          )}
          <DetailRow label="Issued at" value={formatDate(invoice.issued_at)} />
          <DetailRow label="Voided at" value={formatDate(invoice.voided_at)} />
          <DetailRow
            label="Refunded"
            value={formatMoney(invoice.refunded_amount, currency)}
          />
          <DetailRow
            label="Written off"
            value={formatMoney(invoice.written_off_amount, currency)}
          />
        </CardContent>
      </Card>

      {(record || can('payments:read')) &&
      ['ISSUED', 'PARTIALLY_PAID'].includes(invoice.status) ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Billing and Payment</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {record && (
              <>
                <p className="text-sm text-slate-500">
                  Generate a payment reference for the channel, then record the
                  received payment and allocate it through finance commands.
                </p>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <div className="grid min-w-0 gap-1">
                    <Label htmlFor="payment-method">Payment method</Label>
                    <Select
                      value={paymentMethod}
                      onValueChange={(value) => {
                        setPaymentMethod(value);
                        const existing = references.find(
                          (reference) =>
                            reference.method === value &&
                            ['ACTIVE', 'PENDING'].includes(reference.status),
                        );
                        setPaymentReference(referenceValue(existing));
                      }}
                    >
                      <SelectTrigger id="payment-method">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {paymentMethods.map((method) => (
                          <SelectItem key={method.value} value={method.value}>
                            {method.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid min-w-0 gap-1">
                    <Label htmlFor="payment-amount">Amount</Label>
                    <Input
                      id="payment-amount"
                      type="number"
                      value={paymentAmount}
                      onChange={(event) => setPaymentAmount(event.target.value)}
                      placeholder={invoice.balance_amount}
                    />
                  </div>
                  <div className="grid min-w-0 gap-1">
                    <Label htmlFor="payment-reference">Reference</Label>
                    <Input
                      id="payment-reference"
                      value={paymentReference}
                      onChange={(event) =>
                        setPaymentReference(event.target.value)
                      }
                    />
                  </div>
                  <div className="grid min-w-0 gap-1">
                    <Label htmlFor="payer-name">Payer name</Label>
                    <Input
                      id="payer-name"
                      value={payerName}
                      onChange={(event) => setPayerName(event.target.value)}
                      placeholder={partyName(invoice.customer)}
                    />
                  </div>
                </div>
                <div className="finance-form-actions border-t border-slate-100 pt-3">
                  <Button
                    variant="outline"
                    onClick={() => createReferenceMutation.mutate()}
                    disabled={createReferenceMutation.isPending}
                  >
                    {createReferenceMutation.isPending
                      ? 'Generating...'
                      : activeReference
                        ? 'Use Existing Reference'
                        : 'Generate Reference'}
                  </Button>
                  {postReceipt &&
                    !['GATEWAY_CARD', 'EXTERNAL_CRN'].includes(
                      paymentMethod,
                    ) && (
                      <Button
                        onClick={() => recordPaymentMutation.mutate()}
                        disabled={recordPaymentMutation.isPending}
                      >
                        {recordPaymentMutation.isPending
                          ? 'Posting...'
                          : 'Record and Allocate Payment'}
                      </Button>
                    )}
                </div>
              </>
            )}

            <div className="space-y-3">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Payment references
              </p>
              {references.length > 0 ? (
                references.map((reference) => {
                  const value = referenceValue(reference);
                  return (
                    <div
                      key={reference.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 p-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-semibold text-slate-900">
                            {value}
                          </span>
                          <Badge variant="outline">{reference.method}</Badge>
                          <FinanceStatusBadge status={reference.status} />
                        </div>
                        <p className="text-xs text-slate-500">
                          {referenceLabel(reference)} via {reference.provider}
                          {reference.expires_at
                            ? `, expires ${formatDate(reference.expires_at)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setPaymentReference(value)}
                        >
                          Use
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => {
                            void navigator.clipboard?.writeText(value);
                            toast.success('Copied');
                          }}
                        >
                          <Copy className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-sm text-slate-500">
                  No payment reference generated yet.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Invoice Items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {(invoice.items ?? []).map((item) => (
            <div
              key={item.id}
              className="rounded-lg border border-slate-200 p-4"
            >
              <DetailRow
                label="Description"
                value={item.description ?? item.item_name ?? ' - '}
              />
              <DetailRow label="Quantity" value={item.quantity ?? ' - '} />
              <DetailRow
                label="Total"
                value={formatMoney(item.total_amount, currency)}
              />
            </div>
          ))}
          {(invoice.items ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">
              No invoice items available.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {invoice.source_snapshot ? (
        <JsonCard title="Source Snapshot" value={invoice.source_snapshot} />
      ) : null}

      {invoice.void_reason ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Void Reason</CardTitle>
          </CardHeader>
          <CardContent>
            <Textarea
              aria-label="Void reason"
              value={invoice.void_reason}
              readOnly
              className="min-h-24"
            />
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
