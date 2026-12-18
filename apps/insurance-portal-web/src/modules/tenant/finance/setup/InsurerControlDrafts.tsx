import { useState } from 'react';
import { INSURER_PREMIUM_POSTING_TEMPLATE } from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import type { FoundationScope } from '../foundation/api';
import { setupApi, type SetupOverview } from './api';

export const controlNames: Record<string, string> = {
  ACCOUNT_ROLES: 'Chart of accounts',
  DIMENSIONS: 'Branches, products and reporting dimensions',
  POSTING_RULES: 'Premium billing and collection rules',
  TAX_RULES: 'Source tax rules',
  CURRENCY_RULES: 'Currency and exchange rate controls',
  SOURCE_ASSOCIATIONS: 'Company accounting source',
  APPROVAL_RULES: 'Journal approval rules',
  EVENT_CONTRACTS: 'Policy event contract',
  EVENT_ROUTES: 'Policy event routing',
  INTEGRATION_RULES: 'Integration retry settings',
  EXCEPTION_RULES: 'Exception and replay settings',
  QUOTATION_BILLING_RULES: 'Quotation billing controls',
  RECEIVABLE_CONTROLS: 'Receivables and ageing controls',
};

export function InsurerControlDrafts({
  scope,
  overview,
  dimensions,
  canPrepare,
  canReview,
  run,
  open,
}: {
  scope: FoundationScope;
  overview: SetupOverview;
  dimensions: boolean;
  canPrepare: boolean;
  canReview: boolean;
  run: (work: () => Promise<unknown>) => void;
  open: (id: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [catalogue, setCatalogue] = useState('');
  const [taxIds, setTaxIds] = useState<string[]>([]);
  const roles = overview.journalApprovalRoles ?? [];
  const [roleChoice, setRole] = useState('');
  const role = roleChoice || (roles.length === 1 ? roles[0].code : '');
  const [reviewers, setReviewers] = useState(
    overview.viewerIdentity.singleUserReview ? 1 : 2,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const entries = overview.inventory.configurations;
  const latest = entries.filter(
    (item, index) =>
      !entries
        .slice(0, index)
        .some(
          (prior) =>
            prior.kind === item.kind &&
            prior.configuration_key === item.configuration_key,
        ),
  );
  const rows = latest.filter((item) =>
    dimensions
      ? ['ACCOUNT_ROLES', 'DIMENSIONS'].includes(item.kind)
      : !['ACCOUNT_ROLES', 'DIMENSIONS'].includes(item.kind) &&
        (item.configuration_key.startsWith('INSURANCE_BOOK_SETUP_') ||
          item.configuration_key.startsWith(
            INSURER_PREMIUM_POSTING_TEMPLATE + '_',
          )),
  );
  const reviewed = (kind: string) =>
    entries.some(
      (item) => item.kind === kind && item.state === 'REVIEWED_INACTIVE',
    );
  const taxRules = overview.inventory.taxRules.filter(
    (item) =>
      item.source === catalogue &&
      (item.source === 'LEGACY_TAXES'
        ? item.is_active
        : item.status === 'ACTIVE'),
  );
  const toggled = (ids: string[], id: string, checked: boolean) =>
    checked ? [...ids, id] : ids.filter((item) => item !== id);
  const prepare = (section: 'dimensions' | 'controls' | 'routing') =>
    run(async () => {
      const records = await setupApi.prepareInsurerControls(scope, {
        section,
        reason: reason.trim(),
        ...(section === 'controls' && {
          taxCatalogue: catalogue,
          taxIds,
          role,
          reviewers,
        }),
      });
      if (records.length === 1) open(records[0].id);
    });
  const drafts = rows.filter(
    (row) => selected.includes(row.id) && row.state === 'DRAFT',
  );
  const submitted = rows.filter(
    (row) => selected.includes(row.id) && row.state === 'SUBMITTED',
  );
  const decide = (
    rows: SetupOverview['inventory']['configurations'],
    action: 'SUBMIT' | 'REVIEW_INACTIVE',
  ) =>
    run(async () => {
      await setupApi.decideSetupControls(scope, rows, action, reason.trim());
      setSelected([]);
    });

  return (
    <section
      className="finance-form-section space-y-4"
      aria-label="Guided accounting controls"
    >
      <h3 className="font-semibold">
        {dimensions ? 'Reporting dimensions' : 'Accounting control proposals'}
      </h3>
      <label className="finance-field">
        Preparation or decision reason
        <Input
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          maxLength={1000}
        />
      </label>
      {canPrepare && dimensions && (
        <Button
          type="button"
          variant="outline"
          disabled={!reason.trim()}
          onClick={() => prepare('dimensions')}
        >
          Prepare dimensions from company branches and reviewed products
        </Button>
      )}
      {canPrepare && !dimensions && (
        <>
          <div className="finance-form-grid">
            <label className="finance-field">
              Source tax catalogue
              <NativeSelect
                value={catalogue}
                onChange={(event) => {
                  setCatalogue(event.target.value);
                  setTaxIds([]);
                }}
              >
                <option value="">
                  Select the catalogue used by your products
                </option>
                <option value="LEGACY_TAXES">Company taxes</option>
                <option value="PRODUCT_TAX_RULES">Product tax rules</option>
              </NativeSelect>
            </label>
            {catalogue && (
              <fieldset className="space-y-2">
                <legend>Applicable tax rules</legend>
                {taxRules.length === 0 && (
                  <p className="text-sm">
                    Add or activate the applicable tax rules in the source
                    catalogue.
                  </p>
                )}
                {taxRules.map((rule) => (
                  <label
                    key={rule.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      checked={taxIds.includes(rule.id)}
                      onCheckedChange={(value) =>
                        setTaxIds(toggled(taxIds, rule.id, value === true))
                      }
                    />
                    {rule.tax_name} · {rule.tax_code}
                  </label>
                ))}
              </fieldset>
            )}
            <label className="finance-field">
              Journal approval role
              <NativeSelect
                value={role}
                onChange={(event) => setRole(event.target.value)}
              >
                <option value="">Select an appointed role</option>
                {roles.map((item) => (
                  <option key={item.code} value={item.code}>
                    {item.name}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="finance-field">
              Required journal reviewers
              <NativeSelect
                value={reviewers}
                onChange={(event) => setReviewers(Number(event.target.value))}
              >
                <option value={1}>One reviewer</option>
                <option value={2}>Two reviewers</option>
              </NativeSelect>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={!reason.trim() || !taxIds.length || !role}
              onClick={() => prepare('controls')}
            >
              Prepare missing accounting controls
            </Button>
            {!reviewed('EVENT_ROUTES') && (
              <Button
                type="button"
                variant="outline"
                disabled={
                  !reason.trim() ||
                  !reviewed('EVENT_CONTRACTS') ||
                  !reviewed('SOURCE_ASSOCIATIONS')
                }
                onClick={() => prepare('routing')}
              >
                Prepare event routing from reviewed records
              </Button>
            )}
          </div>
          {!reviewed('EVENT_ROUTES') &&
            (!reviewed('EVENT_CONTRACTS') ||
              !reviewed('SOURCE_ASSOCIATIONS')) && (
              <p className="text-sm text-muted-foreground">
                Review the event contract and company accounting source before
                preparing event routing.
              </p>
            )}
        </>
      )}
      {!!rows.length && (
        <ul className="divide-y">
          {rows.map((row) => (
            <li
              key={row.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
            >
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={selected.includes(row.id)}
                  disabled={
                    (row.state !== 'DRAFT' || !canPrepare) &&
                    (row.state !== 'SUBMITTED' || !canReview)
                  }
                  onCheckedChange={(value) =>
                    setSelected(toggled(selected, row.id, value === true))
                  }
                />
                {controlNames[row.kind]}
              </label>
              <Button type="button" variant="link" onClick={() => open(row.id)}>
                {row.state === 'DRAFT'
                  ? 'View draft'
                  : row.state === 'SUBMITTED'
                    ? 'Awaiting review'
                    : row.state === 'REVIEWED_INACTIVE'
                      ? 'Reviewed'
                      : 'View decision'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        {canPrepare && !!drafts.length && (
          <Button
            type="button"
            disabled={!reason.trim()}
            onClick={() => decide(drafts, 'SUBMIT')}
          >
            Submit selected settings
          </Button>
        )}
        {canReview && !!submitted.length && (
          <Button
            type="button"
            disabled={!reason.trim()}
            onClick={() => decide(submitted, 'REVIEW_INACTIVE')}
          >
            Record review of selected settings
          </Button>
        )}
      </div>
    </section>
  );
}
