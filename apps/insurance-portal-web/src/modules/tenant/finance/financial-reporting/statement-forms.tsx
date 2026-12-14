import { Checkbox } from '@/components/ui/checkbox';
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { useState } from 'react';
import {
  FLOW_CLASSES,
  REPORT_CLASSES,
  TAX_CLASSES,
  type AccountMapping,
  type ReportMapping,
  type PeriodRequest,
  type ReportNote,
  type PresentationRates,
} from '@insurance-max/contracts';
import { Button } from '@/components/ui/button';
import { Grid, Input, Memo, Multiple, Panel, Select } from './report-fields';
import {
  options,
  versions,
  periodEnding,
  type LoadVersion,
  type ReportingWorkspace,
  type Save,
} from './report-model';

export function DisclosureFields({
  w,
  notes,
  setNotes,
}: {
  w: ReportingWorkspace;
  notes: ReportNote[];
  setNotes: (value: ReportNote[]) => void;
}) {
  const update = (i: number, change: Partial<ReportNote>) =>
    setNotes(notes.map((n, j) => (j === i ? { ...n, ...change } : n)));
  return (
    <>
      {' '}
      {notes.map((n, i) => (
        <fieldset className="finance-form-item grid gap-3" key={i}>
          <legend>Note {i + 1}</legend>
          <Input
            label="Note title"
            value={n.title}
            change={(v) => update(i, { title: v })}
          />
          <Memo
            label="Disclosure"
            value={n.text}
            change={(v) => update(i, { text: v })}
          />
          <Select
            label="Note measurement"
            value={n.measure ?? 'CLOSING'}
            choices={options(['CLOSING', 'MOVEMENT'])}
            change={(s) => update(i, { measure: s as ReportNote['measure'] })}
          />
          <Select
            label="Note sign"
            value={String(n.sign ?? 1)}
            choices={[
              { value: '1', label: 'Debit less credit' },
              { value: '-1', label: 'Credit less debit' },
            ]}
            change={(s) => update(i, { sign: s === '1' ? 1 : -1 })}
          />
          <Multiple
            label="Linked accounts"
            value={n.accounts}
            change={(v) => update(i, { accounts: v })}
            choices={w.accounts.map((a) => ({
              value: a.account,
              label: a.account + ' ' + a.name,
            }))}
          />
          <Button
            variant="outline"
            onClick={() => setNotes(notes.filter((_, j) => j !== i))}
          >
            Remove note
          </Button>
        </fieldset>
      ))}
      <div>
        <Button
          variant="outline"
          onClick={() =>
            setNotes([...notes, { title: '', text: '', accounts: [] }])
          }
        >
          Add statement note
        </Button>
      </div>
    </>
  );
}
export function MappingForm({
  w,
  save,
  load,
}: {
  w: ReportingWorkspace;
  save: Save;
  load: LoadVersion;
}) {
  const [accounts, setAccounts] = useState<AccountMapping[]>(w.accounts),
    [basis, setBasis] = useState(w.mappingDefaults?.basis ?? ''),
    [effective, setEffective] = useState(w.mappingDefaults?.effective ?? ''),
    [copy, setCopy] = useState('');
  const [requiredNotes, setRequiredNotes] = useState('');
  const modify = (code: string, change: Partial<AccountMapping>) =>
    setAccounts((prev) =>
      prev.map((a) => (a.account !== code ? a : { ...a, ...change })),
    );
  const asset = ['ASSET', 'CASH', 'CONTRACT_ASSET', 'REINSURANCE_ASSET'],
    liability = ['LIABILITY', 'CONTRACT_LIABILITY', 'REINSURANCE_LIABILITY'];
  const classified = (type: string) =>
    Object.entries(REPORT_CLASSES)
      .filter(([k]) =>
        type === 'ASSET'
          ? asset.includes(k)
          : type === 'LIABILITY'
            ? liability.includes(k)
            : type === 'EQUITY'
              ? ['EQUITY', 'RETAINED', 'RESERVE', 'OCI'].includes(k)
              : ![
                  ...asset,
                  ...liability,
                  'EQUITY',
                  'RETAINED',
                  'RESERVE',
                ].includes(k),
      )
      .map(([value, label]) => ({ value, label }));
  return (
    <Panel title="Statement account mapping">
      <Grid>
        <Select
          label="Copy mapping version"
          choices={versions(w.documents.filter((v) => v.kind === 'MAPPING'))}
          value={copy}
          change={async (v) => {
            setCopy(v);
            if (v) {
              const d = await load<ReportMapping>(v);
              if (d) {
                setBasis(d.payload.basis);
                setRequiredNotes((d.payload.requiredNotes ?? []).join('\n'));
                setEffective(d.payload.effective);
                setAccounts(
                  w.accounts.map(
                    (a) =>
                      d.payload.accounts.find(
                        (x: AccountMapping) => x.account === a.account,
                      ) ?? a,
                  ),
                );
              }
            }
          }}
        />
        <Input
          label="Presentation basis"
          placeholder="For example, IFRS 2026"
          value={basis}
          change={setBasis}
        />
        <Input
          label="Effective from"
          type="date"
          value={effective}
          change={setEffective}
        />
      </Grid>
      <div className="max-h-[36rem] overflow-auto rounded-lg border border-slate-200">
        <Table className="w-full text-left text-[13px] text-slate-800">
          <TableHeader className="sticky top-0 z-10 bg-slate-50">
            <TableRow className="border-b border-slate-200">
              {[
                'Account',
                'Statement line',
                'Cash flow on settlement',
                'Profit or loss category',
                'Tax register',
                'Supporting report',
                'Intercompany',
              ].map((x) => (
                <TableHead
                  className="whitespace-nowrap px-3 py-2.5 text-xs font-medium text-slate-500"
                  key={x}
                >
                  {x}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-slate-200">
            {accounts.map((a) => {
              const item = w.accounts.find((x) => x.account === a.account)!;
              return (
                <TableRow key={a.account} className="align-top">
                  <TableHead
                    scope="row"
                    className="min-w-40 px-3 py-2.5 font-medium text-slate-900"
                  >
                    {a.account} {item.name}
                  </TableHead>
                  <TableCell className="min-w-44 px-3 py-2">
                    <Select
                      label={'Statement line ' + a.account}
                      value={a.section}
                      choices={classified(item.type)}
                      change={(s) =>
                        modify(a.account, {
                          section: s as AccountMapping['section'],
                          category:
                            s === 'OCI'
                              ? ''
                              : s === 'TAX_EXPENSE'
                                ? 'INCOME_TAX'
                                : s === 'DISCONTINUED'
                                  ? 'DISCONTINUED'
                                  : s === 'INVESTMENT'
                                    ? 'INVESTING'
                                    : s === 'FINANCE'
                                      ? 'FINANCING'
                                      : a.category ||
                                        (['INCOME', 'EXPENSE'].includes(
                                          item.type,
                                        )
                                          ? 'OPERATING'
                                          : ''),
                        })
                      }
                    />
                  </TableCell>
                  <TableCell className="min-w-44 px-3 py-2">
                    <Select
                      label={'Cash flow ' + a.account}
                      value={a.flow}
                      choices={options(FLOW_CLASSES)}
                      change={(s) =>
                        modify(a.account, { flow: s as AccountMapping['flow'] })
                      }
                    />
                  </TableCell>
                  <TableCell className="min-w-44 px-3 py-2">
                    {['INCOME', 'EXPENSE'].includes(item.type) &&
                      a.section !== 'OCI' && (
                        <Select
                          label={'Category ' + a.account}
                          value={a.category}
                          choices={options([
                            'OPERATING',
                            'INVESTING',
                            'FINANCING',
                            'INCOME_TAX',
                            'DISCONTINUED',
                          ])}
                          change={(s) =>
                            modify(a.account, {
                              category: s as AccountMapping['category'],
                            })
                          }
                        />
                      )}
                  </TableCell>
                  <TableCell className="min-w-44 px-3 py-2">
                    <Select
                      label={'Tax ' + a.account}
                      value={a.tax}
                      choices={options(TAX_CLASSES)}
                      change={(s) =>
                        modify(a.account, { tax: s as AccountMapping['tax'] })
                      }
                    />
                  </TableCell>
                  <TableCell className="min-w-44 px-3 py-2">
                    <Select
                      label={'Supporting report ' + a.account}
                      value={a.supporting ?? ''}
                      choices={options(['receivables', 'payables', 'assets'])}
                      empty="None"
                      change={(s) =>
                        modify(a.account, {
                          supporting:
                            (s as AccountMapping['supporting']) || undefined,
                        })
                      }
                    />
                  </TableCell>
                  <TableCell className="min-w-44 px-3 py-2">
                    <label className="flex gap-2 pt-2">
                      <Checkbox
                        className="finance-choice-control"
                        checked={!!a.intercompany}
                        onCheckedChange={(checked) =>
                          modify(a.account, { intercompany: checked === true })
                        }
                      />
                      Reciprocal account {a.account}
                    </label>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Memo
        label="Required disclosure titles, one per line"
        value={requiredNotes}
        change={setRequiredNotes}
      />
      <div className="flex justify-end">
        <Button
          disabled={!basis || !effective || !accounts.length}
          onClick={() =>
            void save('mappings', {
              basis,
              effective,
              accounts,
              requiredNotes: requiredNotes
                .split(/\r?\n/)
                .map((v) => v.trim())
                .filter(Boolean),
            })
          }
        >
          Submit mapping for approval
        </Button>
      </div>
    </Panel>
  );
}
export function PrepareForm({
  w,
  save,
  load,
}: {
  w: ReportingWorkspace;
  save: Save;
  load: LoadVersion;
}) {
  const [from, setFrom] = useState(''),
    [to, setTo] = useState(''),
    [months, setMonths] = useState('1'),
    [comparisonId, setComparison] = useState(''),
    [scheduleId, setScheduleId] = useState(''),
    [positionComparisonId, setPosition] = useState(''),
    [reason, setReason] = useState(''),
    [notes, setNotes] = useState<ReportNote[]>([]),
    [flows, setFlows] = useState<NonNullable<PeriodRequest['flows']>>([]),
    [copy, setCopy] = useState('');
  const [presentation, setPresentation] = useState<PresentationRates>({
      currency: '',
      openingRate: '',
      closingRate: '',
      averageRate: '',
      equityRate: '',
      rateEvidence: '',
    }),
    [history, setHistory] = useState(''),
    [supportRates, setSupportRates] = useState('');
  const approved = versions(
    w.documents.filter(
      (v) =>
        v.kind === 'PACK' &&
        v.state === 'APPROVED' &&
        (!from || v.ends! < from),
    ),
  );
  return (
    <Panel title="Prepare financial statements">
      <Select
        label="Scheduled period inputs"
        value={scheduleId}
        change={setScheduleId}
        empty="Prepare a statement now"
        choices={w.schedules
          .filter((s) => s.active && s.auto_prepare && s.source_kind === 'PACK')
          .map((s) => ({
            value: s.id,
            label: s.frequency + ' · ' + s.currency + ' · ' + s.section,
          }))}
      />
      <Select
        label="Revise an existing pack"
        value={copy}
        choices={versions(w.documents.filter((v) => v.kind === 'PACK'))}
        change={async (id) => {
          setCopy(id);
          if (id) {
            const d = await load<{ input: PeriodRequest }>(id);
            if (d) {
              const p = d.payload.input as PeriodRequest;
              setFrom(p.from);
              setTo(p.to);
              setMonths('');
              setReason(p.comparisonReason ?? '');
              setComparison(p.comparisonId ?? '');
              setPosition(p.positionComparisonId ?? '');
              setNotes(p.notes);
              setPresentation(
                p.presentation ?? {
                  currency: '',
                  openingRate: '',
                  closingRate: '',
                  averageRate: '',
                  equityRate: '',
                  rateEvidence: '',
                },
              );
              setHistory(
                Object.entries(p.presentation?.historicalRates ?? {})
                  .map((r) => r.join('='))
                  .join('\n'),
              );
              setSupportRates(
                Object.entries(p.presentation?.supportingRates ?? {})
                  .map((r) => r.join('='))
                  .join('\n'),
              );
              setFlows(p.flows ?? []);
            }
          }
        }}
      />
      <Grid>
        <Select
          label="Reporting period"
          value={months}
          choices={[
            { value: '1', label: 'Monthly' },
            { value: '3', label: 'Quarterly' },
            { value: '12', label: 'Annual' },
          ]}
          empty="Custom dates"
          change={(v) => {
            setMonths(v);
            if (v && from) setTo(periodEnding(from, Number(v)));
          }}
        />
        <Input
          label="Period starts"
          type="date"
          value={from}
          change={(v) => {
            setFrom(v);
            if (months) setTo(periodEnding(v, Number(months)));
          }}
        />
        <Input
          label="Period ends (inclusive)"
          type="date"
          value={to}
          change={setTo}
        />
        <Select
          label="Comparative period"
          value={comparisonId}
          change={setComparison}
          choices={approved}
          empty="First period or unavailable"
        />
        <Select
          label="Financial position comparative"
          value={positionComparisonId}
          change={setPosition}
          choices={approved}
          empty="Use the same comparative"
        />
        <Input
          label={
            comparisonId
              ? 'Comparative or restatement explanation'
              : 'Reason comparative is unavailable'
          }
          value={reason}
          change={setReason}
        />
      </Grid>
      <Select
        label="Presentation currency"
        empty={w.currency + ' · Functional currency'}
        value={presentation.currency}
        choices={options(
          (w.presentationCurrencies ?? []).filter((c) => c !== w.currency),
        )}
        change={(currency) => setPresentation({ ...presentation, currency })}
      />
      {presentation.currency && (
        <Grid>
          {(
            [
              'openingRate',
              'closingRate',
              'averageRate',
              'equityRate',
              'rateEvidence',
            ] as const
          ).map((k, i) => (
            <Input
              key={k}
              label={
                [
                  'Opening rate',
                  'Closing rate',
                  'Period average rate',
                  'Historical equity rate',
                  'Exchange rate evidence',
                ][i]
              }
              value={presentation[k]}
              change={(v) => setPresentation({ ...presentation, [k]: v })}
            />
          ))}
          <Memo
            label="Equity account = historical rate, one per line"
            value={history}
            change={setHistory}
          />
          <Memo
            label="Supporting currency = closing rate in book currency, one per line"
            value={supportRates}
            change={setSupportRates}
          />
        </Grid>
      )}
      <DisclosureFields w={w} notes={notes} setNotes={setNotes} />
      {flows.map((f, i) => (
        <fieldset className="finance-form-item grid gap-3" key={i}>
          <legend>Cash classification {i + 1}</legend>
          <Grid>
            {(
              [
                'journal',
                'operating',
                'investing',
                'financing',
                'exchange',
                'reason',
              ] as const
            ).map((k) => (
              <Input
                key={k}
                label={k === 'journal' ? 'Journal ID' : k}
                value={f[k]}
                change={(v) =>
                  setFlows(
                    flows.map((x, j) => (j === i ? { ...x, [k]: v } : x)),
                  )
                }
              />
            ))}
          </Grid>
          <Button
            variant="outline"
            onClick={() => setFlows(flows.filter((_, j) => j !== i))}
          >
            Remove classification
          </Button>
        </fieldset>
      ))}
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          onClick={() =>
            setFlows([
              ...flows,
              {
                journal: '',
                operating: '0',
                investing: '0',
                financing: '0',
                exchange: '0',
                reason: '',
              },
            ])
          }
        >
          Classify a mixed cash journal
        </Button>
        <Button
          disabled={!from || !to || (!comparisonId && !reason.trim())}
          onClick={() =>
            void save(
              scheduleId ? 'schedules/' + scheduleId + '/inputs' : 'statements',
              {
                from,
                to,
                comparisonId,
                positionComparisonId,
                comparisonReason: reason,
                notes,
                flows,
                ...(presentation.currency
                  ? {
                      presentation: {
                        ...presentation,
                        supportingRates: Object.fromEntries(
                          supportRates
                            .split(/\r?\n/)
                            .filter((l) => l.trim())
                            .map((l) => l.split('=').map((v) => v.trim())),
                        ),
                        historicalRates: Object.fromEntries(
                          history
                            .split(/\r?\n/)
                            .filter((l) => l.trim())
                            .map((l) => l.split('=').map((v) => v.trim())),
                        ),
                      },
                    }
                  : {}),
              },
            )
          }
        >
          {scheduleId
            ? 'Submit period inputs for review'
            : 'Generate statement pack'}
        </Button>
      </div>
    </Panel>
  );
}
