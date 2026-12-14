import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Evidence,
  Grid,
  Input,
  Select,
  Panel,
} from '../financial-reporting/report-fields';
import {
  caseKind,
  choices,
  dateToday,
  titleOf,
  type Save,
  type Workspace,
} from './model';
export function AssuranceRegister({
  w,
  view,
  save,
  prepare,
  review,
  initialCase,
}: {
  w: Workspace;
  view: string;
  save: Save;
  prepare: boolean;
  review: boolean;
  initialCase?: string;
}) {
  const [params] = useSearchParams();
  const [kind, setKind] = useState(caseKind[view] ?? 'EXCEPTION'),
    [selected, setSelected] = useState(
      initialCase ?? params.get('record') ?? '',
    ),
    [owner, setOwner] = useState(w.userId),
    [values, setValues] = useState<Record<string, string>>({
      due: dateToday(),
      through: dateToday(),
    }),
    [evidence, setEvidence] = useState(''),
    [grant, setGrant] = useState(''),
    [disposition, setDisposition] = useState('RETAIN');
  const update = (key: string, val: string) =>
      setValues((raw) => ({ ...raw, [key]: val })),
    field = (key: string, label: string, type = 'text') => (
      <Input
        label={label}
        type={type}
        value={values[key] ?? ''}
        change={(v) => update(key, v)}
      />
    );
  const types = view === 'risks' ? ['RISK', 'CONTROL'] : [caseKind[view]],
    all = w.cases ?? [],
    rows = all.filter((c) => types.includes(c.kind)),
    c = rows.find((c) => c.id === selected);
  const people = (w.members ?? []).map((p) => ({
      value: p.id,
      label: p.email,
    })),
    parents: Record<string, string[]> = {
      CONTROL: ['RISK'],
      FINDING: [
        'INTERNAL_AUDIT',
        'EXTERNAL_AUDIT',
        'CONTROL',
        'EXCEPTION',
        'ANOMALY',
      ],
      ACTION: ['FINDING', 'EXCEPTION', 'ANOMALY', 'CONTROL'],
    };
  const proof = w.evidence?.find((e) => e.id === evidence),
    payload = {
      reason: values.reason,
      evidence: proof && {
        id: proof.id,
        documentId: proof.documentId,
        hash: proof.hash,
      },
    };
  return (
    <>
      <Panel title={titleOf(view) + ' register'}>
        {view === 'anomalies' && prepare && !initialCase && (
          <Grid>
            {field('from', 'Review transactions from (optional)', 'date')}
            {field('through', 'Review transactions through', 'date')}
            <Button
              onClick={() =>
                save('monitor', {
                  through: values.through,
                  from: values.from || undefined,
                })
              }
            >
              Run financial monitoring
            </Button>
          </Grid>
        )}
        {rows.length ? (
          <div className="overflow-x-auto">
            <Table className="w-full text-left text-sm">
              <TableHeader>
                <TableRow>
                  {['Reference', 'Title', 'Owner', 'Due', 'Status'].map((h) => (
                    <TableHead key={h}>{h}</TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Button variant="link" onClick={() => setSelected(r.id)}>
                        {r.reference}
                      </Button>
                    </TableCell>
                    <TableCell>{r.title}</TableCell>
                    <TableCell>
                      {people.find((p) => p.value === r.owner_id)?.label ??
                        r.owner_id}
                    </TableCell>
                    <TableCell>{r.due}</TableCell>
                    <TableCell>{r.state}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        ) : (
          <p>No cases in this register.</p>
        )}
        {c && (
          <>
            <h3 className="font-medium">{c.title}</h3>
            <p>{c.details}</p>
            <p>Source {c.source_ref}</p>
            {review &&
              !initialCase &&
              c.state !== 'CLOSED' &&
              c.kind !== 'ACCESS_REVIEW' &&
              !c.branch_id &&
              !c.department_id && (
                <CaseScopeAssignment
                  key={c.id}
                  caseId={c.id}
                  dimensions={w.dimensions}
                  save={save}
                />
              )}
            {c.parent_id && (
              <p>Parent {all.find((r) => r.id === c.parent_id)?.reference}</p>
            )}
            {c.resolution && <p>Resolution {c.resolution}</p>}
            {c.kind === 'ACCESS_REVIEW' && (
              <>
                <Select
                  label="Mandate to review"
                  value={grant}
                  change={setGrant}
                  choices={(w.access ?? [])
                    .filter((i) => i.case_id === c.id && !i.decision)
                    .map((i) => ({
                      value: i.authority_id,
                      label: i.capability + ' / ' + i.subject_id,
                    }))}
                />
                {(w.access ?? [])
                  .filter((i) => i.case_id === c.id && i.decision)
                  .map((i) => (
                    <p key={i.authority_id}>
                      {i.capability} / {i.subject_id} / {i.decision}
                    </p>
                  ))}
              </>
            )}
            {c.state !== 'CLOSED' && (
              <Grid>
                {field('reason', 'Decision or retest evidence')}
                <Select
                  label="Supporting document version"
                  value={evidence}
                  change={setEvidence}
                  choices={(w.evidence ?? []).map((e) => ({
                    value: e.id,
                    label: e.name,
                  }))}
                />
              </Grid>
            )}
            {review &&
              c.kind === 'ACCESS_REVIEW' &&
              c.state === 'OPEN' &&
              grant && (
                <Grid>
                  <Select
                    label="Access decision"
                    value={disposition}
                    change={setDisposition}
                    choices={choices(['RETAIN', 'REVOKE'])}
                  />
                  <Button
                    onClick={() =>
                      save('cases/' + c.id + '/access', {
                        authority: grant,
                        reason: values.reason,
                        decision: disposition,
                      })
                    }
                  >
                    Record access decision
                  </Button>
                </Grid>
              )}
            {prepare && c.state === 'OPEN' && c.owner_id === w.userId && (
              <Button
                onClick={() => save('cases/' + c.id + '/resolve', payload)}
              >
                Submit resolution for retest
              </Button>
            )}
            {review &&
              c.state === 'IN_REVIEW' &&
              c.owner_id !== w.userId &&
              c.maker !== w.actor && (
                <div className="flex gap-2">
                  <Button
                    onClick={() => save('cases/' + c.id + '/verify', payload)}
                  >
                    Verify and close
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() =>
                      save('cases/' + c.id + '/verify', {
                        ...payload,
                        reopen: true,
                      })
                    }
                  >
                    Return to owner
                  </Button>
                </div>
              )}
            <details>
              <summary>Decision history</summary>
              <Evidence data={w.events?.filter((e) => e.source === c.id)} />
            </details>
          </>
        )}
      </Panel>
      {prepare && !initialCase && (
        <Panel title="Open case">
          <Grid>
            {types.length > 1 && (
              <Select
                label="Case type"
                value={kind}
                change={setKind}
                choices={choices(types)}
              />
            )}
            {field('reference', 'Case reference')}
            {field('title', 'Title')}
            {field('source', 'Transaction, risk or engagement reference')}
            {field('details', 'Scope or details')}
            {field('due', 'Due date', 'date')}
            {kind !== 'ACCESS_REVIEW' &&
              w.dimensions
                .filter((d) => ['BRANCH', 'DEPARTMENT'].includes(d.code))
                .map((d) => (
                  <Select
                    key={d.code}
                    label={'Case ' + d.code.toLowerCase()}
                    empty="Company-wide"
                    value={values[d.code.toLowerCase()] ?? ''}
                    change={(v) => update(d.code.toLowerCase(), v)}
                    choices={d.options ?? []}
                  />
                ))}
            <Select
              label="Owner"
              value={owner}
              change={setOwner}
              choices={people}
            />
            {kind === 'EXTERNAL_AUDIT' && (
              <Select
                label="External audit reader"
                value={values.auditor ?? ''}
                change={(v) => update('auditor', v)}
                choices={people.filter((p) => p.value !== owner)}
              />
            )}
            {parents[kind] && (
              <Select
                label="Parent record"
                value={values.parent ?? ''}
                change={(v) => update('parent', v)}
                choices={all
                  .filter(
                    (p) =>
                      parents[kind].includes(p.kind) && p.state !== 'CLOSED',
                  )
                  .map((p) => ({
                    value: p.id,
                    label: p.reference + ' / ' + p.title,
                  }))}
              />
            )}
          </Grid>
          <div>
            <Button
              disabled={!values.reference || !values.title}
              onClick={async () => {
                if (
                  await save('cases', {
                    ...values,
                    parent: values.parent || null,
                    kind,
                    owner,
                  })
                )
                  setValues({ due: dateToday(), through: dateToday() });
              }}
            >
              Open case
            </Button>
          </div>
        </Panel>
      )}
    </>
  );
}

function CaseScopeAssignment({
  caseId,
  dimensions,
  save,
}: {
  caseId: string;
  dimensions: Workspace['dimensions'];
  save: Save;
}) {
  const [branch, setBranch] = useState('');
  const [department, setDepartment] = useState('');
  const [reason, setReason] = useState('');
  return (
    <details>
      <summary>Assign this case to a branch or department</summary>
      <Grid>
        <Select
          label="Assigned branch"
          value={branch}
          change={setBranch}
          empty="All branches"
          choices={dimensions.find((d) => d.code === 'BRANCH')?.options ?? []}
        />
        <Select
          label="Assigned department"
          value={department}
          change={setDepartment}
          empty="All departments"
          choices={
            dimensions.find((d) => d.code === 'DEPARTMENT')?.options ?? []
          }
        />
        <Input
          label="Scope assignment reason"
          value={reason}
          change={setReason}
        />
        <Button
          disabled={(!branch && !department) || !reason.trim()}
          onClick={() =>
            save('cases/' + caseId + '/assign-scope', {
              branch: branch || undefined,
              department: department || undefined,
              reason,
            })
          }
        >
          Assign case scope
        </Button>
      </Grid>
    </details>
  );
}
