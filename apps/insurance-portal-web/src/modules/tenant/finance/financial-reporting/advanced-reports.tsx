import { Checkbox } from '@/components/ui/checkbox';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/shared/StatusBadge';
import {
  FINANCIAL_REPORTS,
  REPORT_DIMENSIONS,
  type CustomDefinition,
  type ReportDefinitionRow,
  type ReportNote,
} from '@insurance-max/contracts';
import { DisclosureFields } from './statement-forms';
import { Grid, Input, Multiple, Panel, Select, Memo } from './report-fields';
import {
  options,
  versions,
  type ReportingWorkspace,
  type Save,
  type LoadVersion,
} from './report-model';

export function Builder({
  w,
  save,
  load,
}: {
  w: ReportingWorkspace;
  save: Save;
  load: LoadVersion;
}) {
  const newRow = (): ReportDefinitionRow => ({
    key: '',
    label: '',
    measure: 'NET',
    sign: 1,
    accounts: [],
    terms: [],
  });
  const [def, set] = useState<CustomDefinition>({
      name: '',
      filters: {},
      columns: ['amount', 'previous', 'variance'],
      groupBy: '',
      rows: [newRow()],
    }),
    [copy, setCopy] = useState('');
  const update = (change: Partial<CustomDefinition>) =>
    set({ ...def, ...change });
  const edit = (i: number, change: Partial<ReportDefinitionRow>) =>
    update({
      rows: def.rows.map((r, j) => (j === i ? { ...r, ...change } : r)),
    });
  return (
    <Panel title="Design a custom report">
      <Grid>
        <Select
          label="Copy saved definition"
          value={copy}
          choices={versions(w.documents.filter((v) => v.kind === 'TEMPLATE'))}
          change={async (v) => {
            setCopy(v);
            if (v) {
              const d = await load<CustomDefinition>(v);
              if (d) set(d.payload);
            }
          }}
        />
        <Input
          label="Report name"
          value={def.name}
          change={(v) => update({ name: v })}
        />
        <Select
          label="Group rows by"
          choices={options(REPORT_DIMENSIONS)}
          value={def.groupBy}
          empty="Whole selection"
          change={(v) => update({ groupBy: v as CustomDefinition['groupBy'] })}
        />
      </Grid>
      <Multiple
        label="Value columns"
        choices={options(['amount', 'previous', 'variance'])}
        value={def.columns}
        change={(v) => update({ columns: v as CustomDefinition['columns'] })}
      />
      <Grid>
        {w.dimensions
          .filter((d) => REPORT_DIMENSIONS.some((k) => k === d.code))
          .map((d) => (
            <Select
              key={d.code}
              label={d.label + ' filter'}
              empty="All values"
              choices={[
                ...(d.options ?? []),
                { value: 'Unassigned', label: 'Unassigned' },
              ]}
              value={def.filters[d.code as keyof typeof def.filters] ?? ''}
              change={(v) => {
                const filters = { ...def.filters };
                if (v) filters[d.code as keyof typeof filters] = v;
                else delete filters[d.code as keyof typeof filters];
                update({ filters });
              }}
            />
          ))}
      </Grid>
      {def.rows.map((r, i) => (
        <fieldset key={i} className="finance-form-item grid gap-3">
          <legend>Row {i + 1}</legend>
          <Grid>
            <Input
              label="Row key"
              placeholder="REVENUE"
              value={r.key}
              change={(v) => edit(i, { key: v })}
            />
            <Input
              label="Row label"
              value={r.label}
              change={(v) => edit(i, { label: v })}
            />
            <Select
              label="Balance measure"
              value={r.measure}
              choices={options(['NET', 'DEBIT', 'CREDIT', 'CLOSING'])}
              change={(v) =>
                edit(i, { measure: v as ReportDefinitionRow['measure'] })
              }
            />
            <Select
              label="Display sign"
              choices={[
                { value: '1', label: 'Debit less credit' },
                { value: '-1', label: 'Reverse sign' },
              ]}
              value={String(r.sign)}
              change={(v) => edit(i, { sign: v === '-1' ? -1 : 1 })}
            />
          </Grid>
          {!r.terms.length && (
            <Multiple
              label="Source accounts"
              value={r.accounts}
              choices={w.accounts.map((a) => ({
                value: a.account,
                label: a.account + ' ' + a.name,
              }))}
              change={(v) => edit(i, { accounts: v })}
            />
          )}
          {r.terms.map((t, j) => (
            <Grid key={j}>
              <Select
                label="Earlier row"
                value={t.row}
                choices={def.rows
                  .slice(0, i)
                  .filter((r) => r.key)
                  .map((r) => ({ value: r.key, label: r.label || r.key }))}
                change={(v) =>
                  edit(i, {
                    terms: r.terms.map((x, k) =>
                      j === k ? { ...x, row: v } : x,
                    ),
                  })
                }
              />
              <Input
                label="Multiplier"
                value={t.weight}
                change={(v) =>
                  edit(i, {
                    terms: r.terms.map((x, k) =>
                      j === k ? { ...x, weight: v } : x,
                    ),
                  })
                }
              />
              <Button
                variant="outline"
                onClick={() =>
                  edit(i, { terms: r.terms.filter((_, k) => k !== j) })
                }
              >
                Remove term
              </Button>
            </Grid>
          ))}
          <div className="flex flex-wrap gap-2">
            {i > 0 && (
              <Button
                variant="outline"
                onClick={() =>
                  edit(i, {
                    accounts: [],
                    terms: [
                      ...r.terms,
                      { row: def.rows[i - 1].key, weight: '1' },
                    ],
                  })
                }
              >
                Add formula term
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() =>
                update({ rows: def.rows.filter((_, j) => i !== j) })
              }
            >
              Remove row
            </Button>
          </div>
        </fieldset>
      ))}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          onClick={() => update({ rows: [...def.rows, newRow()] })}
        >
          Add row
        </Button>
        <Button
          disabled={!def.name || !def.rows.length}
          onClick={() => void save('templates', def)}
        >
          Submit report definition
        </Button>
      </div>
    </Panel>
  );
}
type Member = {
  reportId: string;
  label: string;
  ownership: string;
  openingRate: string;
  closingRate: string;
  averageRate: string;
  equityRate: string;
  rateEvidence: string;
  mapping: string;
  history: string;
};
const newMember = (): Member => ({
  reportId: '',
  label: '',
  ownership: '100',
  openingRate: '1',
  closingRate: '1',
  averageRate: '1',
  equityRate: '1',
  rateEvidence: '',
  mapping: '',
  history: '',
});
const pairs = (s: string) =>
  Object.fromEntries(
    s
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => l.split('=').map((v) => v.trim())),
  );
