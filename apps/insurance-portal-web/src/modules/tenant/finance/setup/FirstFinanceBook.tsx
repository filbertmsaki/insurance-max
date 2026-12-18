import { Checkbox } from '@/components/ui/checkbox';
import { useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
import { getApiErrorMessage } from '@/lib/api-error';
import { Button } from '@/components/ui/button';

import type { FoundationScope } from '../foundation/api';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';

export function FirstFinanceBook({
  identity,
  created,
  scope,
}: {
  identity: string[];
  created: (flow?: 'standard' | 'custom') => void;
  scope?: FoundationScope;
}) {
  const staff = useQuery({
    queryKey: ['finance-setup', ...identity, 'onboarding-members'],
    queryFn: async () =>
      (
        await apiClient.get<{
          members: { id: string; firstName: string; lastName: string }[];
          roles?: { name: string; displayName: string }[];
          administratorId?: string;
          currency: string;
          standardSetup?: {
            bookCode: string;
            businessProfile: 'GENERAL_INSURER';
            approvalRole: string;
          } | null;
        }>('/tenant/finance/setup/onboarding/members')
      ).data,
  });
  const [values, set] = useState({
    bookCode: scope ? '' : 'PRIMARY',
    businessProfile: scope?.business_profile ?? '',
    preparerUserId: '',
    authorityReference: '',
    validUntil: '',
    approvalRole: '',
    maximum: '',
  });
  const [preparers, setPreparers] = useState<string[]>([]);
  const appointmentHelpId = useId();
  const [custom, setCustom] = useState(false);
  const [manual, setManual] = useState(false);
  const [singleUserReview, setSingleUserReview] = useState(false);
  const [checkers, setCheckers] = useState<string[]>([]);
  const [currencies, setCurrencies] = useState<
    { currency: string; maximum: string }[]
  >([]);
  const standard = scope ? null : staff.data?.standardSetup;
  const compact = !!standard && !custom;
  const role = compact
    ? staff.data?.roles?.find((role) => role.name === standard.approvalRole)
    : undefined;
  const preparerId = singleUserReview
    ? staff.data?.administratorId
    : values.preparerUserId;
  const extraCurrencies = compact ? [] : currencies;
  const currencyCodes = [
    staff.data?.currency,
    ...extraCurrencies.map((row) => row.currency),
  ];
  const duplicateCurrencies =
    new Set(currencyCodes).size !== currencyCodes.length;
  const field = (key: keyof typeof values) => ({
    value: values[key],
    onChange: (e: { target: { value: string } }) =>
      set({ ...values, [key]: e.target.value }),
    required: true,
  });
  const create = useMutation({
    mutationFn: async () => {
      const { maximum, ...body } = values;
      const appointment = {
        ...body,
        authorityReference: body.authorityReference.trim(),
        bookCode: compact ? standard.bookCode : body.bookCode.trim(),
        businessProfile: compact
          ? standard.businessProfile
          : body.businessProfile,
        approvalRole: role?.name ?? body.approvalRole,
        preparerUserId: preparerId,
        ...(singleUserReview ? { singleUserReview: true } : {}),
        ...(!compact && preparers.length
          ? {
              additionalPreparerUserIds: preparers.filter(
                (id) => id !== preparerId,
              ),
            }
          : {}),
        additionalCheckerUserIds: compact
          ? []
          : checkers.filter((id) => id !== preparerId),
        limits: Object.fromEntries([
          [staff.data!.currency, maximum.trim()],
          ...extraCurrencies.map((c) => [c.currency, c.maximum.trim()]),
        ]),
      };
      if (scope)
        await apiClient.post('/tenant/finance/setup/books', {
          scope: { legalEntityId: scope.legalEntityId, bookId: scope.bookId },
          bookCode: appointment.bookCode,
          appointment,
        });
      else
        await apiClient.post('/tenant/finance/setup/onboarding', appointment);
    },
    onSuccess: () =>
      created(standard && compact && manual ? 'standard' : 'custom'),
  });
  return (
    <form
      className="finance-form-surface grid w-full max-w-4xl items-end gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (
          staff.data &&
          preparerId &&
          !duplicateCurrencies &&
          !create.isPending
        )
          create.mutate();
      }}
    >
      <div className="col-span-full">
        <h2 className="text-base font-semibold text-slate-900">
          {scope
            ? 'Set up another book for ' + scope.entity_code
            : 'Set up the first finance book'}
        </h2>
      </div>
      {standard && (
        <div className="finance-form-section col-span-full flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">
            {compact
              ? `General insurer · ${staff.data?.currency} · ${standard.bookCode}`
              : 'Custom book settings'}
          </p>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (!custom)
                set((draft) => ({
                  ...draft,
                  businessProfile:
                    draft.businessProfile || standard.businessProfile,
                  approvalRole: draft.approvalRole || role?.name || '',
                }));
              setCustom(!custom);
            }}
            disabled={create.isPending}
          >
            {compact ? 'Advanced book options' : 'Use standard settings'}
          </Button>
        </div>
      )}
      {compact && (
        <fieldset className="finance-form-section col-span-full space-y-2">
          <legend className="font-medium">What will this book support?</legend>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              name="book-purpose"
              type="radio"
              checked={!manual}
              onChange={() => setManual(false)}
            />
            Insurance billing and collections
          </label>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              name="book-purpose"
              type="radio"
              checked={manual}
              onChange={() => setManual(true)}
            />
            Manual journals only
          </label>
        </fieldset>
      )}
      {!compact && (
        <label className="finance-field">
          {scope ? 'Code for the new book' : 'Book code'}{' '}
          <Input {...field('bookCode')} maxLength={50} />
        </label>
      )}
      {!compact && (
        <label className="finance-field">
          Business profile{' '}
          <NativeSelect
            containerClassName="finance-select"
            disabled={!!scope}
            {...field('businessProfile')}
          >
            <option value="">Select a business profile</option>
            {['GENERAL_INSURER', 'INSURER', 'BROKER', 'REINSURER', 'OTHER'].map(
              (p) => (
                <option key={p} value={p}>
                  {p === 'GENERAL_INSURER'
                    ? 'General insurer'
                    : p.replace('_', ' ')}
                </option>
              ),
            )}
          </NativeSelect>
        </label>
      )}
      {staff.data?.administratorId && (
        <div className="col-span-full space-y-1">
          <label>
            <Checkbox
              className="finance-choice-control"
              checked={singleUserReview}
              aria-describedby={
                compact || singleUserReview ? appointmentHelpId : undefined
              }
              onCheckedChange={(checked) =>
                setSingleUserReview(checked === true)
              }
            />{' '}
            Allow me to prepare, review and approve this book
          </label>
          {(compact || singleUserReview) && (
            <p className="text-sm text-muted-foreground" id={appointmentHelpId}>
              Choose this only when your appointment authorizes self-review.
            </p>
          )}
        </div>
      )}
      {!singleUserReview && (
        <label className="finance-field">
          Finance preparer{' '}
          <NativeSelect
            containerClassName="finance-select"
            {...field('preparerUserId')}
          >
            <option value="">Select a member</option>
            {staff.data?.members.map((p) => (
              <option key={p.id} value={p.id}>
                {p.firstName} {p.lastName}
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <label className="finance-field">
        Appointment reference{' '}
        <Input
          {...field('authorityReference')}
          maxLength={200}
          placeholder="Board resolution or delegation reference"
        />
      </label>
      <label className="finance-field">
        Appointment ends before <Input type="date" {...field('validUntil')} />
      </label>
      {role ? (
        <p className="col-span-full text-sm">
          Journal approval role · {role.displayName}
        </p>
      ) : (
        <label className="finance-field">
          Journal approval role{' '}
          <NativeSelect
            containerClassName="finance-select"
            {...field('approvalRole')}
          >
            <option value="">Select an approval role</option>
            {staff.data?.roles?.map((role) => (
              <option key={role.name} value={role.name}>
                {role.displayName} ({role.name})
              </option>
            ))}
          </NativeSelect>
        </label>
      )}
      <label className="finance-field">
        Journal approval limit ({staff.data?.currency}){' '}
        <Input {...field('maximum')} inputMode="decimal" />
      </label>
      <details
        hidden={compact}
        className="finance-form-section col-span-full space-y-3"
      >
        <summary className="cursor-pointer font-medium">
          Additional staff and currencies
        </summary>
        <fieldset className="space-y-2">
          <legend>Additional journal preparers</legend>
          {staff.data?.members
            .filter(
              (p) => p.id !== values.preparerUserId && !checkers.includes(p.id),
            )
            .map((p) => (
              <label className="block" key={p.id}>
                <Checkbox
                  className="finance-choice-control"
                  checked={preparers.includes(p.id)}
                  onCheckedChange={(checked) =>
                    setPreparers(
                      checked === true
                        ? [...preparers, p.id]
                        : preparers.filter((id) => id !== p.id),
                    )
                  }
                />{' '}
                {p.firstName} {p.lastName}
              </label>
            ))}
        </fieldset>
        <fieldset className="space-y-2">
          <legend>Additional journal reviewers</legend>
          {staff.data?.members
            .filter(
              (p) =>
                p.id !== values.preparerUserId && !preparers.includes(p.id),
            )
            .map((p) => (
              <label className="block" key={p.id}>
                <Checkbox
                  className="finance-choice-control"
                  checked={checkers.includes(p.id)}
                  onCheckedChange={(checked) =>
                    setCheckers(
                      checked === true
                        ? [...checkers, p.id]
                        : checkers.filter((id) => id !== p.id),
                    )
                  }
                />{' '}
                {p.firstName} {p.lastName}
              </label>
            ))}
        </fieldset>
        {currencies.map((c, i) => (
          <div
            className="finance-form-item col-span-full grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
            key={i}
          >
            <label className="finance-field">
              Currency{' '}
              <Input
                required
                disabled={compact}
                pattern="[A-Z]{3}"
                maxLength={3}
                value={c.currency}
                onChange={(e) =>
                  setCurrencies(
                    currencies.map((v, n) =>
                      n === i
                        ? {
                            ...v,
                            currency: e.target.value.trim().toUpperCase(),
                          }
                        : v,
                    ),
                  )
                }
              />
            </label>
            <label className="finance-field">
              Approval limit{' '}
              <Input
                required
                disabled={compact}
                inputMode="decimal"
                value={c.maximum}
                onChange={(e) =>
                  setCurrencies(
                    currencies.map((v, n) =>
                      n === i ? { ...v, maximum: e.target.value } : v,
                    ),
                  )
                }
              />
            </label>
            <Button
              type="button"
              variant="outline"
              className="sm:justify-self-start"
              onClick={() =>
                setCurrencies(currencies.filter((_, n) => n !== i))
              }
            >
              Remove currency
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          className="col-span-full justify-self-start"
          onClick={() =>
            setCurrencies([...currencies, { currency: '', maximum: '' }])
          }
        >
          Add currency limit
        </Button>
      </details>
      {(create.isError || staff.isError) && (
        <p role="alert" className="finance-form-error col-span-full">
          {getApiErrorMessage(create.error ?? staff.error)}
        </p>
      )}
      {duplicateCurrencies && (
        <p role="alert" className="finance-form-error col-span-full">
          Enter each currency once.
        </p>
      )}
      <Button
        type="submit"
        className="col-span-full h-auto min-h-11 whitespace-normal py-2 sm:justify-self-end"
        disabled={
          !staff.data?.roles?.length ||
          !preparerId ||
          duplicateCurrencies ||
          create.isPending
        }
      >
        {create.isPending ? 'Creating book…' : 'Create draft book'}
      </Button>
    </form>
  );
}
