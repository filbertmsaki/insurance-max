// Read-only ledger cutover inventory for the authorized database connection.
const { Client } = require('pg');
const gl = [
  'MANUAL',
  'RECURRING',
  'ACCRUAL',
  'ACCRUAL_SETTLEMENT',
  'PREPAYMENT',
  'PREPAYMENT_RELEASE',
  'INTERBRANCH',
  'ALLOCATION',
  'REVALUATION',
];
const native = {
  INVOICE: ['INVOICE_ISSUED', 'ORDINARY'],
  RECEIPT: ['RECEIPT_POSTED', 'CASH'],
  INVOICE_WRITE_OFF: ['INVOICE_WRITTEN_OFF', 'ORDINARY'],
  REFUND: ['REFUND_PAID', 'CASH'],
  COMMISSION_ACCRUAL: ['COMMISSION_ACCRUED', 'ORDINARY'],
  COMMISSION_PAYMENT: ['COMMISSION_PAYMENT_PAID', 'CASH'],
  CLAIM_DISBURSEMENT: ['CLAIM_DISBURSEMENT_PAID', 'CASH'],
  CLAIM_RECOVERY_RECEIPT: ['RECOVERY_RECEIPT_RECORDED', 'CASH'],
  REINSURANCE_SETTLEMENT: ['REINSURANCE_SETTLEMENT_PAID', 'CASH'],
};

