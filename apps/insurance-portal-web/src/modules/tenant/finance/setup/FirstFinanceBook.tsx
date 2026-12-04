import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/modules/shared/api/client';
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
  created: () => void;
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
  const [singleUserReview, setSingleUserReview] = useState(false);
  const [checkers, setCheckers] = useState<string[]>([]);
  const [currencies, setCurrencies] = useState<
    { currency: string; maximum: string }[]
  >([]);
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
        ...(singleUserReview
          ? {
              singleUserReview: true,
              preparerUserId: staff.data!.administratorId,
            }
          : {}),
        ...(preparers.length
          ? {
              additionalPreparerUserIds: preparers.filter(
                (id) => id !== body.preparerUserId,
              ),
            }
          : {}),
        additionalCheckerUserIds: checkers.filter(
          (id) => id !== body.preparerUserId,
        ),
        limits: Object.fromEntries([
          [staff.data!.currency, maximum],
          ...currencies.map((c) => [c.currency, c.maximum]),
        ]),
      };
      if (scope)
        await apiClient.post('/tenant/finance/setup/books', {
          scope: { legalEntityId: scope.legalEntityId, bookId: scope.bookId },
          bookCode: body.bookCode,
          appointment,
        });
      else
        await apiClient.post('/tenant/finance/setup/onboarding', appointment);
    },
    onSuccess: created,
  });
  return (
    <form
      className="finance-form-surface grid w-full max-w-4xl items-end gap-4 sm:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        const codes = [
          staff.data?.currency,
          ...currencies.map((c) => c.currency),
        ];
        if (new Set(codes).size === codes.length) create.mutate();
      }}
    >
      <div className="col-span-full">
        <h2 className="text-base font-semibold text-slate-900">
          {scope
            ? 'Set up another book for ' + scope.entity_code
            : 'Set up the first finance book'}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose who prepares and reviews this book.
        </p>
      </div>
      <label className="finance-field">
        {scope ? 'Code for the new book' : 'Book code'}{' '}
        <Input {...field('bookCode')} maxLength={50} />
      </label>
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
                {p.replace('_', ' ')}
              </option>
            ),
          )}
        </NativeSelect>
      </label>
      {staff.data?.administratorId && (
        <label className="finance-field col-span-full">
          <span>
            <input
              className="finance-choice-control"
              type="checkbox"
              checked={singleUserReview}
              onChange={(e) => setSingleUserReview(e.target.checked)}
            />{' '}
            Allow me to prepare, review and approve this book
          </span>
          {singleUserReview && (
            <span className="text-sm text-muted-foreground">
              You will be appointed as the preparer and reviewer. Set the
              journal approval rule to one reviewer if you are the only user.
            </span>
          )}
        </label>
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
        <Input {...field('authorityReference')} maxLength={200} />
      </label>
      <label className="finance-field">
        Appointment ends before <Input type="date" {...field('validUntil')} />
      </label>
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
      <label className="finance-field">
        Journal approval limit ({staff.data?.currency}){' '}
        <Input {...field('maximum')} inputMode="decimal" />
      </label>
      <details className="finance-form-section col-span-full space-y-3">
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
                <input
                  className="finance-choice-control"
                  type="checkbox"
                  checked={preparers.includes(p.id)}
                  onChange={(e) =>
                    setPreparers(
                      e.target.checked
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
                <input
                  className="finance-choice-control"
                  type="checkbox"
                  checked={checkers.includes(p.id)}
                  onChange={(e) =>
                    setCheckers(
                      e.target.checked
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
          {String(
            (create.error ?? staff.error) instanceof Error
              ? (create.error ?? staff.error)?.message
              : 'Check the selected member and appointment details.',
          )}
        </p>
      )}
      {new Set([staff.data?.currency, ...currencies.map((c) => c.currency)])
        .size <
        currencies.length + 1 && (
        <p role="alert" className="finance-form-error col-span-full">
          Enter each currency once.
        </p>
      )}
      <Button
        type="submit"
        className="col-span-full h-auto min-h-11 whitespace-normal py-2 sm:justify-self-end"
        disabled={!staff.data?.roles?.length || create.isPending}
      >
        Create draft book and appoint reviewers
      </Button>
    </form>
  );
}
