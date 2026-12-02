import { SUBLEDGERS } from '@insurance-max/contracts';
import type { FinanceLedgerFoundationService } from '../accounting/general-ledger/finance-ledger-foundation.service';
import {
  bookChart,
  usesInsuranceMeasurement,
} from '../accounting/general-ledger/finance-book-request';
import {
  certifiedOpening,
  nextDate,
} from '../accounting/general-ledger/finance-gl-balances';
import { dueDate } from '../accounting/general-ledger/finance-gl-program';
import {
  assetRegister,
  classValuations,
  nextDepreciation,
} from '../assets/fixed-assets/fixed-asset-reports';
import { controlReport } from '../receivables/customer-accounts/customer-account-reports';
import { tieOut } from '../payables/trade-payables/trade-payables-reports';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import {
  Money,
  choice,
  date,
  list,
  mapping,
  no,
  one,
  result,
  stale,
  uid,
  word,
  type Work,
  type Fields,
} from './cycle-types';
import { reconciliationSummary } from '../cash-bank/cash-bank-statements';

type CheckWork = Pick<Work, 'm' | 'a' | 'b' | 'f'>;
async function closingTrialBalance(
  w: CheckWork,
  ledger: FinanceLedgerFoundationService,
  asOf: string,
) {
  const opening = await certifiedOpening(w.m, w.b.book_id, asOf);
  return ledger.trialBalance(
    w.a,
    { legalEntityId: w.b.legal_entity_id, bookId: w.b.book_id },
    {
      mode: 'LIVE',
      openingId: opening.id,
      openingHash: opening.subject_hash,
      from: opening.payload.date,
      // The ledger's upper bound is exclusive. Include journals dated on the final day.
      to: nextDate(asOf),
      includeJournals: false,
    },
    w.m,
  );
}