async function productionPreflight(client, company, schema, requireFiscal) {
  const blockers = [...company.required];
  const result = {
    companyId: company.id,
    company: company.name,
    bookId: company.bookId ?? null,
    releaseId: company.releaseId ?? null,
    statementMapping: null,
    fiscal: null,
    measurement: null,
    blockers,
  };
  if (
    !schema.effective_book ||
    !schema.journal_archive ||
    !schema.journal_source_trace
  )
    blockers.push(
      'Apply the accounting settings and journal history migrations.',
    );
  if (!company.bookId || !schema.effective_book) return result;

  const {
    rows: [settings],
  } = await client.query(
    `SELECT s.context->>'basis' AS basis,s.context->>'starterPackage' AS package,
      s.context->'allowedComponents' AS components,
      s.opening_date::text AS "openingDate",s.local_date::text AS "localDate",
      c.finance_primary_setup_id=s.id AS "assignedPrimary",s.ledger_enabled AS "ledgerEnabled",
      s.source_posting_enabled AS "sourcePostingEnabled",
      (SELECT p.starts_on::text FROM finance_foundation_periods p WHERE p.book_id=s.book_id
        AND p.mode='LIVE' AND p.period_kind='REGULAR' AND p.state='OPEN'
        AND p.starts_on<=s.local_date AND p.ends_before>s.local_date LIMIT 1) AS "periodStart",
      EXISTS(SELECT 1 FROM finance_draft_periods p WHERE p.book_id=s.book_id
        AND p.state='OPEN_FOR_VALIDATION' AND to_jsonb(p)->>'adjustment_period_id' IS NULL
        AND p.starts_on<=s.local_date AND p.ends_before>s.local_date) AS "candidatePeriod"
     FROM finance_effective_book_settings s JOIN companies c ON c.id=s.company_id
     WHERE s.company_id=$1 AND s.book_id=$2 AND s.release_id=$3 AND s.book_role='PRIMARY'
       AND c.status='active' AND c.deleted_at IS NULL`,
    [company.id, company.bookId, company.releaseId],
  );
  if (!settings) {
    blockers.push(
      'Restore a current primary finance book for the active company.',
    );
    return result;
  }
  if (!settings.assignedPrimary)
    blockers.push(
      'Link the active release to the company primary finance book.',
    );
  if (!settings.ledgerEnabled || !settings.sourcePostingEnabled)
    blockers.push(
      'Enable both the ledger and approved source posting for the active release.',
    );
  if (!settings.periodStart)
    blockers.push('Open the current regular accounting period.');
  else if (!settings.candidatePeriod)
    blockers.push('Open journal validation for the current accounting period.');
  if (!company.reviewedOpening?.sourceEvidenceHash)
    blockers.push(
      'Link the signed opening balances or zero-balance declaration.',
    );
  if (company.historicalJournalArchive?.readyToArchive)
    blockers.push(
      'Review and archive the remaining journals covered by the opening balances.',
    );
  if (settings.package === 'TZS_MANUAL_LEDGER_V1')
    blockers.push(
      'Approve the operating release for automated insurance, receivables and cash posting.',
    );
  else if (settings.periodStart) {
    if (schema.reporting) {
      const {
        rows: [mapping],
      } = await client.query(
        `SELECT id,subject_hash AS hash FROM finance_fr_documents
         WHERE book_id=$1 AND kind='MAPPING' AND state='APPROVED' AND starts<=$2::date
         ORDER BY starts DESC,version DESC LIMIT 1`,
        [company.bookId, settings.periodStart],
      );
      result.statementMapping = mapping ?? null;
    }
    if (!result.statementMapping)
      blockers.push(
        'Approve the statement mapping for the current accounting period.',
      );
  }

  const params = [
    company.id,
    company.bookId,
    settings.openingDate,
    settings.localDate,
  ];
  const fiscalChannel = schema.exchange
    ? (
        await client.query(
          `SELECT state FROM finance_exchange_channels WHERE company_id=$1 AND book_id=$2
      AND purpose='FISCAL' AND state IN ('ACTIVE','SUSPENDED')
      ORDER BY (state='ACTIVE') DESC,id LIMIT 1`,
          params.slice(0, 2),
        )
      ).rows[0]?.state
    : null;
  if (requireFiscal || fiscalChannel) {
    const {
      rows: [evidence],
    } = schema.fiscal
      ? await client.query(
          `SELECT count(*) FILTER(WHERE d.state='ACCEPTED' AND d.verification_code IS NOT NULL
        AND d.acknowledgement->>'channel'='PROVIDER'
        AND d.acknowledgement->>'id'=d.id::text
        AND d.acknowledgement->>'digest'=d.digest
        AND d.acknowledgement->>'code'=d.verification_code)::int AS accepted,
        count(*) FILTER(WHERE d.state='FAILED')::int AS failed
       FROM finance_fiscal_deliveries d JOIN finance_cycle_documents doc ON doc.id=d.id
       WHERE d.company_id=$1 AND doc.company_id=$1 AND doc.book_id=$2 AND d.mode='PROVIDER'
         AND doc.day BETWEEN $3::date AND $4::date`,
          params,
        )
      : { rows: [{ accepted: 0, failed: 0 }] };
    result.fiscal = evidence;
    if (fiscalChannel === 'SUSPENDED')
      blockers.push('Restore the approved fiscal provider connection.');
    if (!evidence.accepted)
      blockers.push(
        'Record a verified fiscal provider acknowledgement for this book after opening.',
      );
    if (evidence.failed)
      blockers.push('Resolve failed fiscal deliveries on the active book.');
  }
  const usesMeasurement =
    settings.basis === 'IFRS' &&
    (['INSURANCE_COMPANY', 'REINSURANCE_COMPANY'].includes(
      company.company_type,
    ) ||
      settings.components?.some(
        (rule) =>
          rule.origin === 'IFRS17_ENGINE' &&
          rule.sourceEventType === 'IFRS17_MEASUREMENT_APPROVED',
      ));
  if (usesMeasurement) {
    const {
      rows: [evidence],
    } = schema.measurement
      ? await client.query(
          `SELECT count(*)::int AS posted
       FROM finance_gl_insurance_measurements m
       JOIN finance_operating_postings p ON p.company_id=m.company_id AND p.book_id=m.book_id
         AND p.source_type='IFRS17_MEASUREMENT' AND p.source_id=m.id
       JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.book_id=m.book_id AND j.mode='LIVE'
       WHERE m.company_id=$1 AND m.book_id=$2 AND length(m.signature)>0 AND j.reversal_of IS NULL
         AND j.accounting_date BETWEEN $3::date AND $4::date
         AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals r WHERE r.reversal_of=j.id AND r.mode='LIVE')`,
          params,
        )
      : { rows: [{ posted: 0 }] };
    result.measurement = evidence;
    if (!evidence.posted)
      blockers.push(
        'Verify a signed insurance measurement through posting on this book.',
      );
  }
  return result;
}