type Pair = {
  leftReport: string;
  leftAccount: string;
  rightReport: string;
  rightAccount: string;
  reason: string;
};
export function GroupForm({
  w,
  book,
  save,
}: {
  w: ReportingWorkspace;
  book: string;
  save: Save;
}) {
  const local = versions(
    w.documents.filter((v) => v.kind === 'PACK' && v.state === 'APPROVED'),
  );
  const available = [
    ...local,
    ...w.available.map((v) => ({
      value: v.report,
      label: v.label + ' · ' + v.starts + ' / ' + v.ends + ' · ' + v.currency,
    })),
  ];
  const [sourceReport, setSource] = useState(''),
    [targetBook, setTarget] = useState(''),
    [label, setLabel] = useState(''),
    [name, setName] = useState(''),
    [members, setMembers] = useState<Member[]>([newMember(), newMember()]),
    [eliminations, setPairs] = useState<Pair[]>([]),
    [comparisonId, setComparison] = useState(''),
    [notes, setNotes] = useState<ReportNote[]>([]),
    [comparisonReason, setComparisonReason] = useState(''),
    [scheduleId, setScheduleId] = useState('');
  const newAdjustment = () => ({
    reference: '',
    reason: '',
    opening: false,
    lines: [
      { account: '', debit: '0', credit: '0' },
      { account: '', debit: '0', credit: '0' },
    ],
    cash: { operating: '0', investing: '0', financing: '0', exchange: '0' },
    nciProfit: '0',
  });
  const [adjustments, setAdjustments] = useState<
    ReturnType<typeof newAdjustment>[]
  >([]);
  return (
    <>
      <Panel title="Share an approved entity report">
        <p className="text-[13px] text-slate-600">
          This book ID is {book}. The receiving group sees the approved version
          after independent review.
        </p>
        <Grid>
          <Select
            label="Approved entity report"
            value={sourceReport}
            change={setSource}
            choices={local}
          />
          <Input
            label="Receiving group book ID"
            value={targetBook}
            change={setTarget}
          />
          <Input label="Entity label" value={label} change={setLabel} />
        </Grid>
        <div className="flex justify-end">
          <Button
            disabled={!sourceReport || !targetBook || !label}
            onClick={() =>
              void save('shares', { sourceReport, targetBook, label })
            }
          >
            Submit sharing authorization
          </Button>
        </div>
      </Panel>
      <Panel title="Prepare consolidated financial statements">
        <Grid>
          <Select
            label="Scheduled group inputs"
            value={scheduleId}
            change={setScheduleId}
            empty="Prepare a group now"
            choices={w.schedules
              .filter(
                (s) => s.active && s.auto_prepare && s.source_kind === 'GROUP',
              )
              .map((s) => ({
                value: s.id,
                label: s.frequency + ' · ' + s.group_name,
              }))}
          />
          <Input label="Group name" value={name} change={setName} />
          <Select
            label="Group comparative"
            value={comparisonId}
            change={setComparison}
            choices={versions(
              w.documents.filter(
                (v) => v.kind === 'GROUP' && v.state === 'APPROVED',
              ),
            )}
          />
        </Grid>
        {members.map((m, i) => {
          const edit = (k: keyof Member, v: string) =>
            setMembers(members.map((x, j) => (i === j ? { ...x, [k]: v } : x)));
          return (
            <fieldset key={i} className="finance-form-item grid gap-3">
              <legend>Entity {i + 1}</legend>
              <Grid>
                <Select
                  label="Member statement version"
                  value={m.reportId}
                  change={(v) => edit('reportId', v)}
                  choices={available}
                />
                {(
                  [
                    'label',
                    'ownership',
                    'openingRate',
                    'closingRate',
                    'averageRate',
                    'equityRate',
                    'rateEvidence',
                  ] as const
                ).map((k, j) => (
                  <Input
                    key={k}
                    label={
                      [
                        'Entity name',
                        'Ownership %',
                        'Opening rate',
                        'Closing rate',
                        'Average rate',
                        'Historical equity rate',
                        'Exchange rate evidence',
                      ][j]
                    }
                    value={m[k]}
                    change={(v) => edit(k, v)}
                  />
                ))}
              </Grid>
              <details>
                <summary>Account mappings and historical rates</summary>
                <Memo
                  label="Member account = group account, one per line"
                  value={m.mapping}
                  change={(v) => edit('mapping', v)}
                />
                <Memo
                  label="Member account = historical rate, one per line"
                  value={m.history}
                  change={(v) => edit('history', v)}
                />
              </details>
              <div>
                <Button
                  variant="outline"
                  onClick={() => setMembers(members.filter((_, j) => i !== j))}
                >
                  Remove member
                </Button>
              </div>
            </fieldset>
          );
        })}
        <div>
          <Button
            variant="outline"
            onClick={() => setMembers([...members, newMember()])}
          >
            Add controlled entity
          </Button>
        </div>
        {eliminations.map((p, i) => (
          <fieldset key={i} className="finance-form-item grid gap-3">
            <legend>Reciprocal elimination {i + 1}</legend>
            <Grid>
              {(
                [
                  'leftReport',
                  'leftAccount',
                  'rightReport',
                  'rightAccount',
                  'reason',
                ] as const
              ).map((k) => {
                const edit = (v: string) =>
                  setPairs(
                    eliminations.map((x, j) =>
                      i === j ? { ...x, [k]: v } : x,
                    ),
                  );
                return k.endsWith('Report') ? (
                  <Select
                    key={k}
                    label={k === 'leftReport' ? 'First entity' : 'Counterparty'}
                    value={p[k]}
                    choices={available.filter((a) =>
                      members.some((m) => m.reportId === a.value),
                    )}
                    change={edit}
                  />
                ) : (
                  <Input
                    key={k}
                    label={
                      k === 'reason'
                        ? 'Elimination evidence'
                        : k === 'leftAccount'
                          ? 'First account'
                          : 'Reciprocal account'
                    }
                    value={p[k]}
                    change={edit}
                  />
                );
              })}
            </Grid>
            <Button
              variant="outline"
              onClick={() => setPairs(eliminations.filter((_, j) => i !== j))}
            >
              Remove elimination
            </Button>
          </fieldset>
        ))}
        <div>
          <Button
            variant="outline"
            onClick={() =>
              setPairs([
                ...eliminations,
                {
                  leftReport: '',
                  leftAccount: '',
                  rightReport: '',
                  rightAccount: '',
                  reason: '',
                },
              ])
            }
          >
            Add reciprocal elimination
          </Button>
        </div>
        {adjustments.map((adj, i) => {
          const edit = (part: Partial<typeof adj>) =>
            setAdjustments(
              adjustments.map((a, j) => (i === j ? { ...a, ...part } : a)),
            );
          return (
            <fieldset key={i} className="finance-form-item grid gap-3">
              <legend>Consolidation journal {i + 1}</legend>
              <Grid>
                <Input
                  label="Adjustment reference"
                  value={adj.reference}
                  change={(v) => edit({ reference: v })}
                />
                <Input
                  label="Consolidation evidence"
                  value={adj.reason}
                  change={(v) => edit({ reason: v })}
                />
                <Select
                  label="Adjustment timing"
                  value={adj.opening ? 'opening' : 'period'}
                  change={(v) => edit({ opening: v === 'opening' })}
                  choices={[
                    {
                      value: 'opening',
                      label: 'Opening equity or acquisition',
                    },
                    { value: 'period', label: 'Period adjustment' },
                  ]}
                />
              </Grid>
              {adj.lines.map((l, j) => {
                const leg = (k: keyof typeof l, v: string) =>
                  edit({
                    lines: adj.lines.map((x, n) =>
                      n === j ? { ...x, [k]: v } : x,
                    ),
                  });
                return (
                  <Grid key={j}>
                    <Select
                      label="Group account"
                      value={l.account}
                      change={(v) => leg('account', v)}
                      choices={[
                        ...w.accounts.map((a) => ({
                          value: a.account,
                          label: a.account + ' ' + a.name,
                        })),
                        { value: '@NCI', label: 'Non-controlling interests' },
                        {
                          value: '@TRANSLATION',
                          label: 'Translation differences',
                        },
                      ]}
                    />
                    <Input
                      label="Debit"
                      value={l.debit}
                      change={(v) => leg('debit', v)}
                    />
                    <Input
                      label="Credit"
                      value={l.credit}
                      change={(v) => leg('credit', v)}
                    />
                    <Button
                      variant="outline"
                      onClick={() =>
                        edit({ lines: adj.lines.filter((_, n) => j !== n) })
                      }
                    >
                      Remove line
                    </Button>
                  </Grid>
                );
              })}
              <Grid>
                <Button
                  variant="outline"
                  onClick={() =>
                    edit({
                      lines: [
                        ...adj.lines,
                        { account: '', debit: '0', credit: '0' },
                      ],
                    })
                  }
                >
                  Add journal line
                </Button>
                <Input
                  label="Change to minority profit"
                  value={adj.nciProfit}
                  change={(v) => edit({ nciProfit: v })}
                />
              </Grid>
              <details>
                <summary>Cash flow effects</summary>
                <Grid>
                  {(Object.keys(adj.cash) as (keyof typeof adj.cash)[]).map(
                    (k) => (
                      <Input
                        key={k}
                        label={k}
                        value={adj.cash[k]}
                        change={(v) => edit({ cash: { ...adj.cash, [k]: v } })}
                      />
                    ),
                  )}
                </Grid>
              </details>
              <Button
                variant="outline"
                onClick={() =>
                  setAdjustments(adjustments.filter((_, j) => i !== j))
                }
              >
                Remove consolidation journal
              </Button>
            </fieldset>
          );
        })}
        <div>
          <Button
            variant="outline"
            onClick={() => setAdjustments([...adjustments, newAdjustment()])}
          >
            Add consolidation journal
          </Button>
        </div>
        <DisclosureFields w={w} notes={notes} setNotes={setNotes} />
        <Input
          label="Comparative basis or different period lengths"
          value={comparisonReason}
          change={setComparisonReason}
        />
        <div className="flex justify-end">
          <Button
            disabled={
              !name || members.length < 2 || members.some((m) => !m.reportId)
            }
            onClick={() =>
              void save(
                scheduleId ? 'schedules/' + scheduleId + '/inputs' : 'groups',
                {
                  name,
                  comparisonId: comparisonId || undefined,
                  adjustments,
                  notes,
                  comparisonReason: comparisonReason || undefined,
                  eliminations,
                  members: members.map(({ mapping, history, ...m }) => ({
                    ...m,
                    accountMap: pairs(mapping),
                    historicalRates: pairs(history),
                  })),
                },
              )
            }
          >
            {scheduleId
              ? 'Submit group inputs for review'
              : 'Generate consolidated pack'}
          </Button>
        </div>
      </Panel>
    </>
  );
}
export function Schedules({
  w,
  save,
  canPrepare,
  canReview,
}: {
  w: ReportingWorkspace;
  save: Save;
  canPrepare: boolean;
  canReview: boolean;
}) {
  const [section, setSection] = useState('all'),
    [format, setFormat] = useState('PDF'),
    [frequency, setFrequency] = useState('MONTHLY'),
    [firstPeriod, setStart] = useState(''),
    [recipients, setRecipients] = useState<string[]>([]),
    [templateId, setTemplate] = useState(''),
    [reason, setReason] = useState('');
  const [autoPrepare, setAutoPrepare] = useState(true);
  const [sourceKind, setKind] = useState('PACK'),
    [groupName, setGroup] = useState(''),
    [currency, setCurrency] = useState(w.currency);
  return (
    <Panel title="Scheduled report distribution">
      {canPrepare && (
        <>
          <Grid>
            <Select
              label="Statement source"
              value={section === 'group' ? 'GROUP' : sourceKind}
              choices={[
                { value: 'PACK', label: 'Legal entity' },
                { value: 'GROUP', label: 'Consolidated group' },
              ]}
              change={setKind}
            />
            {(sourceKind === 'GROUP' || section === 'group') && (
              <Input
                label="Scheduled group name"
                value={groupName}
                change={setGroup}
              />
            )}
            <Select
              label="Distribution currency"
              value={currency}
              choices={options([
                ...new Set([w.currency, ...(w.presentationCurrencies ?? [])]),
              ])}
              change={setCurrency}
            />
            <Select
              label="Report to distribute"
              value={section}
              change={setSection}
              choices={[
                { value: 'all', label: 'Complete entity pack' },
                ...FINANCIAL_REPORTS.filter((r) => r[2] !== 'schedules').map(
                  (r) => ({ value: r[2], label: r[1] }),
                ),
              ]}
            />
            {section === 'custom' && (
              <Select
                label="Scheduled definition"
                value={templateId}
                change={setTemplate}
                choices={versions(
                  w.documents.filter(
                    (v) => v.kind === 'TEMPLATE' && v.state === 'APPROVED',
                  ),
                )}
              />
            )}
            <Select
              label="File format"
              choices={options(['PDF', 'XLSX', 'CSV'])}
              value={format}
              change={setFormat}
            />
            <Select
              label="Frequency"
              choices={options(['MONTHLY', 'QUARTERLY', 'ANNUAL'])}
              value={frequency}
              change={setFrequency}
            />
            <Input
              label="First reporting period starts"
              type="date"
              value={firstPeriod}
              change={setStart}
            />
          </Grid>
          <label className="flex items-center gap-2">
            <Checkbox
              className="finance-choice-control"
              checked={autoPrepare}
              onCheckedChange={(checked) => setAutoPrepare(checked === true)}
            />
            Automatically prepare statements for independent review when the
            period ends
          </label>
          <Multiple
            label="Authorized recipients"
            choices={w.recipients.map((r) => ({ value: r.id, label: r.email }))}
            value={recipients}
            change={setRecipients}
          />
          <div className="flex justify-end">
            <Button
              disabled={!firstPeriod || !recipients.length}
              onClick={() =>
                void save('schedules', {
                  section,
                  format,
                  frequency,
                  firstPeriod,
                  recipients,
                  templateId,
                  currency,
                  groupName,
                  sourceKind,
                  autoPrepare,
                })
              }
            >
              Schedule approved report
            </Button>
          </div>
        </>
      )}
      {!!w.schedules.length && (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Distribution schedules
          </h3>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {w.schedules.map((s) => (
              <li
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]"
              >
                <span className="min-w-0 text-slate-700">
                  {s.group_name ?? 'Legal entity'} · {s.currency} · {s.section}{' '}
                  · {s.frequency} · {s.format} ·{' '}
                  {s.active ? 'Next period ' + s.period_start : 'Stopped'}{' '}
                  {s.preparation_error && (
                    <span className="text-red-700">{s.preparation_error}</span>
                  )}
                </span>
                {canPrepare && s.active && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void save('schedules/' + s.id + '/stop', {})}
                  >
                    Stop schedule
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {w.deliveries.some((d) => d.status === 'UNCERTAIN') && canReview && (
        <Input
          label="Transport verification evidence"
          value={reason}
          change={setReason}
        />
      )}
      {!!w.deliveries.length && (
        <div className="grid gap-2">
          <h3 className="text-sm font-semibold text-slate-900">Deliveries</h3>
          <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {w.deliveries.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[13px]"
              >
                <span className="flex min-w-0 flex-wrap items-center gap-2 text-slate-700">
                  {d.period_start} ·{' '}
                  {w.recipients.find((r) => r.id === d.recipient)?.email ??
                    d.recipient}
                  <StatusBadge status={d.status} />
                  {d.last_error && (
                    <span className="text-red-700">{d.last_error}</span>
                  )}
                </span>
                {canReview && d.status === 'UNCERTAIN' && (
                  <div className="flex flex-wrap gap-2">
                    {[false, true].map((ok) => (
                      <Button
                        key={String(ok)}
                        size="sm"
                        variant={ok ? 'default' : 'outline'}
                        disabled={!reason}
                        onClick={() =>
                          void save('deliveries/' + d.id + '/resolve', {
                            delivered: ok,
                            reason,
                          })
                        }
                      >
                        {ok
                          ? 'Confirm delivered'
                          : 'Confirm undelivered and retry'}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
