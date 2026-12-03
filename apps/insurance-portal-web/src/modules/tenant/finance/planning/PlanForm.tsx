import { useState } from 'react';
import {
  BUDGET_CATEGORIES,
  type BudgetInputLine,
  type ApprovalBand,
  type PlanKind,
} from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import {
  Grid,
  Input,
  Select,
  Multiple,
  Panel,
} from '../financial-reporting/report-fields';
import {
  choices,
  dateToday,
  titleOf,
  type PlanRow,
  type Save,
  type Workspace,
} from './model';
type Props = {
  w: Workspace;
  kind: PlanKind;
  view: string;
  save: Save;
  draft?: PlanRow;
};
const newLine = (
  category: BudgetInputLine['category'] = 'OPERATING',
): BudgetInputLine => ({
  label: '',
  account: '',
  category,
  dimensions: {},
  months: Array(12).fill('0'),
});
function Months({
  value,
  change,
  start,
}: {
  value: string[];
  change: (v: string[]) => void;
  start?: string;
}) {
  return (
    <fieldset className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
      <legend>Monthly allocation</legend>
      {value.map((n, i) => {
        const first = new Date((start ?? '2000-01-01') + 'T12:00:00Z');
        first.setUTCMonth(first.getUTCMonth() + i);
        return (
          <Input
            key={i}
            label={first.toLocaleDateString(undefined, {
              month: 'short',
              timeZone: 'UTC',
            })}
            value={n}
            change={(x) => change(value.map((v, j) => (i === j ? x : v)))}
          />
        );
      })}
    </fieldset>
  );
}
export function PlanForm({ w, kind: initial, view, save, draft }: Props) {
  const [kind, setKind] = useState(initial),
    [title, setTitle] = useState(draft?.title ?? ''),
    [date, setDate] = useState(
      draft?.day ??
        (initial === 'CYCLE'
          ? dateToday().slice(0, 4) + '-01-01'
          : dateToday()),
    ),
    [cycle, setCycle] = useState(draft?.body.cycle ?? w.cycles[0]?.id ?? ''),
    [currency, setCurrency] = useState(draft?.currency ?? w.currency),
    [branch, setBranch] = useState(draft?.branch ?? ''),
    [values, setValues] = useState<Record<string, string>>({
      warning: '80',
      critical: '90',
      control: 'ANNUAL',
      coverage: 'SELECTED',
      category: 'OPERATING',
      horizon: '12',
      scenario: 'BASE',
      CAPITAL: '1',
      OPERATING: '1',
      REVENUE: '1',
      frequency: 'MONTHLY',
      authorityCode: 'TIRA',
      authorityType: 'OTHER',
      jurisdiction: 'TZ',
      side: 'CREDIT',
      dueMode: 'DAY_OF_MONTH_AFTER_PERIOD',
      offsetUnit: 'WORKING_DAYS',
      offsetValue: '1',
      nonWorkingDates: (
        (draft?.body.nonWorkingDates as string[] | undefined) ?? []
      ).join(', '),
      dueDay: '15',
      monthsAfter: '1',
      days: '365',
      action: 'AP_PAYMENT',
      resource: 'documents',
      trigger: 'created_at',
      retentionAction: 'ARCHIVE',
      operation: 'PLACE',
      purpose: view === 'access' ? 'ACCESS_REVIEW' : 'ANOMALY',
      interval: view === 'access' ? '90' : '1',
      enabled: 'YES',
      ...Object.fromEntries(
        Object.entries(draft?.body ?? {})
          .filter(([, v]) => typeof v === 'string' || typeof v === 'number')
          .map(([k, v]) => [k, String(v)]),
      ),
      ...draft?.body.rates,
      ...(draft?.kind === 'RETENTION'
        ? { retentionAction: draft.body.action ?? 'ARCHIVE' }
        : {}),
      ...(draft?.kind === 'SCHEDULE'
        ? { enabled: draft.body.enabled ? 'YES' : 'NO' }
        : {}),
    }),
    [lines, setLines] = useState<BudgetInputLine[]>(
      draft?.body.lines ?? [
        newLine(
          view === 'capital'
            ? 'CAPITAL'
            : view === 'revenue'
              ? 'REVENUE'
              : 'OPERATING',
        ),
      ],
    ),
    [accounts, setAccounts] = useState<string[]>(draft?.body.accounts ?? []),
    [drivers, setDrivers] = useState(() =>
      Object.entries(
        (draft?.body.drivers ?? {}) as Record<string, Record<string, string>>,
      ).flatMap(([month, rates]) =>
        Object.entries(rates).map(([category, factor]) => ({
          month,
          category,
          factor,
        })),
      ),
    ),
    [template, setTemplate] = useState(draft?.body.template ?? ''),
    [type, setType] = useState(draft?.body.typeId ?? ''),
    [months, setMonths] = useState<string[]>(
      draft?.body.months ?? Array(12).fill('0'),
    ),
    [bands, setBands] = useState<ApprovalBand[]>(
      draft?.body.bands ?? [{ maximum: null, roles: [''] }],
    ),
    [requestKey, setKey] = useState(() => crypto.randomUUID());
  const set = (k: string, v: string) => setValues((o) => ({ ...o, [k]: v }));
  const field = (k: string, name: string, t = 'text') => (
    <Input
      key={k}
      label={name}
      value={values[k] ?? ''}
      change={(v) => set(k, v)}
      type={t}
    />
  );
  const select = (k: string, name: string, opts: readonly string[]) => (
    <Select
      label={name}
      value={values[k] ?? ''}
      change={(v) => set(k, v)}
      choices={choices(opts)}
    />
  );
  const lineChoices = (w.budgets ?? []).map((l) => ({
    value: l.id,
    label:
      l.label +
      ' / ' +
      l.account +
      ' / ' +
      w.cycles.find((c) => c.id === l.cycle)?.starts,
  }));
  function lineAt(i: number, change: Partial<BudgetInputLine>) {
    setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...change } : l)));
  }
  const dates = w.cycles.find((c) => c.id === cycle);
  async function create() {
    const data: Record<string, unknown> = { ...values, cycle };
    if (['BUDGET', 'TEMPLATE'].includes(kind))
      Object.assign(data, {
        lines,
        template: template || null,
        typeId: type || null,
      });
    if (kind === 'MATRIX') Object.assign(data, { bands });
    if (kind === 'OBLIGATION')
      Object.assign(data, {
        accounts,
        nonWorkingDates: values.nonWorkingDates.split(/[,\s]+/).filter(Boolean),
      });
    if (kind === 'TRANSFER' || kind === 'REVISION')
      Object.assign(data, {
        months,
        version: w.budgets?.find((l) => l.id === values.line)?.revision,
        toVersion: w.budgets?.find((l) => l.id === values.to)?.revision,
      });
    if (kind === 'FORECAST' || kind === 'SCENARIO') {
      data.rates = Object.fromEntries(
        BUDGET_CATEGORIES.map((k) => [k, values[k]]),
      );
      const monthly: Record<string, Record<string, string>> = {};
      for (const driver of drivers)
        (monthly[driver.month] ??= {})[driver.category] = driver.factor;
      data.drivers = monthly;
    }
    if (kind === 'RETENTION') data.action = values.retentionAction;
    if (kind === 'SCHEDULE') data.enabled = values.enabled === 'YES';
    if (
      await save(draft ? 'documents/' + draft.id + '/amend' : 'documents', {
        kind,
        title,
        day: date,
        currency,
        branch: branch || null,
        requestKey,
        body: data,
        ...(draft ? { previousHash: draft.digest } : {}),
      })
    ) {
      if (!draft) setTitle('');
      setKey(crypto.randomUUID());
    }
  }
  return (
    <Panel title={(draft ? 'Edit draft · ' : 'Prepare ') + titleOf(kind)}>
      <Grid>
        {!draft && initial === 'CYCLE' && (
          <Select
            label="Calendar action"
            value={kind}
            change={(v) => setKind(v as PlanKind)}
            choices={[
              { value: 'CYCLE', label: 'New budget year' },
              {
                value: 'CONTROL',
                label: 'Change controls or enable spending blocks',
              },
            ]}
          />
        )}
        {!draft && initial === 'RETENTION' && (
          <Select
            label="Record"
            value={kind}
            change={(v) => setKind(v as PlanKind)}
            choices={choices(['RETENTION', 'HOLD'])}
          />
        )}
        <Input label="Title" value={title} change={setTitle} />
        <Input
          label={
            kind === 'CYCLE'
              ? 'Financial year begins'
              : 'Effective or transaction date'
          }
          type="date"
          value={date}
          change={setDate}
        />
        {kind === 'MATRIX' && (
          <>
            <Select
              label="Currency"
              value={currency}
              change={setCurrency}
              choices={choices(w.currencies)}
            />
            <Select
              label="Branch"
              empty="All branches"
              value={branch}
              change={setBranch}
              choices={
                w.dimensions.find((d) => d.code === 'BRANCH')?.options ?? []
              }
            />
            {select('action', 'Transaction type', w.approvalActions ?? [])}
            {field('until', 'Effective through', 'date')}
          </>
        )}
        {kind === 'SCHEDULE' && (
          <>
            <Select
              label="Control owner"
              value={values.owner ?? ''}
              change={(v) => set('owner', v)}
              choices={(w.members ?? []).map((m) => ({
                value: m.id,
                label: m.email,
              }))}
            />
            {select('purpose', 'Scheduled control', [
              'ACCESS_REVIEW',
              'ANOMALY',
            ])}
            {field('interval', 'Days between reviews', 'number')}
            {select('enabled', 'Run automatically', ['YES', 'NO'])}
          </>
        )}
        {kind === 'MANDATE' && (
          <>
            <Select
              label="Finance identity"
              value={values.user ?? ''}
              change={(v) => set('user', v)}
              choices={(w.members ?? []).map((m) => ({
                value: m.id,
                label: m.email,
              }))}
            />
            {field('role', 'Mandate role code')}
            {select('capability', 'Additional book authority', [
              'REVIEW',
              'PREPARE',
              'ACCEPT',
            ])}
            {field('maximum', 'Maximum amount')}
            <Select
              label="Mandate currency"
              value={currency}
              change={setCurrency}
              choices={choices(w.currencies)}
            />
            {field('until', 'Valid through', 'date')}
            {field('reference', 'Appointment or board reference')}
          </>
        )}
        {['REQUEST', 'OVERRIDE', 'TRANSFER', 'REVISION'].includes(kind) && (
          <Select
            label="Transaction branch"
            empty="Allocation branch"
            value={branch}
            change={setBranch}
            choices={
              w.dimensions.find((d) => d.code === 'BRANCH')?.options ?? []
            }
          />
        )}
        {kind === 'TYPE' && (
          <>
            {field('code', 'Type code')}
            {field('description', 'Description')}
            {select('category', 'Classification', BUDGET_CATEGORIES)}
          </>
        )}
        {['CYCLE', 'CONTROL'].includes(kind) && (
          <>
            {field('warning', 'Warning percentage', 'number')}
            {field('critical', 'Critical percentage', 'number')}
            {select('control', 'Spending control', [
              'MONITOR',
              'ANNUAL',
              'MONTHLY',
            ])}
            {select('coverage', 'Accounts subject to control', [
              'SELECTED',
              'COMPANY',
            ])}
          </>
        )}
        {kind === 'CONTROL' &&
          field('reason', 'Cutover reconciliation or change reason')}
        {['BUDGET', 'CONTROL', 'FORECAST', 'SCENARIO'].includes(kind) && (
          <Select
            label="Budget year"
            value={cycle}
            change={setCycle}
            choices={w.cycles.map((c) => ({
              value: c.id,
              label: c.starts + ' to ' + c.ends,
            }))}
          />
        )}
        {['BUDGET', 'TEMPLATE'].includes(kind) && (
          <>
            <Select
              label="Budget type"
              empty="Standard classifications"
              value={type}
              change={setType}
              choices={w.documents
                .filter((d) => d.kind === 'TYPE' && d.state === 'APPROVED')
                .map((d) => ({ value: d.id, label: d.title }))}
            />
            <Select
              label="Copy approved template"
              value={template}
              change={(v) => {
                setTemplate(v);
                const t = w.documents.find((d) => d.id === v);
                if (t?.body.lines) setLines(structuredClone(t.body.lines));
              }}
              choices={w.documents
                .filter((d) => d.kind === 'TEMPLATE' && d.state === 'APPROVED')
                .map((d) => ({ value: d.id, label: d.title }))}
            />
          </>
        )}
        {['TRANSFER', 'REVISION', 'REQUEST', 'OVERRIDE'].includes(kind) && (
          <>
            <Select
              label="Allocation"
              value={values.line ?? ''}
              change={(v) => set('line', v)}
              choices={lineChoices}
            />
            {field('reason', 'Business reason')}
          </>
        )}
        {kind === 'TRANSFER' && (
          <Select
            label="Receiving allocation"
            value={values.to ?? ''}
            change={(v) => set('to', v)}
            choices={lineChoices.filter((l) => l.value !== values.line)}
          />
        )}
        {['REQUEST', 'OVERRIDE'].includes(kind) &&
          field('amount', 'Amount in ' + w.currency)}
        {kind === 'OVERRIDE' &&
          field('source', 'Purchase request, order or journal candidate ID')}
        {['FORECAST', 'SCENARIO'].includes(kind) && (
          <>
            {field('horizon', 'Months to project', 'number')}
            {field('assumptions', 'Forecast assumptions')}
            {kind === 'SCENARIO' &&
              select('scenario', 'Scenario', ['BASE', 'UPSIDE', 'DOWNSIDE'])}
            {BUDGET_CATEGORIES.map((k) => field(k, titleOf(k) + ' multiplier'))}
          </>
        )}
        {kind === 'OBLIGATION' && (
          <>
            {field('code', 'Return code')}
            {field('authorityCode', 'Regulator code')}
            {values.authorityCode?.toUpperCase() !== 'TIRA' && (
              <>
                {field('authorityName', 'Regulator name')}
                {select('authorityType', 'Authority classification', [
                  'INSURANCE_REGULATOR',
                  'TAX_AUTHORITY',
                  'FINANCIAL_INTELLIGENCE',
                  'DATA_PROTECTION',
                  'OTHER',
                ])}
                {field('jurisdiction', 'Jurisdiction')}
              </>
            )}
            {field('source', 'Regulation or authority reference')}
            {select('frequency', 'Reporting frequency', [
              'DAILY',
              'WEEKLY',
              'AD_HOC',
              'EVENT_DRIVEN',
              'MONTHLY',
              'QUARTERLY',
              'SEMI_ANNUAL',
              'ANNUAL',
            ])}
            {['AD_HOC', 'EVENT_DRIVEN'].includes(values.frequency) && (
              <>
                {field('periodStart', 'Event period begins', 'date')}
                {field('periodEnd', 'Event period ends', 'date')}
              </>
            )}
            {select('side', 'Positive ledger side', ['DEBIT', 'CREDIT'])}
            {select('dueMode', 'Filing deadline rule', [
              'DAY_OF_MONTH_AFTER_PERIOD',
              'PERIOD_END_OFFSET',
            ])}
            {values.dueMode === 'PERIOD_END_OFFSET' ? (
              <>
                {select('offsetUnit', 'Day count', [
                  'WORKING_DAYS',
                  'CALENDAR_DAYS',
                ])}
                {field('offsetValue', 'Days after period end', 'number')}
              </>
            ) : (
              <>
                {field('dueDay', 'Due day of month', 'number')}
                {field('monthsAfter', 'Months after period end', 'number')}
              </>
            )}
            {field(
              'nonWorkingDates',
              'Additional non-working dates (YYYY-MM-DD, comma-separated)',
            )}
          </>
        )}
        {['RETENTION', 'HOLD'].includes(kind) &&
          select('resource', 'Record class', [
            'documents',
            'regulatory_returns',
            'regulatory_return_submissions',
          ])}
        {kind === 'RETENTION' && (
          <>
            {field('days', 'Retention days', 'number')}
            {select(
              'trigger',
              'Start retention from',
              values.resource === 'documents'
                ? ['created_at', 'updated_at']
                : values.resource === 'regulatory_returns'
                  ? ['created_at', 'approved_at', 'submitted_at']
                  : ['submitted_at', 'acknowledged_at'],
            )}
            {select('retentionAction', 'Disposition', [
              'RETAIN',
              'ARCHIVE',
              'DELETE',
            ])}
            {field('basis', 'Retention policy or legal authority')}
          </>
        )}
        {kind === 'HOLD' && (
          <>
            {select('operation', 'Legal hold action', ['PLACE', 'RELEASE'])}
            {field('record', 'Record ID')}
            {field('reason', 'Hold reason')}
          </>
        )}
      </Grid>
      {['FORECAST', 'SCENARIO'].includes(kind) && (
        <>
          {drivers.map((d, i) => (
            <Grid key={i}>
              <Input
                label="Forecast month"
                type="month"
                value={d.month}
                change={(v) =>
                  setDrivers((ds) =>
                    ds.map((r, n) => (n === i ? { ...r, month: v } : r)),
                  )
                }
              />
              <Select
                label="Forecast category"
                value={d.category}
                choices={choices(BUDGET_CATEGORIES)}
                change={(v) =>
                  setDrivers((ds) =>
                    ds.map((r, n) => (n === i ? { ...r, category: v } : r)),
                  )
                }
              />
              <Input
                label="Monthly multiplier"
                value={d.factor}
                change={(v) =>
                  setDrivers((ds) =>
                    ds.map((r, n) => (n === i ? { ...r, factor: v } : r)),
                  )
                }
              />
              <Button
                variant="ghost"
                onClick={() => setDrivers((ds) => ds.filter((_, n) => i !== n))}
              >
                Remove assumption
              </Button>
            </Grid>
          ))}
          <Button
            variant="outline"
            onClick={() =>
              setDrivers((ds) => [
                ...ds,
                { month: date.slice(0, 7), category: 'OPERATING', factor: '1' },
              ])
            }
          >
            Add monthly assumption
          </Button>
        </>
      )}
      {kind === 'MATRIX' && (
        <>
          <p className="text-sm">
            Enter bands in ascending order. An empty final maximum covers all
            higher amounts.
          </p>
          {bands.map((band, i) => (
            <div key={i} className="grid gap-2 border-b pb-2">
              <Input
                label={'Band ' + (i + 1) + ' maximum (inclusive)'}
                value={band.maximum ?? ''}
                change={(n) =>
                  setBands((bs) =>
                    bs.map((b, j) =>
                      i === j ? { ...b, maximum: n || null } : b,
                    ),
                  )
                }
              />
              {band.roles.map((r, j) => (
                <Input
                  key={j}
                  label={'Level ' + (j + 1) + ' mandate role'}
                  value={r}
                  change={(n) =>
                    setBands((bs) =>
                      bs.map((b, k) =>
                        k === i
                          ? {
                              ...b,
                              roles: b.roles.map((val, ix) =>
                                ix === j ? n : val,
                              ),
                            }
                          : b,
                      ),
                    )
                  }
                />
              ))}
              <div>
                <Button
                  variant="outline"
                  onClick={() =>
                    setBands((bs) =>
                      bs.map((b, k) =>
                        k === i ? { ...b, roles: [...b.roles, ''] } : b,
                      ),
                    )
                  }
                >
                  Add approval level
                </Button>
                {bands.length > 1 && (
                  <Button
                    variant="ghost"
                    onClick={() =>
                      setBands((bs) => bs.filter((_, j) => j !== i))
                    }
                  >
                    Remove band
                  </Button>
                )}
              </div>
            </div>
          ))}
          <Button
            variant="outline"
            onClick={() => setBands([...bands, { maximum: null, roles: [''] }])}
          >
            Add band
          </Button>
        </>
      )}
      {kind === 'OBLIGATION' && (
        <Multiple
          label="Posted ledger accounts"
          value={accounts}
          change={setAccounts}
          choices={w.accounts.map((a) => ({
            value: a.code,
            label: a.code + ' ' + a.name,
          }))}
        />
      )}
      {['TRANSFER', 'REVISION'].includes(kind) && (
        <Months
          value={months}
          change={setMonths}
          start={
            w.cycles.find(
              (c) =>
                c.id === w.budgets?.find((l) => l.id === values.line)?.cycle,
            )?.starts
          }
        />
      )}
      {['BUDGET', 'TEMPLATE'].includes(kind) && (
        <>
          {lines.map((line, i) => (
            <fieldset className="finance-form-item grid gap-3" key={i}>
              <legend>Budget line {i + 1}</legend>
              <Grid>
                <Input
                  label="Description"
                  value={line.label}
                  change={(v) => lineAt(i, { label: v })}
                />
                <Select
                  label="Classification"
                  value={line.category}
                  choices={choices(BUDGET_CATEGORIES)}
                  change={(v) =>
                    lineAt(i, {
                      category: v as BudgetInputLine['category'],
                      account: '',
                    })
                  }
                />
                <Select
                  label="Posting account"
                  value={line.account}
                  change={(v) => lineAt(i, { account: v })}
                  choices={w.accounts
                    .filter(
                      (a) =>
                        a.type ===
                        {
                          OPERATING: 'EXPENSE',
                          CAPITAL: 'ASSET',
                          REVENUE: 'INCOME',
                        }[line.category],
                    )
                    .map((a) => ({
                      value: a.code,
                      label: a.code + ' ' + a.name,
                    }))}
                />
                {w.dimensions
                  .filter((d) =>
                    ['BRANCH', 'DEPARTMENT', 'PRODUCT', 'COST_CENTRE'].includes(
                      d.code,
                    ),
                  )
                  .map((d) => (
                    <Select
                      key={d.code}
                      label={d.label}
                      empty={'All ' + d.label.toLowerCase() + ' values'}
                      value={line.dimensions[d.code] ?? ''}
                      choices={d.options ?? []}
                      change={(v) => {
                        const dims = { ...line.dimensions };
                        if (v) dims[d.code] = v;
                        else delete dims[d.code];
                        lineAt(i, { dimensions: dims });
                      }}
                    />
                  ))}
              </Grid>
              <Months
                start={dates?.starts}
                value={line.months}
                change={(v) => lineAt(i, { months: v })}
              />
              {lines.length > 1 && (
                <Button
                  variant="ghost"
                  onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                >
                  Remove line
                </Button>
              )}
            </fieldset>
          ))}
          <Button
            variant="outline"
            onClick={() => setLines([...lines, newLine()])}
          >
            Add budget line
          </Button>
        </>
      )}
      <div>
        <Button disabled={!title.trim()} onClick={create}>
          {draft ? 'Save draft changes' : 'Save draft'}
        </Button>
      </div>
    </Panel>
  );
}