async function inventory(client, companyId = null, preflight = null) {
  if (preflight && !companyId)
    throw new Error('Select a pilot company for production preflight.');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '30s'");
    const {
      rows: [schema],
    } = await client.query(
      `SELECT to_regclass('public.finance_operating_setups') IS NOT NULL fin01,
        to_regclass('public.finance_gl_deployments') IS NOT NULL fin02,
        to_regclass('public.finance_gl_premium_memos') IS NOT NULL gl_completion,
        to_regclass('public.finance_gl_schedule_holds') IS NOT NULL
          AND to_regclass('public.finance_gl_fx_opening_sets') IS NOT NULL gl_period_balances,
        to_regclass('public.finance_cb_statement_lines') IS NOT NULL
          AND to_regclass('public.reinsurance_settlements') IS NOT NULL reinsurance_cash,
        to_regprocedure('public.finance_cycle_manages_periods(uuid)') IS NOT NULL AS close_controls,
        to_regclass('public.finance_historical_journal_archive') IS NOT NULL AS journal_archive,
        to_regclass('public.finance_journal_source_trace') IS NOT NULL AS journal_source_trace,
        to_regclass('public.finance_effective_book_settings') IS NOT NULL AS effective_book,
        to_regclass('public.finance_exchange_channels') IS NOT NULL AS exchange,
        to_regclass('public.finance_fiscal_deliveries') IS NOT NULL AS fiscal,
        to_regclass('public.finance_gl_insurance_measurements') IS NOT NULL AS measurement,
        to_regclass('public.finance_fr_documents') IS NOT NULL AS reporting,
        to_regclass('public.company_user_permission_exclusions') IS NOT NULL AS grant_review`,
    );
    const { rows: companies } = await client.query(
      'SELECT id,name,company_type FROM companies WHERE ($1::uuid IS NULL OR id=$1) ORDER BY name,id',
      [companyId],
    );
    if (companyId && !companies.length)
      throw new Error('The selected company is unavailable in this database.');
    for (const c of companies) {
      c.required = [];
      c.reviewedExclusions = {};
      c.historicalJournalTotals = (
        await client.query(
          `SELECT date_trunc('month',j.journal_date)::date::text AS month,
            j.currency_code AS currency,j.status,a.account_code AS account,
            to_jsonb(l)#>>'{dimensions,BRANCH}' AS branch,
            count(DISTINCT j.id)::text AS journals,count(*)::text AS lines,
            sum(l.debit)::text AS debit,sum(l.credit)::text AS credit
          FROM finance_journal_entries j
          JOIN finance_journal_lines l ON l.journal_entry_id=j.id
          JOIN finance_accounts a ON a.id=l.account_id AND a.company_id=j.company_id
          WHERE j.company_id=$1
          GROUP BY 1,2,3,4,5 ORDER BY 1,2,3,4,5`,
          [c.id],
        )
      ).rows;
      if (schema.grant_review)
        c.legacyBillingGrants = (
          await client.query(
            `SELECT p.name,p.is_deprecated AS deprecated,
            count(DISTINCT member.id) FILTER (WHERE direct.permission_id IS NOT NULL)::int AS "directMembers",
            count(DISTINCT member.id) FILTER (WHERE inherited.permissions_id IS NOT NULL
              AND blocked.permission_id IS NULL)::int AS "membersWithRole"
          FROM permissions p
          LEFT JOIN company_users member ON member.company_id::text=$1 AND member.status='active'
          LEFT JOIN company_user_permissions direct ON direct.company_user_id::text=member.id::text
            AND direct.permission_id::text=p.id::text
          LEFT JOIN company_user_roles assignment ON assignment.company_user_id::text=member.id::text
          LEFT JOIN permission_role inherited ON inherited.roles_id::text=assignment.role_id::text
            AND inherited.permissions_id::text=p.id::text
          LEFT JOIN company_user_permission_exclusions blocked ON blocked.company_user_id::text=member.id::text
            AND blocked.permission_id::text=p.id::text
          WHERE p.name LIKE 'billing:%' AND p.name<>'billing:read'
          GROUP BY p.name,p.is_deprecated ORDER BY p.name`,
            [c.id],
          )
        ).rows;
      if (!schema.fin01) {
        c.required.push(
          'Apply the operating book migration and approve the company primary book.',
        );
        continue;
      }
      c.closeCalendars = schema.close_controls
        ? (
            await client.query(
              `SELECT b.book_id,b.book_role,finance_cycle_manages_periods(b.book_id) AS formal_closing,
            p.period_code,p.starts_on::text,p.ends_before::text,p.state,p.revision,
            cal.id AS approved_calendar,cal.data->>'owner' AS close_owner,cal.data->>'deadline' AS deadline
          FROM finance_operating_setups b
          LEFT JOIN finance_foundation_periods p ON p.book_id=b.book_id AND p.mode='LIVE' AND p.period_kind='REGULAR'
          LEFT JOIN finance_cycle_documents cal ON cal.book_id=b.book_id AND cal.kind='CALENDAR' AND cal.state='APPROVED'
            AND cal.data->>'period'=p.id::text AND (cal.data->>'revision')::int=p.revision
          WHERE b.company_id=$1 AND b.withdrawn_at IS NULL ORDER BY b.book_role,b.book_id,p.starts_on`,
              [c.id],
            )
          ).rows
        : null;
      if (schema.reinsurance_cash) {
        const { rows } = await client.query(
          `WITH cash AS (
          SELECT s.id,s.settlement_no,s.currency,s.settlement_account_code account,s.paid_amount,
            upper(btrim(s.payment_reference)) reference,(to_jsonb(s)->>'bank_statement_line_id')::uuid link,
            coalesce(to_jsonb(s)->>'cash_direction',CASE WHEN s.settlement_type='CLAIM_RECOVERY' THEN 'IN' ELSE 'OUT' END) direction
          FROM reinsurance_settlements s WHERE s.company_id=$1 AND s.status='PAID' AND s.deleted_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM finance_cb_accounts a JOIN finance_operating_setups cfg ON cfg.book_id=a.book_id
                           WHERE cfg.company_id=$1 AND a.account_code=s.settlement_account_code AND a.currency=s.currency AND a.kind='TILL' AND s.payment_method='CASH')
            AND (s.payment_method IS DISTINCT FROM 'CASH' OR to_jsonb(s)->>'bank_statement_line_id' IS NOT NULL
                 OR EXISTS(SELECT 1 FROM finance_cb_accounts a JOIN finance_operating_setups cfg ON cfg.book_id=a.book_id
                            WHERE cfg.company_id=$1 AND a.account_code=s.settlement_account_code AND a.currency=s.currency AND a.kind IN ('BANK','WALLET')))
            AND NOT EXISTS(SELECT 1 FROM finance_operating_postings op JOIN finance_foundation_journals j ON j.candidate_id=op.candidate_id AND j.mode='LIVE'
              JOIN finance_foundation_journals rev ON rev.reversal_of=j.id AND rev.mode='LIVE' WHERE op.company_id=$1 AND op.source_type='REINSURANCE_SETTLEMENT' AND op.source_id=s.id)
        ), candidates AS (
          SELECT c.*,l.id line,abs(l.amount) capacity FROM cash c LEFT JOIN LATERAL(
            SELECT l.id,l.amount FROM finance_cb_statement_lines l JOIN finance_cb_statements s ON s.id=l.statement_id
            JOIN finance_cb_accounts a ON a.id=s.account_id WHERE EXISTS(SELECT 1 FROM finance_operating_setups cfg WHERE cfg.book_id=a.book_id AND cfg.company_id=$1)
              AND s.withdrawn_id IS NULL AND a.account_code=c.account AND a.currency=c.currency AND
              ((c.link IS NOT NULL AND c.link=l.id) OR (c.link IS NULL AND upper(btrim(l.reference))=c.reference AND (l.amount>0)=(c.direction='IN')))
          ) l ON true
        ), measured AS (
          SELECT *,count(line) OVER(PARTITION BY id) matches,sum(paid_amount) OVER(PARTITION BY line) allocated FROM candidates
        ) SELECT settlement_no,currency,account,reference,paid_amount::text,line,capacity::text,allocated::text,
            CASE WHEN matches=0 THEN 'NO_BANK_MOVEMENT' WHEN matches>1 THEN 'AMBIGUOUS_REFERENCE' ELSE 'EXCESS_ALLOCATION' END issue
          FROM measured WHERE matches<>1 OR allocated>capacity ORDER BY account,currency,settlement_no,line`,
          [c.id],
        );
        c.reinsuranceBankExceptions = rows;
        if (rows.length)
          c.required.push(
            'Reconcile the listed reinsurance settlements to the original bank movements before cutover.',
          );
      }
      const {
        rows: [b],
      } = await client.query(
        `SELECT a.book_id,a.release_id,a.starts_on::text,a.ends_before::text,(statement_timestamp() AT TIME ZONE a.timezone)::date::text today,
        ctx.payload->'allowedComponents' components,ctx.payload->>'basis' basis,ld.action ledger_action,ld.release_id ledger_release,
        coalesce(jsonb_array_length(dim.payload#>'{companyMaster,branchIds}'),0) branch_count,coalesce(jsonb_array_length(a.controls->'costCentres'),0) centre_count
        FROM finance_operating_setups a LEFT JOIN finance_foundation_documents rel ON rel.id=a.release_id LEFT JOIN finance_foundation_documents ctx ON ctx.id=rel.parent_id
        LEFT JOIN finance_configuration_releases dim ON dim.id::text=a.controls->>'dimensionReleaseId' AND dim.release_hash=a.controls->>'dimensionReleaseHash'
        LEFT JOIN LATERAL(SELECT action,release_id FROM finance_foundation_deployments WHERE book_id=a.book_id ORDER BY sequence DESC LIMIT 1) ld ON true
        WHERE a.company_id=$1 AND a.withdrawn_at IS NULL AND a.book_role='PRIMARY'`,
        [c.id],
      );
      if (!b) {
        c.required.push('Approve and activate a primary operating book.');
        continue;
      }
      c.bookId = b.book_id;
      c.releaseId = b.release_id;
      c.ledgerControlTotals = (
        await client.query(
          `SELECT p.period_code AS period, j.functional_currency AS currency,
            l.account_code AS account,l.dimensions->>'BRANCH' AS branch,
            count(DISTINCT j.id)::text AS journals,count(*)::text AS lines,
            sum(l.functional_debit)::text AS debit,sum(l.functional_credit)::text AS credit
          FROM finance_foundation_journals j
          JOIN finance_foundation_lines l ON l.journal_id=j.id AND l.book_id=j.book_id
          JOIN finance_foundation_periods p ON p.id=j.period_id AND p.book_id=j.book_id
          WHERE j.book_id=$1 AND j.mode='LIVE'
          GROUP BY 1,2,3,4 ORDER BY 1,2,3,4`,
          [b.book_id],
        )
      ).rows;
      const {
        rows: [opening],
      } = await client.query(
        `SELECT op.id,op.subject_hash AS hash,op.payload->>'date' AS date,
            op.payload->>'functionalCurrency' AS currency, op.payload->'balances' AS balances,
            op.payload->>'sourceEvidenceHash' AS "sourceEvidenceHash"
          FROM finance_foundation_documents release
          JOIN finance_foundation_documents op ON op.id::text=release.payload->>'openingId'
            AND op.book_id=release.book_id AND op.kind='OPENING' AND op.mode='LIVE'
          WHERE release.id=$1 AND release.book_id=$2`,
        [b.release_id, b.book_id],
      );
      c.reviewedOpening = opening ?? null;
      if (schema.journal_archive && schema.journal_source_trace && opening) {
        const {
          rows: [archive],
        } = await client.query(
          `SELECT count(*) FILTER(WHERE a.book_id=$2)::int AS archived,
            count(*) FILTER(WHERE a.original_id IS NULL AND t.writer='HISTORICAL'
              AND t.historical_accounting_date<$3)::int AS "readyToArchive",
            count(*) FILTER(WHERE t.writer='RECONCILIATION_REQUIRED')::int AS "sourceConflicts",
            count(*) FILTER(WHERE a.original_id IS NULL AND t.historical_accounting_date>=$3)::int AS "onOrAfterOpening"
          FROM finance_journal_source_trace t
          LEFT JOIN finance_historical_journal_archive a ON a.original_id=t.historical_journal_id
          WHERE t.company_id=$1 AND t.historical_journal_id IS NOT NULL`,
          [c.id, b.book_id, opening.date],
        );
        c.historicalJournalArchive = archive;
        if (archive.sourceConflicts || archive.onOrAfterOpening)
          c.required.push(
            'Reconcile historical source conflicts and entries dated on or after cutover.',
          );
      }
      if (!opening)
        c.required.push(
          'Locate the opening balances linked to the active ledger release.',
        );
      if (b.today < b.starts_on || b.today >= b.ends_before)
        c.required.push('Renew the effective accounting calendar and release.');
      if (b.ledger_action !== 'ENABLE' || b.ledger_release !== b.release_id)
        c.required.push('Enable the linked ledger release.');
      if (!b.branch_count) c.required.push('Review the company branch master.');
      if (!b.centre_count)
        c.required.push('Review operating expense cost centres.');
      const rules = b.components ?? [];
      c.missingVoucherRules = gl.filter(
        (k) =>
          !rules.some(
            (r) =>
              r.origin === 'FIN02_GL' &&
              r.component === k &&
              r.owner === 'FINANCE' &&
              r.sourceEventType === null &&
              ['CASH', 'ORDINARY'].includes(r.effect),
          ),
      );
      if (!schema.gl_period_balances)
        c.required.push(
          'Apply the migration for adjustment periods, missed schedules and balances.',
        );
      if (!schema.gl_completion)
        c.required.push('Apply the ledger completion migration.');
      if (
        b.basis === 'IFRS' &&
        (['INSURANCE_COMPANY', 'REINSURANCE_COMPANY'].includes(
          c.company_type,
        ) ||
          rules.some(
            (r) =>
              r.origin === 'IFRS17_ENGINE' &&
              r.sourceEventType === 'IFRS17_MEASUREMENT_APPROVED',
          ))
      ) {
        if (
          rules.filter(
            (r) =>
              r.origin === 'INSURANCE_PORTAL_FINANCE' &&
              r.owner === 'FINANCE' &&
              r.effect === 'CASH' &&
              r.sourceEventType === 'PREMIUM_RECEIPT_POSTED' &&
              r.factKind === 'RECEIPT',
          ).length !== 1
        )
          c.required.push('Approve the premium cash collection mapping.');
        if (
          rules.filter(
            (r) =>
              r.origin === 'INSURANCE_PORTAL_FINANCE' &&
              r.owner === 'FINANCE' &&
              r.effect === 'BILLING_MEMORANDUM' &&
              r.factKind === 'INVOICE' &&
              r.sourceEventType === 'INVOICE_ISSUED',
          ).length !== 1
        )
          c.required.push('Approve a premium billing memorandum rule.');
        if (
          !rules.some(
            (r) =>
              r.origin === 'IFRS17_ENGINE' &&
              r.owner === 'IFRS17_ENGINE' &&
              r.effect === 'INSURANCE_MEASUREMENT' &&
              r.factKind === 'IFRS17_MEASUREMENT' &&
              r.sourceEventType === 'IFRS17_MEASUREMENT_APPROVED',
          )
        )
          c.required.push(
            'Approve the insurance measurement policy and roles.',
          );
      }
      c.missingNativeRules = Object.entries(native)
        .filter(
          ([kind, [event, effect]]) =>
            !rules.some(
              (r) =>
                r.origin === 'INSURANCE_PORTAL_FINANCE' &&
                r.factKind === kind &&
                r.sourceEventType === event &&
                r.owner === 'FINANCE' &&
                r.effect === effect,
            ),
        )
        .map(([kind]) => kind);
      const {
        rows: [counts],
      } = await client.query(
        `SELECT count(*)::int requests,count(j.id)::int posted,count(*) FILTER(WHERE j.id IS NULL)::int unposted,
        count(*) FILTER(WHERE EXISTS(SELECT 1 FROM finance_journal_entries old WHERE old.company_id=p.company_id AND old.source_type=p.source_type AND old.source_event_id=p.source_event_id))::int AS overlaps
        FROM finance_operating_postings p LEFT JOIN finance_foundation_journals j ON j.candidate_id=p.candidate_id AND j.mode='LIVE' WHERE p.book_id=$1`,
        [b.book_id],
      );
      c.accounting = counts;
      if (counts.overlaps)
        c.required.push('Reconcile overlapping canonical and legacy sources.');
      if (!schema.fin02)
        c.required.push(
          'Apply the general ledger workflows migration after reviewing this inventory.',
        );
      else {
        const {
          rows: [d],
        } = await client.query(
          'SELECT action,release_id,evidence FROM finance_gl_deployments WHERE book_id=$1 ORDER BY sequence DESC LIMIT 1',
          [b.book_id],
        );
        c.deployment = d?.action ?? 'PENDING';
        if (d?.release_id === b.release_id)
          c.reviewedExclusions = d.evidence.exclusions ?? {};
        if (d?.action !== 'ENABLE' || d.release_id !== b.release_id)
          c.required.push(
            'Record independent Finance rollout approval for the active release.',
          );
      }
      if (c.missingVoucherRules.length)
        c.required.push('Review missing voucher posting rules.');
      if (c.missingNativeRules.some((k) => !c.reviewedExclusions[k]))
        c.required.push(
          'Review missing native mappings and document non-applicable activities.',
        );
    }
    const release = preflight
      ? await productionPreflight(
          client,
          companies[0],
          schema,
          preflight.requireFiscal,
        )
      : null;
    await client.query('COMMIT');
    return release
      ? {
          ...release,
          status: release.blockers.length
            ? 'BLOCKED'
            : 'DATABASE_CHECKS_PASSED',
        }
      : { schema, companies };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}
module.exports = { inventory };
if (require.main === module) {
  (async () => {
    const preflight = process.argv.includes('--require-ready');
    const requireFiscal = process.argv.includes('--require-fiscal-delivery');
    if (requireFiscal && !preflight)
      throw Error('Use --require-ready with --require-fiscal-delivery.');
    if (!process.env.FINANCE_INVENTORY_URL)
      throw Error(
        'Set FINANCE_INVENTORY_URL to the authorized read-only database connection.',
      );
    const client = new Client({
      connectionString: process.env.FINANCE_INVENTORY_URL,
      connectionTimeoutMillis: 10000,
    });
    await client.connect();
    try {
      const result = await inventory(
        client,
        process.env.FINANCE_INVENTORY_COMPANY_ID || null,
        preflight ? { requireFiscal } : null,
      );
      process.stdout.write(JSON.stringify(result, null, 2) + '\n');
      if (result.status === 'BLOCKED') process.exitCode = 2;
    } finally {
      await client.end();
    }
  })().catch((error) => {
    process.stderr.write((error.message ?? 'Inventory failed') + '\n');
    process.exitCode = 1;
  });
}
