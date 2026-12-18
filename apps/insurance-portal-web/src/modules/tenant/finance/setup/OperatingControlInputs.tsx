import { useState } from 'react';
import { FINANCE_METHOD_CODES } from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import type { SetupOverview } from './api';

const actions = [
  ['REFUND', 'Refunds'],
  ['COMMISSION_PAYMENT', 'Commission payments'],
  ['COMMISSION_ACCRUAL', 'Commission accruals'],
  ['RECONCILIATION', 'Reconciliation'],
] as const;

export function OperatingControlInputs({
  overview,
  cashAccount,
  apply,
}: {
  overview: SetupOverview;
  cashAccount?: string;
  apply: (values: Record<string, unknown>) => void;
}) {
  const roles = overview.journalApprovalRoles ?? [];
  const [role, setRole] = useState('');
  const [customerDays, setCustomerDays] = useState('');
  const [supplierDays, setSupplierDays] = useState('');
  const [method, setMethod] = useState('');
  const [limits, setLimits] = useState<Record<string, string>>({});
  const currency =
    typeof overview.functionalCurrency === 'string'
      ? overview.functionalCurrency
      : '';
  const days = (value: string) =>
    /^\d{1,4}$/.test(value) && Number(value) <= 3660;
  const maximum = (value: string) =>
    /^(?:0|[1-9]\d{0,22})(?:\.\d{1,4})?$/.test(value) && /[1-9]/.test(value);
  const ready =
    !!cashAccount &&
    !!method &&
    !!currency &&
    !!role &&
    days(customerDays) &&
    days(supplierDays) &&
    actions.every(([action]) => maximum(limits[action] ?? ''));

  if (!cashAccount || !currency || !roles.length) return null;
  return (
    <details className="finance-form-section space-y-3">
      <summary className="cursor-pointer font-medium">
        Enter terms and limits for one settlement account
      </summary>
      <p className="text-sm">
        Use the reviewed cash account {cashAccount} for the selected incoming
        and outgoing payment method. Enter the company’s approved terms and
        limits.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="finance-field">
          Default customer payment days
          <Input
            type="number"
            min={0}
            max={3660}
            value={customerDays}
            onChange={(event) => setCustomerDays(event.target.value)}
          />
        </label>
        <label className="finance-field">
          Default supplier payment days
          <Input
            type="number"
            min={0}
            max={3660}
            value={supplierDays}
            onChange={(event) => setSupplierDays(event.target.value)}
          />
        </label>
        <label className="finance-field">
          Incoming and outgoing method
          <NativeSelect
            value={method}
            onChange={(event) => setMethod(event.target.value)}
          >
            <option value="">Select payment method</option>
            {FINANCE_METHOD_CODES.map((code) => (
              <option key={code} value={code}>
                {code.toLowerCase().replaceAll('_', ' ')}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className="finance-field">
          Financial approval role
          <NativeSelect
            value={role}
            onChange={(event) => setRole(event.target.value)}
          >
            <option value="">Select approved role</option>
            {roles.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        {actions.map(([code, label]) => (
          <label key={code} className="finance-field">
            {label} limit ({currency})
            <Input
              inputMode="decimal"
              value={limits[code] ?? ''}
              onChange={(event) =>
                setLimits({ ...limits, [code]: event.target.value })
              }
            />
          </label>
        ))}
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={!ready}
        onClick={() =>
          apply({
            paymentTerms: [
              {
                code: 'CUSTOMER',
                party: 'CUSTOMER',
                label: 'Default customer term',
                days: Number(customerDays),
                isDefault: true,
              },
              {
                code: 'SUPPLIER',
                party: 'SUPPLIER',
                label: 'Default supplier term',
                days: Number(supplierDays),
                isDefault: true,
              },
            ],
            paymentMethods: [
              {
                method,
                direction: 'BOTH',
                accountCode: cashAccount,
                referenceRequired: true,
              },
            ],
            approvalLimits: actions.map(([action]) => ({
              action,
              role,
              currency,
              maximum: limits[action],
            })),
          })
        }
      >
        Use these terms, payment method and limits
      </Button>
    </details>
  );
}
