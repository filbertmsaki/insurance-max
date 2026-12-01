import { financialApprovalActions } from './source-approvals';
import { DateTime } from 'luxon';
import type { EntityManager } from 'typeorm';
import {
  BUDGET_CATEGORIES,
  type BudgetInputLine,
  type PlanKind,
} from '@insurance-max/contracts';
import {
  bookChart,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import { documentDimensionFields } from '../foundation/finance-setup/finance-operating-dimensions';
import {
  amount,
  bad,
  bands,
  conflict,
  day,
  id,
  label,
  Money,
  options,
  sum,
} from './planning-controls';
import {
  balances,
  selectBudgetLines,
  cycleAt,
  monthSlot,
  reserve,
  synchronizeCommitments,
  carryNewRequest,
  type BudgetLine,
  type Cycle,
} from './budget-ledger';

export interface PlanDocument {
  id: string;
  book_id: string;
  kind: PlanKind;
  title: string;
  day: string;
  currency: string;
  amount: string;
  branch: string | null;
  maker: string;
  maker_user: string;
  body: Record<string, any>;
  state: string;
  digest: string;
}
export async function getCycle(
  m: EntityManager,
  book: string,
  value: unknown,
): Promise<Cycle> {
  const [c] = await m.query(
    'SELECT *,starts::text,ends::text FROM finance_budget_cycles WHERE book_id=$1 AND id=$2',
    [book, id(value)],
  );
  if (!c) bad('Choose an approved budget calendar in this book.');
  return c;
}
async function getLine(
  m: EntityManager,
  book: string,
  value: unknown,
): Promise<BudgetLine> {
  const [l] = await m.query(
    selectBudgetLines + ' WHERE book_id=$1 AND id=$2 FOR UPDATE',
    [book, id(value)],
  );
  if (!l) bad('Choose an approved allocation in this book.');
  return l;
}
export function monthly(
  values: unknown,
  scale: number,
  signed = false,
): string[] {
  if (!Array.isArray(values) || values.length !== 12)
    bad('Enter twelve monthly amounts.');
  return values.map((v) => amount(v, scale, signed));
}
async function validateLines(
  m: EntityManager,
  b: ActivePostingBook,
  rows: unknown,
  scale: number,
): Promise<BudgetInputLine[]> {
  if (!Array.isArray(rows) || !rows.length || rows.length > 250)
    bad('Enter between one and 250 budget lines.');
  const chart = await bookChart(m, b),
    fields = await documentDimensionFields(m, b.company_id, b.book_id);
  return rows.map((r) => {
    const category = options(r?.category, BUDGET_CATEGORIES),
      account = chart.accounts.find((a) => a.code === r.account && a.posting);
    if (
      !account ||
      account.type !==
        { CAPITAL: 'ASSET', OPERATING: 'EXPENSE', REVENUE: 'INCOME' }[category]
    )
      bad('Choose a posting account matching the budget type.');
    if (
      !r.dimensions ||
      typeof r.dimensions !== 'object' ||
      Array.isArray(r.dimensions)
    )
      bad('Select budget dimensions.');
    const dimensions: Record<string, string> = {};
    for (const [key, val] of Object.entries(r.dimensions)) {
      if (
        !['DEPARTMENT', 'BRANCH', 'PRODUCT', 'COST_CENTRE'].includes(key) ||
        !fields
          .find((f) => f.code === key)
          ?.options?.some((o: { value: string }) => o.value === val)
      )
        bad('Choose an approved ' + key + ' dimension.');
      dimensions[key] = String(val);
    }
    return {
      label: label(r.label, 'budget line'),
      account: account.code,
      category,
      dimensions,
      months: monthly(r.months, scale),
    };
  });
}
export async function normalizePlan(
  m: EntityManager,
  b: ActivePostingBook,
  kind: PlanKind,
  raw: any,
  date: string,
  currency: string,
) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    bad('Enter document details.');
  const functional = b.context.functionalCurrency,
    scale = b.context.currencyScales[currency];
  if (
    scale === undefined ||
    (!['MATRIX', 'MANDATE'].includes(kind) && currency !== functional)
  )
    bad('Select the functional currency for planning.');
  let body: Record<string, any>,
    total = '0';
  if (kind === 'MATRIX') {
    const action = options(raw.action, financialApprovalActions);
    body = {
      action,
      bands: bands(raw.bands, scale),
      until: raw.until ? day(raw.until) : null,
    };
    if (body.until && body.until < date)
      bad('The expiry precedes the effective date.');
  } else if (kind === 'SCHEDULE') {
    const owner = id(raw.owner),
      purpose = options(raw.purpose, ['ACCESS_REVIEW', 'ANOMALY']),
      interval = Number(raw.interval);
    if (!Number.isInteger(interval) || interval < 1 || interval > 366)
      bad('Choose a review interval of 1 to 366 days.');
    const [member] = await m.query(
      "SELECT user_id FROM company_users WHERE company_id=$1 AND user_id=$2 AND status='active'",
      [b.company_id, owner],
    );
    if (!member) bad('Choose an active compliance owner.');
    body = { owner, purpose, interval, enabled: raw.enabled !== false };
  } else if (kind === 'MANDATE') {
    const user = id(raw.user),
      role = label(raw.role, 'finance mandate role', 80);
    const [holder] = await m.query(
      'SELECT subject_id,natural_person_id FROM finance_foundation_identity_bindings WHERE book_id=$1 AND source_company_id=$2 AND source_user_id=$3 AND revoked_at IS NULL AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())',
      [b.book_id, b.company_id, user],
    );
    if (!holder)
      bad('Select a user with a current finance identity in this book.');
    total = amount(raw.maximum, scale);
    if (new Money(total).lte(0) || !raw.until || day(raw.until) < date)
      bad('Enter a positive mandate limit and expiry.');
    body = {
      user,
      subject: holder.subject_id,
      person: holder.natural_person_id,
      role,
      maximum: total,
      until: raw.until,
      capability: raw.capability
        ? options(raw.capability, ['REVIEW', 'PREPARE', 'ACCEPT'])
        : null,
      reference: label(raw.reference, 'authority reference', 200),
    };
  } else if (kind === 'OBLIGATION') {
    const code = label(raw.code, 'return code', 80),
      accounts = raw.accounts,
      chart = await bookChart(m, b);
    if (
      !/^[A-Z0-9_]+$/.test(code) ||
      !Array.isArray(accounts) ||
      !accounts.length ||
      new Set(accounts).size !== accounts.length ||
      accounts.some(
        (a) => !chart.accounts.some((x) => x.code === a && x.posting),
      )
    )
      bad('Choose a unique return code and mapped posting accounts.');
    const dueMode = options(raw.dueMode ?? 'DAY_OF_MONTH_AFTER_PERIOD', [
      'DAY_OF_MONTH_AFTER_PERIOD',
      'PERIOD_END_OFFSET',
    ]);
    const dueDay = Number(raw.dueDay ?? 1),
      monthsAfter = Number(raw.monthsAfter ?? 1);
    const offsetValue = Number(raw.offsetValue ?? 1);
    if (
      dueMode === 'PERIOD_END_OFFSET' &&
      (!Number.isInteger(offsetValue) || offsetValue < 0 || offsetValue > 3660)
    )
      bad('Choose a valid filing offset in days.');
    const dates = raw.nonWorkingDates ?? [];
    if (!Array.isArray(dates) || dates.length > 2000)
      bad('Enter valid non-working dates.');
    const nonWorkingDates = [...new Set(dates.map(day))].sort();
    if (
      !Number.isInteger(dueDay) ||
      dueDay < 1 ||
      dueDay > 31 ||
      !Number.isInteger(monthsAfter) ||
      monthsAfter < 0 ||
      monthsAfter > 24
    )
      bad('Enter a valid due date rule.');
    body = {
      code,
      accounts,
      side: options(raw.side, ['DEBIT', 'CREDIT']),
      frequency: options(raw.frequency, [
        'DAILY',
        'WEEKLY',
        'MONTHLY',
        'QUARTERLY',
        'SEMI_ANNUAL',
        'ANNUAL',
        'AD_HOC',
        'EVENT_DRIVEN',
      ]),
      authorityCode: label(
        raw.authorityCode ?? 'TIRA',
        'regulator code',
        50,
      ).toUpperCase(),
      effective: date,
      dueDay,
      monthsAfter,
      dueMode,
      nonWorkingDates,
      ...(dueMode === 'PERIOD_END_OFFSET'
        ? {
            offsetUnit: options(raw.offsetUnit ?? 'WORKING_DAYS', [
              'WORKING_DAYS',
              'CALENDAR_DAYS',
            ]),
            offsetValue,
          }
        : {}),
      source: label(raw.source, 'regulatory reference', 500),
    };
    if (!/^[A-Z0-9_]+$/.test(body.authorityCode))
      bad(
        'Enter a regulatory authority code using letters, numbers or underscores.',
      );
    if (body.authorityCode !== 'TIRA') {
      body.authorityName = label(raw.authorityName, 'regulator name', 200);
      body.authorityType = options(raw.authorityType, [
        'INSURANCE_REGULATOR',
        'TAX_AUTHORITY',
        'FINANCIAL_INTELLIGENCE',
        'DATA_PROTECTION',
        'OTHER',
      ]);
      body.jurisdiction = label(raw.jurisdiction, 'jurisdiction', 20);
    }
    if (['AD_HOC', 'EVENT_DRIVEN'].includes(body.frequency)) {
      body.periodStart = day(raw.periodStart);
      body.periodEnd = day(raw.periodEnd);
      if (body.periodStart < date || body.periodEnd < body.periodStart)
        bad(
          'Choose an event reporting period beginning on or after the effective date.',
        );
    }
  } else if (kind === 'RETENTION' || kind === 'HOLD') {
    const resource = options(raw.resource, [
      'documents',
      'regulatory_returns',
      'regulatory_return_submissions',
    ]);
    if (kind === 'HOLD') {
      body = {
        resource,
        record: id(raw.record),
        operation: options(raw.operation, ['PLACE', 'RELEASE']),
        reason: label(raw.reason, 'hold reason', 1200),
      };
    } else {
      const days = Number(raw.days);
      if (!Number.isInteger(days) || days < 1 || days > 36525)
        bad('Enter a positive retention period in days.');
      const triggers: Record<string, string[]> = {
        documents: ['created_at', 'updated_at'],
        regulatory_returns: ['created_at', 'submitted_at', 'approved_at'],
        regulatory_return_submissions: ['submitted_at', 'acknowledged_at'],
      };
      body = {
        resource,
        days,
        trigger: options(raw.trigger, triggers[resource]),
        action: options(raw.action, ['RETAIN', 'ARCHIVE', 'DELETE']),
        basis: label(raw.basis, 'retention authority or policy', 600),
      };
    }
  } else if (kind === 'TYPE') {
    const code = label(raw.code, 'budget type code', 40).toUpperCase();
    if (!/^[A-Z0-9_]+$/.test(code))
      bad('Use a budget type code with letters, digits or underscores.');
    body = {
      code,
      description: label(raw.description, 'budget type description', 500),
      category: options(raw.category, BUDGET_CATEGORIES),
    };
  } else if (kind === 'CYCLE' || kind === 'CONTROL') {
    if (kind === 'CYCLE' && !date.endsWith('-01'))
      bad('Start the financial year on the first day of a month.');
    const warning = Number(raw.warning),
      critical = Number(raw.critical);
    if (
      !Number.isInteger(warning) ||
      !Number.isInteger(critical) ||
      warning <= 0 ||
      critical <= warning ||
      critical > 100
    )
      bad('Enter increasing warning and critical percentages up to 100.');
    body = {
      warning,
      critical,
      control: options(raw.control, ['MONITOR', 'ANNUAL', 'MONTHLY']),
      coverage: options(raw.coverage, ['SELECTED', 'COMPANY']),
    };
    if (kind === 'CONTROL') {
      const c = await getCycle(m, b.book_id, raw.cycle);
      body.cycle = c.id;
      body.previous = {
        control: c.control,
        coverage: c.coverage,
        warning: c.warning,
        critical: c.critical,
      };
      body.reason = label(
        raw.reason,
        'cutover or control change justification',
        1000,
      );
    }
  } else if (kind === 'BUDGET' || kind === 'TEMPLATE') {
    let source = raw.lines;
    let typeId = raw.typeId;
    if (raw.template) {
      const [t] = await m.query(
        "SELECT body FROM finance_plan_documents WHERE id=$1 AND book_id=$2 AND kind='TEMPLATE' AND state='APPROVED'",
        [id(raw.template), b.book_id],
      );
      if (!t) bad('Choose an approved template.');
      source = source ?? t.body.lines;
      typeId ??= t.body.typeId;
    }
    const lines = await validateLines(m, b, source, scale);
    body = { lines, template: raw.template ?? null };
    if (typeId) {
      const [type] = await m.query(
        "SELECT id,body FROM finance_plan_documents WHERE id=$1 AND book_id=$2 AND kind='TYPE' AND state='APPROVED'",
        [id(typeId), b.book_id],
      );
      if (!type || lines.some((l) => l.category !== type.body.category))
        bad('Choose an approved type matching the budget lines.');
      body.typeId = type.id;
    }
    if (kind === 'BUDGET')
      body.cycle = (await getCycle(m, b.book_id, raw.cycle)).id;
    total = sum(lines.flatMap((l) => l.months)).toFixed();
  } else if (kind === 'TRANSFER' || kind === 'REVISION') {
    const from = await getLine(m, b.book_id, raw.line),
      values = monthly(raw.months, scale, kind === 'REVISION');
    body = {
      line: from.id,
      version: Number(raw.version),
      months: values,
      reason: label(raw.reason, 'change reason', 1200),
    };
    if (!Number.isInteger(body.version) || body.version < 1)
      bad('Select the current allocation version.');
    if (kind === 'TRANSFER') {
      const to = await getLine(m, b.book_id, raw.to);
      if (
        to.cycle !== from.cycle ||
        to.id === from.id ||
        to.category !== from.category
      )
        bad(
          'Transfer between two allocations of the same year and budget type.',
        );
      body.to = to.id;
      body.toVersion = Number(raw.toVersion);
    }
    total = sum(values.map((n) => new Money(n).abs().toFixed())).toFixed();
    if (new Money(total).isZero()) bad('Enter a nonzero change.');
  } else if (kind === 'REQUEST' || kind === 'OVERRIDE') {
    const l = await getLine(m, b.book_id, raw.line),
      c = await getCycle(m, b.book_id, l.cycle);
    if (date < c.starts || date > c.ends || l.category === 'REVENUE')
      bad('Choose a spending allocation for the request date.');
    total = amount(raw.amount, scale);
    if (new Money(total).lte(0)) bad('Enter a positive request amount.');
    body = {
      line: l.id,
      amount: total,
      reason: label(raw.reason, 'business reason', 1200),
    };
    if (kind === 'OVERRIDE') {
      body.source = id(raw.source);
      const [source] = await m.query(
        `SELECT id FROM finance_plan_documents WHERE book_id=$1 AND id=$2 AND kind='REQUEST' AND state IN('DRAFT','PENDING') AND body->>'line'=$3
        UNION ALL SELECT id FROM finance_ap_records ap WHERE book_id=$1 AND id=$2 AND state IN('PENDING','APPROVED') AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals j WHERE j.candidate_id=ap.candidate_id AND j.mode='LIVE')
        UNION ALL SELECT id FROM finance_journal_candidates c WHERE book_id=$1 AND id=$2 AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals j WHERE j.candidate_id=c.id AND j.mode='LIVE') LIMIT 1`,
        [b.book_id, body.source, l.id],
      );
      if (!source)
        bad('Select an open source document in this book for this override.');
    }
  } else {
    const c = await getCycle(m, b.book_id, raw.cycle);
    const horizon = Number(raw.horizon ?? 12);
    if (
      !Number.isInteger(horizon) ||
      horizon < 1 ||
      horizon > 36 ||
      date < c.starts ||
      date > c.ends
    )
      bad(
        'Choose a forecast date inside the base calendar and 1 to 36 months.',
      );
    const rates: Record<string, string> = {};
    for (const category of BUDGET_CATEGORIES)
      rates[category] = amount(raw.rates?.[category] ?? '1', 6);
    const drivers: Record<string, Record<string, string>> = {};
    if (raw.drivers) {
      if (
        typeof raw.drivers !== 'object' ||
        Array.isArray(raw.drivers) ||
        Object.keys(raw.drivers).length > 36
      )
        bad('Enter monthly forecast multipliers.');
      for (const [month, entries] of Object.entries(raw.drivers)) {
        if (
          !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
          !entries ||
          typeof entries !== 'object' ||
          Array.isArray(entries)
        )
          bad('Enter a valid forecast month.');
        drivers[month] = {};
        for (const [k, v] of Object.entries(entries))
          drivers[month][options(k, BUDGET_CATEGORIES)] = amount(v, 6);
      }
    }
    body = {
      cycle: c.id,
      horizon,
      rates,
      drivers,
      assumptions: label(raw.assumptions, 'forecast assumptions', 1600),
      scenario:
        kind === 'SCENARIO'
          ? options(raw.scenario, ['BASE', 'UPSIDE', 'DOWNSIDE'])
          : 'BASE',
    };
  }
  return { body, total };
}