export async function period(w: CheckWork) {
  return one(
    w,
    "SELECT id,revision,state,period_code,starts_on::text start,(ends_before-1)::text finish FROM finance_foundation_periods WHERE id=$1 AND book_id=$2 AND mode='LIVE' AND period_kind='REGULAR' FOR SHARE",
    [uid(w.f.period, 'financial period'), w.b.book_id],
    'regular period',
  );
}
export async function inspectPeriod(
  w: CheckWork,
  ledger: FinanceLedgerFoundationService,
  section?: string,
) {
  const p = await period(w),
    { b, m } = w,
    book = b.book_id,
    end = p.finish;
  const checks: {
    area: string;
    name: string;
    issues: string[];
    evidence: unknown;
  }[] = [];
  const collect = async (
    area: string,
    name: string,
    fn: () => Promise<{ issues: string[]; evidence: unknown }>,
  ) => {
    if (section && section !== area) return;
    try {
      checks.push({ area, name, ...(await fn()) });
    } catch (e) {
      if (!(e instanceof Error) || !('getStatus' in e)) throw e;
      checks.push({ area, name, issues: [e.message], evidence: null });
    }
  };
  await collect('CASH', 'Bank statements and cash offices', async () => {
    const rows = await m.query(
      `SELECT a.id,a.code,a.kind,s.id statement,s.summary,s.ends::text ending,
      EXISTS(SELECT 1 FROM finance_cb_shifts t WHERE t.account_id=a.id AND t.day<=$2 AND t.close_id IS NULL) open_shift
      FROM finance_cb_accounts a LEFT JOIN LATERAL(SELECT s.* FROM finance_cb_statements s WHERE s.account_id=a.id AND s.ends=$2 AND s.withdrawn_id IS NULL AND s.signoff_id IS NOT NULL LIMIT 1)s ON true
      WHERE a.book_id=$1 AND a.starts<=$2 AND a.active ORDER BY a.code`,
      [book, end],
    );
    for (const row of rows) {
      if (row.statement) {
        const current = await reconciliationSummary(w, row.statement, true);
        row.stale = [
          'ledger',
          'deposits',
          'outstanding',
          'adjusted',
          'difference',
          'unmatched',
        ].some(
          (key) => !new Money(current[key] ?? 0).eq(row.summary?.[key] ?? 0),
        );
      }
    }
    return {
      issues: rows
        .filter(
          (r: Fields) =>
            r.open_shift ||
            r.stale ||
            (r.kind !== 'TILL' &&
              (!r.statement ||
                !new Money(r.summary?.difference ?? 1).isZero())),
        )
        .map(
          (r: Fields) =>
            r.code +
            ' needs a current signed bank reconciliation or cashier close.',
        ),
      evidence: rows,
    };
  });
  await collect(
    'RECEIVABLES',
    'Customer balances to general ledger',
    async () => {
      const currencies = await m.query(
        `SELECT j.transaction_currency currency FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE j.book_id=$1 AND j.mode='LIVE' AND j.accounting_date<=$3 AND EXISTS (SELECT 1 FROM finance_ar_documents d WHERE d.book_id=$1 AND d.kind='POLICY' AND d.state='APPROVED') UNION SELECT currency FROM finance_ar_documents WHERE book_id=$1 AND effective_date<=$3 UNION SELECT currency FROM invoices WHERE company_id=$2 AND issued_at::date<=$3 AND status NOT IN ('DRAFT','VOIDED') ORDER BY 1`,
        [book, b.company_id, end],
      );
      const results: Fields[] = [];
      for (const { currency } of currencies)
        results.push({
          currency,
          ...(await controlReport(m, b, currency, end)),
        });
      return {
        issues: results
          .filter((x) => x.status !== 'MATCHED')
          .map((x) => x.currency + ' receivables: ' + x.status),
        evidence: results,
      };
    },
  );
  await collect('PAYABLES', 'Supplier control accounts', async () => {
    const rows = await tieOut(m, book, end);
    return {
      issues: rows
        .filter(
          (r: Fields) =>
            r.unresolvedConversion || !new Money(r.difference).isZero(),
        )
        .map((r: Fields) => 'Review supplier control ' + r.account + '.'),
      evidence: rows,
    };
  });
  await collect(
    'ASSETS',
    'Depreciation and asset-class valuations',
    async () => {
      const assets = await assetRegister(m, book, end),
        values = await classValuations(m, book, end);
      const due = assets.flatMap((x) => {
        const n = nextDepreciation(
          x,
          b.context.currencyScales[b.context.functionalCurrency],
        );
        return n && n.date <= end ? [n] : [];
      });
      return {
        issues: [
          ...due.map((x) => x.code + ' has depreciation due on ' + x.date),
          ...values
            .filter((x: Fields) => ['PARTIAL', 'IN_REVIEW'].includes(x.state))
            .map((x: Fields) => x.reference + ' is incomplete.'),
        ],
        evidence: {
          due,
          valuations: values.map((x: Fields) => [
            x.run_id,
            x.state,
            x.posted,
            x.total,
          ]),
        },
      };
    },
  );
  await collect(
    'INSURANCE',
    'Expected insurance measurement groups',
    async () => {
      const plans = await m.query(
        "SELECT id,data FROM finance_cycle_documents WHERE book_id=$1 AND kind='MEASUREMENT_PLAN' AND state='APPROVED' AND day<=$2 AND (data->>'end')::date BETWEEN $3 AND $2 ORDER BY id",
        [book, end, p.start],
      );
      const issues: string[] = [],
        evidence: unknown[] = [];
      if (usesInsuranceMeasurement(b) && !plans.length)
        issues.push(
          'Approve the actuarial run and expected group/component population for this period.',
        );
      for (const plan of plans)
        for (const x of plan.data.components) {
          const [row] = await m.query(
            `SELECT t.id,t.subject_hash,jsonb_array_length(t.payload->'lines')=0 zero,j.id journal FROM finance_gl_insurance_measurements t
        LEFT JOIN finance_operating_postings o ON o.book_id=t.book_id AND o.source_id=t.id AND o.source_type='IFRS17_MEASUREMENT'
        LEFT JOIN finance_foundation_journals j ON j.candidate_id=o.candidate_id AND j.mode='LIVE' AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE')
        WHERE t.book_id=$1 AND t.run_reference=$2 AND t.group_reference=$3 AND t.component=$4 AND t.currency=(SELECT currency FROM finance_cycle_documents WHERE id=$5) AND (t.payload->>'date')::date BETWEEN $6 AND $7`,
            [book, plan.data.run, x.group, x.component, plan.id, p.start, end],
          );
          if (!row || (!row.zero && !row.journal))
            issues.push(
              [plan.data.run, x.group, x.component].join(' / ') +
                ' needs an accepted movement.',
            );
          evidence.push(row ?? null);
        }
      return { issues, evidence };
    },
  );
  await collect('TAX', 'Tax returns and pending fiscal documents', async () => {
    const rows = await m.query(
      `SELECT d.id,d.reference,d.kind,d.state,a.state fiscal FROM finance_cycle_documents d LEFT JOIN finance_fiscal_deliveries a ON a.id=d.id
      WHERE d.book_id=$1 AND d.day BETWEEN $2 AND $3 AND ((d.kind='FISCAL_DOCUMENT' AND d.state NOT IN ('WITHDRAWN','REJECTED') AND (a.state IS DISTINCT FROM 'ACCEPTED' OR a.mode='SANDBOX' AND $4::boolean)) OR (d.kind IN ('TAX_ASSESS','TAX_RETURN','TAX_PAYMENT') AND (d.state IN ('PENDING','AWAITING_GL') OR d.financial AND d.state='APPROVED'))) ORDER BY d.id`,
      [
        book,
        p.start,
        end,
        process.env.NODE_ENV === 'production' ||
          process.env.APP_ENV === 'production',
      ],
    );
    return {
      issues: rows.map((x: Fields) => x.reference + ' is outstanding.'),
      evidence: rows,
    };
  });
  await collect(
    'GL',
    'Trial balance, schedules and pending journals',
    async () => {
      const tb = await closingTrialBalance(w, ledger, end);
      const pending = await m.query(
        `SELECT p.candidate_id FROM finance_operating_postings p JOIN LATERAL(SELECT state FROM finance_approval_requests WHERE candidate_id=p.candidate_id ORDER BY expires_at DESC,id DESC LIMIT 1) r ON true
      WHERE p.book_id=$1 AND (p.snapshot->>'transactionDate')::date<=$2 AND r.state<>'REJECTED_INACTIVE' AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals j WHERE j.candidate_id=p.candidate_id AND j.mode='LIVE') ORDER BY 1`,
        [book, end],
      );
      const issues = pending.map(
        (x: Fields) => 'Pending GL journal ' + x.candidate_id,
      );
      const programs = await m.query(
        `SELECT DISTINCT ON (p.code) p.* FROM finance_gl_programs p JOIN finance_gl_decisions d ON d.program_id=p.id AND d.action='APPROVE'
      WHERE book_id=$1 AND p.kind IN ('ACCRUAL','PREPAYMENT','REVALUATION') AND (definition->>'start')::date<=$2 AND (definition->>'end')::date>=$3
      AND NOT EXISTS(SELECT 1 FROM finance_gl_decisions stop WHERE stop.program_id=p.id AND stop.action='PAUSE') ORDER BY p.code,p.revision DESC`,
        [book, end, p.start],
      );
      for (const prog of programs) {
        const activity = await m.query(
          `SELECT o.snapshot,EXISTS(SELECT 1 FROM finance_foundation_journals r WHERE r.reversal_of=j.id AND r.mode='LIVE' AND r.accounting_date<=$3) reversed FROM finance_operating_postings o JOIN finance_foundation_journals j ON j.candidate_id=o.candidate_id AND j.mode='LIVE' WHERE o.book_id=$1 AND o.source_type='GL_VOUCHER' AND o.snapshot->>'programCode'=$2 AND j.accounting_date<=$3`,
          [book, prog.code, end],
        );
        const active = activity.filter((x: Fields) => !x.reversed);
        if (prog.kind === 'PREPAYMENT') {
          if (!active.some((x: Fields) => x.snapshot.stage === 'INITIAL'))
            issues.push(prog.code + ' prepayment recognition outstanding.');
          for (let i = 0; i < prog.definition.count; i++) {
            const due = dueDate(prog.definition.firstDue, i);
            if (due > end) break;
            if (
              !active.some(
                (x: Fields) => x.snapshot.occurrence === due.slice(0, 7),
              )
            )
              issues.push(prog.code + ' amortization due ' + due);
          }
        }
        if (
          prog.kind === 'ACCRUAL' &&
          !active.some((x: Fields) => x.snapshot.stage === 'INITIAL')
        )
          issues.push(prog.code + ' accrual recognition outstanding.');
        if (prog.kind === 'ACCRUAL' && prog.definition.end <= end) {
          const remaining = active.reduce(
            (sum: InstanceType<typeof Money>, x: Fields) =>
              x.snapshot.stage === 'INITIAL'
                ? sum.plus(x.snapshot.amount)
                : x.snapshot.stage === 'SETTLE'
                  ? sum.minus(x.snapshot.amount)
                  : sum,
            new Money(0),
          );
          if (!remaining.isZero())
            issues.push(
              prog.code +
                ' has an outstanding accrual of ' +
                remaining.toFixed() +
                ' at the end of its schedule.',
            );
        }
        if (
          prog.kind === 'REVALUATION' &&
          !active.some((x: Fields) => x.snapshot.transactionDate === end)
        ) {
          const [zero] = await m.query(
            'SELECT id FROM finance_gl_zero_revaluations WHERE book_id=$1 AND program_id=$2 AND as_of=$3',
            [book, prog.id, end],
          );
          if (!zero) issues.push(prog.code + ' FX valuation outstanding.');
        }
      }
      return {
        issues,
        evidence: {
          trialBalance: tb.evidenceHash,
          journals: tb.journalCount,
          debits: tb.totalDebit,
          credits: tb.totalCredit,
          pending,
          programs: programs.map((x: Fields) => x.id),
        },
      };
    },
  );
  return { period: p, checks, issues: checks.flatMap((x) => x.issues) };
}
export async function closePlan(
  w: Work,
  ledger: FinanceLedgerFoundationService,
) {
  const { v, f, b, m } = w,
    p = await period(w),
    k = v.kind;
  const base = { period: p.id, revision: p.revision };
  if (k === 'CALENDAR') {
    const deadline = date(f.deadline);
    if (deadline < p.finish) no('Choose a deadline on or after period end.');
    const owner = await one(
      w,
      "SELECT user_id FROM company_users WHERE company_id=$1 AND user_id=$2 AND status='active'",
      [b.company_id, uid(f.owner, 'close owner')],
      'active close owner',
    );
    const [approved] = await m.query(
      `SELECT cal.subject#>>'{input,answers,fiscalYearEnd}' cutoff FROM finance_operating_setups s JOIN finance_setup_versions setup ON setup.id=s.setup_id JOIN finance_setup_versions cal ON cal.book_id=s.book_id AND cal.step='G04-04' AND setup.subject#>'{input,dependencies}' @> jsonb_build_array(jsonb_build_object('id',cal.id::text)) WHERE s.book_id=$1 AND s.withdrawn_at IS NULL`,
      [b.book_id],
    );
    if (!approved?.cutoff)
      stale(
        'Approve the fiscal year calendar in finance setup before scheduling the close.',
      );
    return result({
      ...base,
      owner: owner.user_id,
      deadline,
      yearEnd: p.finish.slice(5) === approved.cutoff,
      sourceKey: p.id + '/' + p.revision,
    });
  }
  if (k === 'REOPEN') {
    if (p.state !== 'CLOSED') stale('Only a closed period can reopen.');
    const [later] = await m.query(
      "SELECT period_code FROM finance_foundation_periods WHERE book_id=$1 AND mode='LIVE' AND period_kind='REGULAR' AND state='CLOSED' AND starts_on>$2 ORDER BY starts_on DESC LIMIT 1",
      [b.book_id, p.finish],
    );
    if (later)
      stale('Reopen later closed period ' + later.period_code + ' first.');
    return result({
      ...base,
      reason: word(f.reason, 'reopening reason', 1000),
      sourceKey: p.id + '/' + p.revision,
    });
  }
  if (p.state !== 'OPEN') stale('Select an open period.');
  if (k === 'UNFREEZE') {
    const lock = await one(
      w,
      "SELECT id,data FROM finance_cycle_documents WHERE book_id=$1 AND id=$2 AND kind='SUBLEDGER' AND state='APPROVED' AND data->>'period'=$3 AND (data->>'revision')::int=$4",
      [b.book_id, uid(f.origin, 'subledger close'), p.id, p.revision],
      'subledger close in the current period revision',
    );
    return result({
      ...base,
      origin: lock.id,
      area: lock.data.area,
      reason: word(f.reason, 'reopening reason', 1000),
      sourceKey: lock.id,
    });
  }
  const [cal] = await m.query(
    "SELECT id,data FROM finance_cycle_documents WHERE book_id=$1 AND kind='CALENDAR' AND state='APPROVED' AND data->>'period'=$2 AND (data->>'revision')::int=$3",
    [b.book_id, p.id, p.revision],
  );
  if (!cal) stale('Schedule and approve the close for this period revision.');
  const [clock] = await m.query(
    'SELECT (statement_timestamp() AT TIME ZONE $1)::date::text today',
    [b.timezone],
  );
  if (p.finish > clock.today)
    stale('Wait until the last accounting day of the period.');
  if (k === 'SUBLEDGER') {
    const area = choice(f.area, SUBLEDGERS, 'subledger');
    const report = await inspectPeriod(w, ledger, area);
    if (report.issues.length) stale(report.issues.join(' '));
    const [thaw] = await m.query(
      "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND kind='UNFREEZE' AND state='APPROVED' AND data->>'period'=$2 AND (data->>'revision')::int=$3 AND data->>'area'=$4 ORDER BY decided_at DESC LIMIT 1",
      [b.book_id, p.id, p.revision, area],
    );
    return result({
      ...base,
      area,
      checks: report.checks,
      sourceKey: [p.id, p.revision, area, thaw?.id ?? 'initial'].join('/'),
    });
  }
  if (k === 'YEAR_END') {
    if (
      !cal.data.yearEnd ||
      v.day !== p.finish ||
      v.currency !== b.context.functionalCurrency
    )
      no('Select the fiscal year-end date and functional currency.');
    const [prior] = await m.query(
      "SELECT p.period_code FROM finance_foundation_periods p WHERE p.book_id=$1 AND p.mode='LIVE' AND p.period_kind='REGULAR' AND p.ends_before<=$2 AND p.ends_before>($3::date+1)-interval '1 year' AND (p.state='OPEN' OR NOT EXISTS(SELECT 1 FROM finance_close_decisions d WHERE d.period_id=p.id AND d.target='CLOSED' AND d.revision=p.revision-1)) ORDER BY p.starts_on LIMIT 1",
      [b.book_id, p.start, p.finish],
    );
    if (prior)
      stale(
        'Certify earlier accounting period ' +
          prior.period_code +
          ' before year-end.',
      );
    const roles = await mapping(w),
      chart = await bookChart(m, b);
    const tb = await closingTrialBalance(w, ledger, p.finish);
    const lines: import('../accounting/general-ledger/finance-gl-program').VoucherLine[] =
      [];
    let transfer = new Money(0);
    for (const row of tb.rows) {
      const a = chart.accounts.find((x) => x.code === row.accountCode),
        value = new Money(row.closing);
      if (!a || !['INCOME', 'EXPENSE'].includes(a.type) || value.isZero())
        continue;
      const role = chart.roles.find((r) => r.accountCode === a.code);
      if (!role) no('Map a closing role for ' + a.code + '.');
      transfer = transfer.plus(value);
      lines.push({
        role: role!.code,
        debit: value.lt(0) ? value.neg().toFixed() : '0',
        credit: value.gt(0) ? value.toFixed() : '0',
        dimensions: v.dimensions,
      });
    }
    if (!transfer.isZero())
      lines.push({
        role: roles.retained,
        debit: transfer.gt(0) ? transfer.toFixed() : '0',
        credit: transfer.lt(0) ? transfer.neg().toFixed() : '0',
        dimensions: v.dimensions,
      });
    return result(
      {
        ...base,
        sourceKey: p.id + '/' + p.revision,
        baseline: tb.evidenceHash,
        transfer: transfer.neg().toFixed(),
        next: nextDate(p.finish),
      },
      transfer.abs(),
      lines,
    );
  }
  if (k !== 'CLOSE') no('Unsupported close operation.');
  const report = await inspectPeriod(w, ledger);
  if (report.issues.length) stale(report.issues.join(' '));
  const locks = await m.query(
    "SELECT id,data->>'area' area,data->'checks' checks FROM finance_cycle_documents lock WHERE book_id=$1 AND kind='SUBLEDGER' AND state='APPROVED' AND data->>'period'=$2 AND (data->>'revision')::int=$3 AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents u WHERE u.book_id=lock.book_id AND u.kind='UNFREEZE' AND u.state='APPROVED' AND u.data->>'origin'=lock.id::text) ORDER BY id",
    [b.book_id, p.id, p.revision],
  );
  const missing = SUBLEDGERS.filter(
    (x) => !locks.some((l: Fields) => l.area === x),
  );
  if (missing.length)
    stale('Close these subledgers: ' + missing.join(', ') + '.');
  for (const lock of locks) {
    const current = report.checks.filter((c) => c.area === lock.area);
    if (hash(JSON.parse(JSON.stringify(current))) !== hash(lock.checks))
      stale(
        'Reopen and certify ' +
          lock.area +
          ' again. Its closing evidence has changed.',
      );
  }
  if (cal.data.yearEnd) {
    const [y] = await m.query(
      "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND kind='YEAR_END' AND (state='POSTED' OR state='APPROVED' AND NOT financial) AND data->>'period'=$2 AND (data->>'revision')::int=$3",
      [b.book_id, p.id, p.revision],
    );
    if (!y)
      stale('Complete the retained earnings transfer before year-end close.');
    const chart = await bookChart(m, b);
    const tb = await closingTrialBalance(w, ledger, p.finish);
    if (
      tb.rows.some(
        (row) =>
          chart.accounts.some(
            (a) =>
              a.code === row.accountCode &&
              ['INCOME', 'EXPENSE'].includes(a.type),
          ) && !new Money(row.closing).isZero(),
      )
    )
      stale(
        'Profit or loss contains activity after the retained earnings transfer.',
      );
  }
  return result({
    ...base,
    checks: report.checks,
    locks,
    yearEnd: cal.data.yearEnd,
    sourceKey: p.id + '/' + p.revision,
  });
}
export async function applyFence(
  w: Work,
  ledger: FinanceLedgerFoundationService,
  data: Fields,
) {
  const scope = { legalEntityId: w.b.legal_entity_id, bookId: w.b.book_id },
    target = w.v.kind === 'REOPEN' ? 'OPEN' : 'CLOSED',
    digest = hash(data);
  await w.m.query(
    'INSERT INTO finance_close_decisions(id,book_id,period_id,revision,target,evidence,evidence_hash) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [w.id, w.b.book_id, data.period, data.revision, target, data, digest],
  );
  await w.m.query("SELECT set_config('insurance_max.close_decision',$1,true)", [
    w.id,
  ]);
  await ledger.fencePeriod(
    w.a,
    scope,
    data.period,
    data.revision,
    target,
    digest,
    w.v.reference,
    w.m,
  );
  if (target === 'CLOSED' && data.yearEnd) {
    const p = await period(w);
    const tb = await closingTrialBalance(w, ledger, p.finish);
    for (const row of tb.rows)
      await w.m.query(
        'INSERT INTO finance_cycle_year_balances(close_id,book_id,starts,account_code,balance) VALUES($1,$2,$3,$4,$5)',
        [w.id, w.b.book_id, nextDate(p.finish), row.accountCode, row.closing],
      );
  }
}