type Dimensions = Record<string, string>;
type MissingScope = Record<string, string[]>;

// Split only dimensions narrowed by replacement lines. Unmentioned values share the same remaining rules.
function missingScopes(
  scope: Dimensions,
  replacements: Dimensions[],
  choices: Map<string, string[]>,
): MissingScope[] {
  if (!replacements.length)
    return [
      Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, [v]])),
    ];
  if (replacements.some((row) => Object.keys(row).every((k) => k in scope)))
    return [];
  const key = Object.keys(replacements[0]).find((k) => !(k in scope))!;
  const specified = new Set(
    replacements.map((row) => row[key]).filter((v) => v !== undefined),
  );
  const remaining = (choices.get(key) ?? ['']).filter((v) => !specified.has(v));
  const groups = [...specified].sort().map((v) => [v]);
  if (remaining.length) groups.push(remaining);
  return groups.flatMap((values) => {
    const value = values[0];
    const matches = replacements.filter(
      (r) => r[key] === undefined || r[key] === value,
    );
    return missingScopes({ ...scope, [key]: value }, matches, choices).map(
      (gap) => ({ ...gap, [key]: values }),
    );
  });
}
export async function forecast(
  m: EntityManager,
  b: ActivePostingBook,
  doc: Pick<PlanDocument, 'body' | 'day'>,
  scale: number,
  anchor = doc.day,
) {
  const book = b.book_id;
  const c = await getCycle(m, book, doc.body.cycle),
    first = DateTime.fromISO(anchor).startOf('month');
  const lines: BudgetLine[] = await m.query(
    selectBudgetLines + ' WHERE cycle=$1 ORDER BY account,label,id',
    [c.id],
  );
  if (!lines.length)
    conflict('Allocate a budget before generating its forecast.');
  let choices: Map<string, string[]> | undefined;
  const result: {
    month: string;
    account: string;
    line: string;
    dimensions: Dimensions;
    basis: string;
    amount: string | null;
    missingScopes?: MissingScope[];
    priorAllocation?: string;
  }[] = [];
  for (let i = 0; i < doc.body.horizon; i++) {
    const month = first.plus({ months: i }),
      start = month.toISODate()!,
      end = month.endOf('month').toISODate()!;
    const [p] = await m.query(
      `SELECT NOT EXISTS(SELECT 1 FROM generate_series($2::date,$3::date,'1 day') d WHERE NOT EXISTS
      (SELECT 1 FROM finance_foundation_periods WHERE book_id=$1 AND mode='LIVE' AND period_kind='REGULAR' AND state='CLOSED' AND starts_on<=d AND ends_before>d)) closed`,
      [book, start, end],
    );
    const next = await cycleAt(m, book, start);
    const nextYear = next?.id !== c.id;
    const approved: BudgetLine[] = !next
      ? []
      : nextYear
        ? await m.query(
            selectBudgetLines + ' WHERE cycle=$1 ORDER BY account,label,id',
            [next.id],
          )
        : lines;
    for (const l of nextYear ? [...approved, ...lines] : lines) {
      const carried = nextYear && l.cycle === c.id;
      const index =
        ((monthSlot(carried || !next ? c.starts : next.starts, start) % 12) +
          12) %
        12;
      const row = {
        month: start,
        account: l.account,
        line: l.label,
        dimensions: l.dimensions,
      };
      const replacements = carried
        ? approved
            .filter(
              (r) =>
                r.account === l.account &&
                Object.entries(r.dimensions).every(
                  ([key, val]) =>
                    !(key in l.dimensions) || l.dimensions[key] === val,
                ),
            )
            .map((r) => r.dimensions)
        : [];
      if (
        replacements.some((r) => Object.keys(r).every((k) => k in l.dimensions))
      )
        continue;
      if (p.closed) {
        const [a] = await m.query(
          `SELECT coalesce(sum(e.functional_debit-e.functional_credit),0)::text net FROM finance_foundation_lines e JOIN finance_foundation_journals j ON j.id=e.journal_id
          WHERE j.book_id=$1 AND j.mode='LIVE' AND j.accounting_date BETWEEN $2 AND $3 AND e.account_code=$4 AND e.dimensions @> $5::jsonb
          AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements($6::jsonb) AS r(dims) WHERE e.dimensions @> r.dims)`,
          [
            book,
            start,
            end,
            l.account,
            JSON.stringify(l.dimensions),
            JSON.stringify(replacements),
          ],
        );
        const net = new Money(a.net).times(l.category === 'REVENUE' ? -1 : 1);
        if (!replacements.length || !net.isZero())
          result.push({
            ...row,
            line: replacements.length
              ? l.label + ' (outside new allocations)'
              : l.label,
            basis: 'ACTUAL',
            amount: net.toFixed(),
          });
      } else if (replacements.length) {
        if (!choices) {
          const fields = await documentDimensionFields(m, b.company_id, book);
          choices = new Map(
            fields.map(
              (f: {
                code: string;
                required: boolean;
                options?: { value: string }[];
              }) => {
                const values = (f.options ?? []).map((o) => o.value);
                if (!values.length || (!f.required && f.code !== 'BRANCH'))
                  values.push('');
                return [f.code, values];
              },
            ),
          );
        }
        const missing = missingScopes(l.dimensions, replacements, choices);
        if (missing.length)
          result.push({
            ...row,
            basis: 'AWAITING_PLAN',
            amount: null,
            priorAllocation: new Money(l.allocation[index]).toFixed(),
            missingScopes: missing,
          });
      } else {
        const factor =
          doc.body.drivers?.[start.slice(0, 7)]?.[l.category] ??
          doc.body.rates[l.category];
        result.push({
          ...row,
          basis: carried ? 'PRIOR_BUDGET' : 'FORECAST',
          amount: new Money(l.allocation[index])
            .times(factor)
            .toDecimalPlaces(scale)
            .toFixed(),
        });
      }
    }
  }
  return result;
}
export async function activateBudget(
  m: EntityManager,
  b: ActivePostingBook,
  d: PlanDocument,
) {
  const v = d.body,
    book = b.book_id;
  if (d.kind === 'SCHEDULE') {
    await m.query(
      `INSERT INTO finance_assurance_schedules(book_id,purpose,document,next_run) VALUES($1,$2,$3,$4)
      ON CONFLICT(book_id,purpose) DO UPDATE SET document=excluded.document,next_run=excluded.next_run,last_error=null`,
      [book, v.purpose, d.id, d.day],
    );
  } else if (d.kind === 'MANDATE') {
    const [binding] = await m.query(
      'SELECT id FROM finance_foundation_identity_bindings WHERE book_id=$1 AND source_company_id=$2 AND source_user_id=$3 AND subject_id=$4 AND natural_person_id=$5 AND revoked_at IS NULL AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now())',
      [book, b.company_id, v.user, v.subject, v.person],
    );
    if (!binding) conflict('The finance identity changed before approval.');
    if (v.capability) {
      const [existing] = await m.query(
        'SELECT id FROM finance_foundation_authorities WHERE book_id=$1 AND subject_id=$2 AND capability=$3 AND revoked_at IS NULL AND (valid_to IS NULL OR valid_to>=$4::date)',
        [book, v.subject, v.capability, d.day],
      );
      if (!existing)
        await m.query(
          `INSERT INTO finance_foundation_authorities(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,company_role,capability,authority_reference,limits,valid_from,valid_to)
        VALUES($1,$2,$3,$4,$5,'FINANCE_OPERATOR',$6,$7,$8,$9::date::timestamp AT TIME ZONE $11,($10::date+1)::timestamp AT TIME ZONE $11)`,
          [
            b.tenant_id,
            b.legal_entity_id,
            book,
            v.subject,
            v.person,
            v.capability,
            v.reference,
            v.capability === 'ACCEPT' ? { [d.currency]: v.maximum } : {},
            d.day,
            v.until,
            b.timezone,
          ],
        );
    }
    if (v.capability === 'PREPARE') {
      const [permission] = await m.query(
        "SELECT id FROM finance_journal_candidate_authorities WHERE book_id=$1 AND subject_id=$2 AND natural_person_id=$3 AND permission='PREPARE_CANDIDATE' AND state='ENABLED' AND revoked_at IS NULL AND (valid_to IS NULL OR valid_to>=$4::date)",
        [book, v.subject, v.person, d.day],
      );
      if (!permission)
        await m.query(
          `INSERT INTO finance_journal_candidate_authorities(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,permission,state,authority_reference,valid_from,valid_to)
        VALUES($1,$2,$3,$4,$5,'PREPARE_CANDIDATE','ENABLED',$6,$7::date::timestamp AT TIME ZONE $9,($8::date+1)::timestamp AT TIME ZONE $9)`,
          [
            b.tenant_id,
            b.legal_entity_id,
            book,
            v.subject,
            v.person,
            v.reference,
            d.day,
            v.until,
            b.timezone,
          ],
        );
    }
    const [future] = await m.query(
      "SELECT 1 FROM finance_approval_mandates WHERE book_id=$1 AND subject_id=$2 AND role_code=$3 AND currency=$4 AND delegated_from_id IS NULL AND state='ENABLED' AND revoked_at IS NULL AND (valid_from AT TIME ZONE $6)::date>$5",
      [book, v.subject, v.role, d.currency, d.day, b.timezone],
    );
    if (future)
      conflict(
        'Review the later scheduled appointment before superseding this mandate.',
      );
    await m.query(
      `WITH earlier AS (SELECT id FROM finance_approval_mandates WHERE book_id=$1 AND subject_id=$2 AND role_code=$3 AND currency=$4 AND delegated_from_id IS NULL AND state='ENABLED' AND revoked_at IS NULL),
      cutoff AS (SELECT greatest(now(),$5::date::timestamp AT TIME ZONE $6) t)
      UPDATE finance_approval_mandates a SET valid_to=CASE WHEN valid_from<t THEN t ELSE valid_to END,
        state=CASE WHEN valid_from>=t THEN 'REVOKED' ELSE state END,revoked_at=CASE WHEN valid_from>=t THEN now() ELSE revoked_at END
      FROM cutoff WHERE (a.id IN (SELECT id FROM earlier) OR a.delegated_from_id IN (SELECT id FROM earlier))
        AND (a.valid_to IS NULL OR a.valid_to>t) AND a.revoked_at IS NULL`,
      [book, v.subject, v.role, d.currency, d.day, b.timezone],
    );
    const [old] = await m.query(
      'SELECT coalesce(max(version),0) version FROM finance_approval_mandates WHERE book_id=$1 AND subject_id=$2 AND role_code=$3 AND currency=$4',
      [book, v.subject, v.role, d.currency],
    );
    await m.query(
      `INSERT INTO finance_approval_mandates(tenant_id,legal_entity_id,book_id,subject_id,natural_person_id,role_code,currency,max_amount,version,authority_reference,state,valid_from,valid_to)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'ENABLED',$11::date::timestamp AT TIME ZONE $13,($12::date+1)::timestamp AT TIME ZONE $13)`,
      [
        b.tenant_id,
        b.legal_entity_id,
        book,
        v.subject,
        v.person,
        v.role,
        d.currency,
        v.maximum,
        old.version + 1,
        v.reference,
        d.day,
        v.until,
        b.timezone,
      ],
    );
  } else if (d.kind === 'TYPE') {
    const [previous] = await m.query(
      "SELECT id FROM finance_plan_documents WHERE book_id=$1 AND kind='TYPE' AND state='APPROVED' AND body->>'code'=$2",
      [book, v.code],
    );
    if (previous) conflict('The budget type code is already in use.');
  } else if (d.kind === 'CYCLE') {
    const end = DateTime.fromISO(d.day)
      .plus({ years: 1 })
      .minus({ days: 1 })
      .toISODate()!;
    const [clash] = await m.query(
      'SELECT 1 FROM finance_budget_cycles WHERE book_id=$1 AND starts<=$3 AND ends>=$2',
      [book, d.day, end],
    );
    if (clash) conflict('An approved budget year already covers this period.');
    await m.query(
      'INSERT INTO finance_budget_cycles(id,book_id,starts,ends,currency,warning,critical,control,coverage) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
      [
        d.id,
        book,
        d.day,
        end,
        d.currency,
        v.warning,
        v.critical,
        v.control,
        v.coverage,
      ],
    );
    await synchronizeCommitments(m, b, await getCycle(m, book, d.id));
  } else if (d.kind === 'CONTROL') {
    const c = await getCycle(m, book, v.cycle);
    if (
      Object.entries(v.previous).some(
        ([k, value]) => c[k as keyof Cycle] !== value,
      )
    )
      conflict(
        'The budget control policy changed. Review the current settings.',
      );
    const lines: BudgetLine[] = await m.query(
      selectBudgetLines + ' WHERE cycle=$1',
      [c.id],
    );
    if (v.control !== 'MONITOR' && !lines.length)
      conflict('Approve allocations before enabling spending blocks.');
    await synchronizeCommitments(
      m,
      b,
      c,
      v.coverage === 'COMPANY' && v.control !== 'MONITOR',
    );
    if (v.control !== 'MONITOR')
      for (const l of lines.filter((l) => l.category !== 'REVENUE')) {
        const months =
          v.control === 'ANNUAL'
            ? [undefined]
            : Array.from({ length: 12 }, (_, i) => i);
        for (const i of months)
          if (new Money((await balances(m, l, c, i)).available).isNegative())
            conflict(
              'Resolve the opening shortfall for ' +
                l.label +
                ' before enabling blocking.',
            );
      }
    await m.query(
      'UPDATE finance_budget_cycles SET control=$2,coverage=$3,warning=$4,critical=$5 WHERE id=$1',
      [c.id, v.control, v.coverage, v.warning, v.critical],
    );
  } else if (d.kind === 'BUDGET') {
    const c = await getCycle(m, book, v.cycle);
    for (const l of v.lines as BudgetInputLine[]) {
      const [overlap] = await m.query(
        `SELECT 1 FROM finance_budget_lines b WHERE b.cycle=$1 AND account=$2 AND NOT EXISTS
        (SELECT 1 FROM jsonb_each_text(b.dimensions) dim WHERE $3::jsonb ? dim.key AND ($3::jsonb->>dim.key)<>dim.value)`,
        [c.id, l.account, JSON.stringify(l.dimensions)],
      );
      if (overlap)
        conflict(
          'Overlapping dimensions on ' +
            l.account +
            ' would count the same journal twice.',
        );
      await m.query(
        'INSERT INTO finance_budget_lines(book_id,cycle,source,label,category,account,dimensions,original,allocation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$8)',
        [
          book,
          c.id,
          d.id,
          l.label,
          l.category,
          l.account,
          l.dimensions,
          l.months,
        ],
      );
    }
    await synchronizeCommitments(m, b, c);
  } else if (d.kind === 'TRANSFER' || d.kind === 'REVISION') {
    const l = await getLine(m, book, v.line);
    if (l.revision !== v.version)
      conflict('The allocation changed. Prepare a new version.');
    async function update(line: BudgetLine, sign: number) {
      const c = await getCycle(m, book, line.cycle);
      const allocation = line.allocation.map((n, i) =>
        new Money(n).plus(new Money(v.months[i]).times(sign)).toFixed(),
      );
      if (allocation.some((n) => new Money(n).lt(0)))
        conflict('The change exceeds the allocation.');
      await m.query(
        'UPDATE finance_budget_lines SET allocation=$2,revision=revision+1 WHERE id=$1',
        [line.id, allocation],
      );
      if (line.category === 'REVENUE' || c.control === 'MONITOR') return;
      for (const i of c.control === 'ANNUAL'
        ? [undefined]
        : allocation.map((_, i) => i)) {
        const reduction =
          i === undefined
            ? sum(allocation).lt(sum(line.allocation))
            : new Money(allocation[i]).lt(line.allocation[i]);
        if (
          reduction &&
          new Money(
            (await balances(m, { ...line, allocation }, c, i)).available,
          ).lt(0)
        )
          conflict(
            'A reduction would leave existing expenditure or commitments unfunded.',
          );
      }
    }
    await update(l, d.kind === 'TRANSFER' ? -1 : 1);
    if (v.to) {
      const to = await getLine(m, book, v.to);
      if (to.revision !== v.toVersion)
        conflict('The receiving allocation changed.');
      await update(to, 1);
    }
  } else if (d.kind === 'REQUEST') {
    const l = await getLine(m, book, v.line),
      c = await getCycle(m, book, l.cycle);
    await reserve(
      m,
      c,
      l,
      d.id,
      'REQUEST',
      d.day,
      '1',
      v.amount,
      d.currency,
      b.context.currencyScales[d.currency],
      '1',
    );
    await carryNewRequest(m, c, d.id, d.day);
  } else if (d.kind === 'OVERRIDE') {
    const [approved] = await m.query(
      'INSERT INTO finance_budget_overrides(document,book_id,source,line_id,amount) VALUES($1,$2,$3,$4,$5) ON CONFLICT(book_id,source,line_id) DO NOTHING RETURNING document',
      [d.id, book, v.source, v.line, v.amount],
    );
    if (!approved)
      conflict(
        'An override is already approved for this transaction and allocation.',
      );
  }
}
