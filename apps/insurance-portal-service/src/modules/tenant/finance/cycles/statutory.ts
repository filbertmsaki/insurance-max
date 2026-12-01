import { TAX_FAMILIES } from '@insurance-max/contracts';
import type Decimal from 'decimal.js';
import {
  calculateTax,
  taxRounding,
} from '../taxation/tax-calculation/approved-tax-amount';
export { calculateTax } from '../taxation/tax-calculation/approved-tax-amount';
import { bookChart } from '../accounting/general-ledger/finance-book-request';
import { companyRegulatoryAuthority } from '../../regulatory-compliance/services/company-regulatory-authority';
import { financeConfigurationHash as hash } from '../foundation/finance-configuration/finance-configuration.types';
import {
  Money,
  choice,
  date,
  dec,
  list,
  money,
  no,
  one,
  pair,
  parent,
  result,
  round,
  roleMap,
  settlement,
  stale,
  uid,
  used,
  word,
  type Work,
  type Fields,
  type CycleDoc,
} from './cycle-types';

const taxRoles = {
  payable: ['LIABILITY'],
  receivable: ['ASSET'],
  expense: ['EXPENSE'],
  counterparty: ['ASSET', 'LIABILITY', 'EXPENSE', 'INCOME'],
};
async function effective(w: Work, code: string, on: string) {
  return one(
    w,
    'SELECT id,definition,version FROM finance_statutory_rules WHERE company_id=$1 AND book_id=$2 AND code=$3 AND starts<=$4 AND ends>=$4 AND currency=$5',
    [w.b.company_id, w.b.book_id, code, on, w.v.currency],
    'effective approved tax rule for ' + code,
  );
}
async function statutoryIssuer(w: Work) {
  return one(
    w,
    "SELECT id,name,tin,settings#>>'{payment_details,vrn}' AS vrn FROM companies WHERE id=$1",
    [w.b.company_id],
    'issuing company',
  );
}
export async function statutoryPlan(w: Work) {
  const { v, f, b, m } = w,
    k = v.kind;
  if (k === 'TAX_RULE') {
    if (b.book_role !== 'PRIMARY')
      no('Maintain statutory rules in the primary book.');
    const code = word(f.code, 'tax code', 50).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9_-]*$/.test(code))
      no('Use letters, digits, hyphens or underscores for the tax code.');
    const family = choice(f.family, TAX_FAMILIES, 'tax type'),
      method = choice(
        f.method,
        ['PERCENT', 'FIXED', 'ZERO', 'EXEMPT'] as const,
        'method',
      );
    const rate = dec(f.rate, 10, { zero: true }),
      recoverable = dec(f.recoverable ?? '0', 8, { zero: true }),
      end = date(f.ends);
    if (
      end < v.day ||
      recoverable.gt(100) ||
      (method === 'PERCENT' && rate.gt(100)) ||
      (['EXEMPT', 'ZERO'].includes(method) && !rate.isZero())
    )
      no('Check the tax rate, recovery share and effective dates.');
    const roles = await roleMap(w, f.roles, taxRoles);
    if (!roles.payable || !roles.receivable)
      no('Provide payable and recoverable tax accounts.');
    if (!roles.expense)
      no('Provide the expense role for non-recoverable or assessed tax.');
    const [overlap] = await m.query(
      'SELECT id FROM finance_statutory_rules WHERE company_id=$1 AND code=$2 AND currency=$3 AND starts<=$4 AND ends>=$5 AND id<>$6',
      [b.company_id, code, v.currency, end, v.day, w.id],
    );
    if (overlap)
      stale(
        'A tax version already covers these dates. Use non-overlapping validity periods.',
      );
    const chart = await bookChart(m, b),
      payableAccount = chart.roles.find(
        (r) => r.code === roles.payable,
      )!.accountCode;
    return result({
      code,
      family,
      method,
      payableAccount,
      currencyScale: w.scale,
      rate: rate.toFixed(),
      ends: end,
      basis: choice(
        f.basis,
        ['EXCLUSIVE', 'INCLUSIVE', 'PROFIT'] as const,
        'tax basis',
      ),
      rounding: choice(f.rounding, Object.keys(taxRounding), 'rounding method'),
      recoverable: recoverable.toFixed(),
      roles,
      authority: word(f.authority, 'authority'),
      legalReference: word(f.legalReference, 'rule reference'),
      applies: word(f.applies, 'product or transaction class'),
      jurisdiction: word(f.jurisdiction, 'jurisdiction'),
      sourceKey: code + '/' + v.currency + '/' + v.day,
    });
  }
  if (k === 'TAX_GROUP') {
    const codes = list(f.codes, 'tax codes').map((x) => word(x, 'tax code'));
    if (new Set(codes).size !== codes.length) no('Duplicate tax code.');
    for (const code of codes) await effective(w, code, v.day);
    const ends = date(f.ends);
    if (ends < v.day) no('The group ends before its start.');
    return result({
      codes,
      applies: word(f.applies, 'transaction class'),
      ends,
    });
  }
  if (k === 'EXEMPTION') {
    const code = word(f.code, 'tax code'),
      rule = await effective(w, code, v.day),
      ends = date(f.ends);
    if (ends < v.day) no('Exemption expires before its commencement.');
    return result({
      code,
      rule: rule.id,
      party: word(f.party, 'taxpayer identifier'),
      ends,
      authorityReference: word(
        f.authorityReference,
        'authority exemption reference',
      ),
    });
  }
  if (k === 'FISCAL_DOCUMENT') {
    if (
      f.mode === 'SANDBOX' &&
      (process.env.NODE_ENV === 'production' ||
        process.env.APP_ENV === 'production')
    )
      no('Select the approved production fiscal gateway.');
    const invoice = await one(
      w,
      `SELECT i.id,i.invoice_no,i.customer_id,i.issued_at,i.currency,i.gross_amount::text,i.tax_amount::text,i.total_amount::text,
      jsonb_build_object('name',co.name,'tin',co.tin,'registration',co.brela_registration_number,'vrn',co.settings#>>'{payment_details,vrn}') seller,
      jsonb_build_object('name',coalesce(nullif(c.company_name,''),concat_ws(' ',c.first_name,c.last_name)),'tin',c.tin) buyer
      FROM invoices i JOIN companies co ON co.id=i.company_id JOIN customers c ON c.id=i.customer_id AND c.company_id=i.company_id
      WHERE i.id=$1 AND i.company_id=$2 AND i.currency=$3 AND i.status IN ('ISSUED','PARTIALLY_PAID','PAID') AND (i.issued_at AT TIME ZONE $5)::date<=$4 FOR SHARE OF i,c,co`,
      [
        uid(f.source, 'issued invoice'),
        b.company_id,
        v.currency,
        v.day,
        b.timezone,
      ],
      'issued invoice',
    );
    const lines = await m.query(
      'SELECT item_type,item_name,description,quantity,unit_amount,total_amount FROM invoice_items WHERE invoice_id=$1 ORDER BY id',
      [invoice.id],
    );
    if (!lines.length)
      stale('Fiscal documents require itemized invoice lines.');
    return result(
      {
        sourceKey: invoice.id,
        invoice,
        lines,
        mode: choice(
          f.mode,
          ['SANDBOX', 'PROVIDER'] as const,
          'fiscal channel',
        ),
      },
      invoice.total_amount,
    );
  }
  if (k === 'TAX_RETURN') return taxReturn(w);
  if (k === 'TAX_PAYMENT') {
    const origin = await parent(w, f.origin, ['TAX_RETURN']),
      amount = money(w, f.amount);
    if (!origin.data.filing)
      stale('Record the filing acknowledgement before allocating its payment.');
    const root = origin.data.root ?? origin.id;
    const [amended] = await m.query(
      "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND kind='TAX_RETURN' AND data->>'supersedes'=$2 AND state NOT IN ('WITHDRAWN','REJECTED')",
      [b.book_id, origin.id],
    );
    if (amended) stale('Settle the current amended return after filing.');
    const [paid] = await m.query(
      "SELECT coalesce(sum(amount),0) total FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind='TAX_PAYMENT' AND data->>'root'=$3 AND state NOT IN ('REJECTED','WITHDRAWN')",
      [b.book_id, w.id, root],
    );
    if (amount.plus(paid.total).gt(origin.amount))
      stale(
        'Payment exceeds the remaining liability across return amendments.',
      );
    const bank = await settlement(w);
    const code = word(f.code, 'filed tax code');
    const balances = new Map<string, InstanceType<typeof Money>>();
    for (const part of origin.data.parts.filter((p: Fields) => p.code === code))
      balances.set(
        part.payable,
        (balances.get(part.payable) ?? new Money(0)).plus(part.liability),
      );
    if (!balances.size) no('Choose a tax code included in the filed return.');
    const prior = await m.query(
      "SELECT data->'allocations' allocations FROM finance_cycle_documents WHERE book_id=$1 AND kind='TAX_PAYMENT' AND id<>$2 AND data->>'root'=$3 AND data->>'code'=$4 AND state NOT IN ('REJECTED','WITHDRAWN') ORDER BY id",
      [b.book_id, w.id, root, code],
    );
    for (const payment of prior)
      for (const a of payment.allocations)
        balances.set(
          a.payable,
          (balances.get(a.payable) ?? new Money(0)).minus(a.amount),
        );
    let remaining = amount;
    const allocations: { payable: string; amount: string }[] = [];
    for (const [payable, balance] of balances) {
      const take = Money.min(remaining, balance);
      if (take.gt(0)) {
        allocations.push({ payable, amount: take.toFixed() });
        remaining = remaining.minus(take);
      }
    }
    if (!remaining.isZero())
      stale('Payment exceeds the remaining liability for this tax code.');
    const bankReference = word(f.bankReference, 'bank reference'),
      authorityReference = word(
        f.authorityReference,
        'authority control number',
      );
    return result(
      {
        origin: origin.id,
        root,
        code,
        allocations,
        bank: bank.id,
        bankReference,
        authorityReference,
        sourceKey: bank.id + '/' + bankReference,
      },
      amount,
      allocations.flatMap((a) =>
        pair(w, a.payable, bank.role, new Money(a.amount)),
      ),
    );
  }
  if (k === 'CERTIFICATE') {
    const origin = await parent(w, f.origin, ['TAX_ASSESS']);
    if (origin.data.family !== 'WITHHOLDING' || !origin.data.party)
      no('Choose an assessed withholding transaction for a named taxpayer.');
    const supersedes = f.supersedes
      ? await parent(w, f.supersedes, ['CERTIFICATE'])
      : undefined;
    if (supersedes && supersedes.data.origin !== origin.id)
      no('Select the original certificate for this withholding.');
    return result(
      {
        origin: origin.id,
        issuer: await statutoryIssuer(w),
        party: origin.data.party,
        code: origin.data.code,
        taxableBasis: origin.data.basis,
        rule: origin.data.rule,
        version: origin.data.version,
        source: origin.data.source,
        ...(origin.data.bookedJournal
          ? { bookedJournal: origin.data.bookedJournal }
          : {}),
        sourceKey: supersedes ? 'correction/' + supersedes.id : origin.id,
        supersedes: supersedes?.id ?? null,
        authorityReference: word(f.authorityReference, 'certificate reference'),
      },
      origin.amount,
    );
  }
  if (k !== 'TAX_ASSESS') no('Unsupported statutory operation.');
  const code = word(f.code, 'tax code'),
    transaction = word(f.transaction, 'transaction class');
  const sourceType = choice(
    f.sourceType,
    [
      'INVOICE',
      'POLICY',
      'PURCHASE',
      'AP_PAYMENT',
      'GL',
      'TAXABLE_PROFIT',
    ] as const,
    'tax source',
  );
  const sourceId =
    sourceType === 'TAXABLE_PROFIT'
      ? undefined
      : uid(f.source, 'taxable source');
  const dateQueries = {
    INVOICE:
      'SELECT (issued_at AT TIME ZONE $4)::date::text AS day FROM invoices WHERE company_id=$1 AND id=$2 AND currency=$3',
    POLICY:
      'SELECT issue_date::text AS day FROM policies WHERE company_id=$1 AND id=$2 AND currency=$3',
    PURCHASE:
      'SELECT doc_date::text AS day FROM finance_ap_records WHERE book_id=$1 AND id=$2 AND currency=$3',
    AP_PAYMENT:
      "SELECT j.accounting_date::text AS day FROM finance_ap_records a JOIN finance_foundation_journals j ON j.book_id=a.book_id AND j.candidate_id=a.candidate_id AND j.mode='LIVE' WHERE a.book_id=$1 AND a.id=$2 AND a.currency=$3",
    GL: "SELECT accounting_date::text AS day FROM finance_foundation_journals WHERE book_id=$1 AND id=$2 AND transaction_currency=$3 AND mode='LIVE'",
  };
  const taxPoint =
    sourceType === 'TAXABLE_PROFIT'
      ? v.day
      : (
          await one(
            w,
            dateQueries[sourceType],
            [
              ['INVOICE', 'POLICY'].includes(sourceType)
                ? b.company_id
                : b.book_id,
              sourceId,
              v.currency,
              ...(sourceType === 'INVOICE' ? [b.timezone] : []),
            ],
            'dated taxable source',
          )
        ).day;
  if (!taxPoint || taxPoint > v.day)
    stale('The tax point must be on or before the assessment date.');
  const r = await effective(w, code, taxPoint),
    def = r.definition;
  if (def.applies !== 'ALL' && def.applies !== transaction)
    no('The tax rule does not cover this transaction class.');
  if (sourceType === 'POLICY' && def.family !== 'STAMP')
    no('Use an issued policy as the source of a stamp-duty assessment.');
  const direction = choice(
      f.direction,
      ['OUTPUT', 'INPUT'] as const,
      'tax direction',
    ),
    party =
      sourceType === 'TAXABLE_PROFIT'
        ? ((await statutoryIssuer(w)).tin ?? b.company_id)
        : word(f.party, 'taxpayer identifier');
  let basis: Decimal, source: string;
  let sourceParties: string[] = [];
  let booked:
    | { tax: Decimal; recoverable?: Decimal; journal: string }
    | undefined;
  let sourceKey: string | undefined;
  let policyVersion: string | undefined;
  let profitComputation:
    | { from: string; profitBeforeTax: string; adjustments: string }
    | undefined;
  let priorTax = new Money(0);
  let coveredAssessments: string[] = [];
  if (sourceType === 'TAXABLE_PROFIT') {
    if (
      direction !== 'OUTPUT' ||
      def.family !== 'INCOME_TAX' ||
      def.basis !== 'PROFIT' ||
      v.currency !== b.context.functionalCurrency
    )
      no('Use an income tax rule in functional currency.');
    const from = date(f.from);
    if (from > v.day) no('Income tax assessment dates must be chronological.');
    const chart = await bookChart(m, b);
    const versions = await m.query(
      "SELECT DISTINCT definition#>>'{roles,expense}' expense FROM finance_statutory_rules WHERE book_id=$1 AND kind='INCOME_TAX' AND starts<=$2 AND ends>=$3",
      [b.book_id, v.day, from],
    );
    const taxExpenseAccounts = new Set(
      chart.roles
        .filter((x) =>
          versions.some((version: Fields) => version.expense === x.code),
        )
        .map((x) => x.accountCode),
    );
    const accounts = chart.accounts
      .filter((x) => x.posting && ['INCOME', 'EXPENSE'].includes(x.type))
      .map((x) => x.code);
    // Keep other assessed expenses when stamp duty and income tax share a control account.
    const [p] = await m.query(
      `SELECT coalesce(sum(l.functional_credit-l.functional_debit),0) profit
       FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id
       LEFT JOIN finance_cycle_documents tax ON tax.journal_id=coalesce(j.reversal_of,j.id) AND tax.kind='TAX_ASSESS' AND tax.book_id=j.book_id
       WHERE j.book_id=$1 AND j.mode='LIVE' AND j.accounting_date BETWEEN $2 AND $3 AND l.account_code=ANY($4)
         AND (l.account_code<>ALL($5::text[]) OR (tax.id IS NOT NULL AND tax.data->>'family'<>'INCOME_TAX'))
         AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents d WHERE d.journal_id=coalesce(j.reversal_of,j.id) AND d.kind='YEAR_END')`,
      [b.book_id, from, v.day, accounts, [...taxExpenseAccounts]],
    );
    const adjustments = dec(f.adjustments ?? 0, w.scale, {
      zero: true,
      signed: true,
    });
    profitComputation = {
      from,
      profitBeforeTax: new Money(p.profit).toFixed(),
      adjustments: adjustments.toFixed(),
    };
    basis = Money.max(0, new Money(p.profit).plus(adjustments));
    const prior = await m.query(
      "SELECT id,day::text,data,amount::text,state,financial FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind='TAX_ASSESS' AND currency=$3 AND data->>'code'=$4 AND data->>'sourceType'='TAXABLE_PROFIT' AND state NOT IN ('REJECTED','WITHDRAWN') AND split_part(data->>'source','/',1)::date<=$5 AND day>=$6 ORDER BY day,id",
      [b.book_id, w.id, v.currency, code, v.day, from],
    );
    for (const previous of prior) {
      if (
        previous.day >= v.day ||
        previous.data.source.split('/')[0] < from ||
        !(
          previous.state === 'POSTED' ||
          (previous.state === 'APPROVED' && !previous.financial)
        )
      )
        stale(
          'Finalize earlier assessments and use disjoint or cumulative income-tax periods.',
        );
      priorTax = priorTax.plus(
        new Money(previous.amount).mul(previous.data.taxSign ?? 1),
      );
    }
    coveredAssessments = prior.map((a: Fields) => a.id);
    source = from + '/' + v.day;
  } else {
    source = sourceId!;
    const queries = {
      INVOICE:
        "SELECT i.gross_amount AS base,i.total_amount AS gross,c.id::text AS party,c.tin FROM invoices i JOIN customers c ON c.id=i.customer_id AND c.company_id=i.company_id WHERE i.id=$1 AND i.company_id=$2 AND i.currency=$3 AND i.status IN ('ISSUED','PAID','PARTIALLY_PAID') AND (i.issued_at AT TIME ZONE $5)::date<=$4",
      POLICY:
        "SELECT (v.policy_snapshot#>>'{totals,basicPremium}')::numeric base,(v.policy_snapshot#>>'{totals,totalPremium}')::numeric gross,c.id::text party,c.tin,v.id policy_version FROM policies p JOIN customers c ON c.company_id=p.company_id AND c.id=p.customer_id JOIN policy_versions v ON v.company_id=p.company_id AND v.policy_id=p.id AND v.version_number=1 WHERE p.id=$1 AND p.company_id=$2 AND p.currency=$3 AND p.issue_date<=$4 AND v.regulatory_reference IS NOT NULL",
      PURCHASE: `SELECT a.amount gross, l.net base, l.vat, l.recoverable, l.total, j.id journal,
          substring(a.party from 3) party,s.data#>>'{details,tin}' tin
          FROM finance_ap_records a JOIN finance_foundation_journals j ON j.candidate_id=a.candidate_id AND j.mode='LIVE'
          JOIN finance_ap_records s ON s.book_id=a.book_id AND s.id::text=substring(a.party from 3)
          CROSS JOIN LATERAL (SELECT sum((x->>'net')::numeric) net,sum((x->>'vat')::numeric) vat,
            sum((x->>'recoverableVat')::numeric) recoverable,sum((x->>'net')::numeric+(x->>'vat')::numeric) total
            FROM jsonb_array_elements(a.data#>'{details,lines}') x
            WHERE $5::text IS NULL OR x->>'transactionClass'=$5) l
          WHERE a.id=$1 AND a.book_id=$2 AND a.currency=$3 AND a.doc_date<=$4 AND a.kind='BILL' AND l.net IS NOT NULL
            AND j.accounting_date<=$4 AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE' AND rev.accounting_date<=$4)`,
      AP_PAYMENT: `SELECT v.id,v.party,substring(v.party from 3) supplier,s.data#>>'{details,tin}' tin,j.id journal,
            sum(-mv.withholding) tax,sum(-mv.amount*basis.taxable/i.amount) base
          FROM finance_ap_records v JOIN finance_foundation_journals j ON j.candidate_id=v.candidate_id AND j.mode='LIVE'
          JOIN finance_ap_movements mv ON mv.book_id=v.book_id AND mv.document_id=v.id AND mv.withholding<0
          JOIN finance_ap_records i ON i.id=mv.item_id AND i.kind='BILL' AND i.book_id=v.book_id
          JOIN finance_ap_records s ON s.id::text=substring(v.party from 3) AND s.book_id=v.book_id
          CROSS JOIN LATERAL(SELECT sum(coalesce((row->>'withholdingBase')::numeric,(row->>'net')::numeric)) taxable
            FROM jsonb_array_elements(i.data#>'{details,lines}') row WHERE (row->>'withholding')::numeric>0) basis
          WHERE v.book_id=$2 AND v.id=$1 AND v.kind='PAYMENT' AND v.currency=$3 AND j.accounting_date<=$4
            AND NOT EXISTS(SELECT 1 FROM finance_foundation_journals rev WHERE rev.reversal_of=j.id AND rev.mode='LIVE' AND rev.accounting_date<=$4)
          GROUP BY v.id,s.id,j.id`,
      GL: `SELECT sum(l.transaction_debit) base,sum(l.transaction_debit) gross,
          array_remove(array_agg(DISTINCT coalesce(l.dimensions->>'TAXPAYER',l.dimensions->>'CUSTOMER',l.dimensions->>'SUPPLIER')),NULL) parties
          FROM finance_foundation_journals j JOIN finance_foundation_lines l ON l.journal_id=j.id WHERE j.id=$1 AND j.book_id=$2
          AND j.mode='LIVE' AND j.transaction_currency=$3 AND j.accounting_date<=$4 GROUP BY j.id`,
    };
    const row = await one(
      w,
      queries[sourceType],
      [
        source,
        ['INVOICE', 'POLICY'].includes(sourceType) ? b.company_id : b.book_id,
        v.currency,
        v.day,
        ...(sourceType === 'INVOICE' ? [b.timezone] : []),
        ...(sourceType === 'PURCHASE'
          ? [def.family === 'VAT' ? transaction : null]
          : []),
      ],
      'posted taxable source',
    );
    sourceParties = [
      ...(row.parties ?? []),
      row.supplier ?? row.party,
      row.tin,
    ].filter(Boolean);
    if (sourceType === 'POLICY') {
      if (direction !== 'OUTPUT' || row.base === null || row.gross === null)
        stale(
          'Select the issued policy version with its original premium and output tax.',
        );
      policyVersion = row.policy_version;
    }
    // The issuance and its premium invoice represent one stampable document.
    if (
      def.family === 'STAMP' &&
      direction === 'OUTPUT' &&
      (sourceType === 'POLICY' || sourceType === 'INVOICE')
    ) {
      const targets = await m.query(
        `WITH policy_bills AS (
          SELECT p.id AS policy, i.id AS invoice
          FROM policies p JOIN invoices i ON i.company_id=p.company_id
           AND ((i.policy_id=p.id AND (i.source_type='QUOTATION' OR (i.invoice_type='PREMIUM' AND i.source_type<>'ENDORSEMENT')))
             OR (i.policy_id IS NULL AND i.source_type='QUOTATION' AND i.quotation_id=p.quotation_id
                 AND (i.source_revision IS NULL OR p.source_quotation_revision IS NULL OR i.source_revision=p.source_quotation_revision)))
          WHERE p.company_id=$1
        ), target AS (
          SELECT id FROM policies WHERE company_id=$1 AND id=$2 AND $3='POLICY'
          UNION SELECT policy FROM policy_bills WHERE invoice=$2 AND $3='INVOICE'
        )
        SELECT t.id,ARRAY(SELECT invoice::text FROM policy_bills WHERE policy=t.id) AS invoices FROM target t`,
        [b.company_id, source, sourceType],
      );
      if (targets.length > 1)
        stale(
          'Match the premium invoice to its issued policy revision before assessing stamp duty.',
        );
      const [issued] = targets;
      if (issued) {
        sourceKey = ['POLICY', issued.id, code, direction].join('/');
        const [prior] = await m.query(
          "SELECT id FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind='TAX_ASSESS' AND state NOT IN ('REJECTED','WITHDRAWN') AND data->>'code'=$3 AND data->>'direction'=$4 AND (data->>'sourceKey'=$5 OR (data->>'sourceType'='INVOICE' AND data->>'source'=ANY($6::text[])))",
          [b.book_id, w.id, code, direction, sourceKey, issued.invoices],
        );
        if (prior)
          stale(
            'Stamp duty is already assessed on the policy or its premium invoice.',
          );
      }
    }
    if (sourceType === 'AP_PAYMENT') {
      if (def.family !== 'WITHHOLDING' || direction !== 'OUTPUT')
        no('Use supplier settlement evidence for output withholding.');
      booked = { tax: money(w, row.tax), journal: row.journal };
      sourceKey = 'AP_PAYMENT/' + source + '/WITHHOLDING';
      row.gross = row.base = round(w, new Money(row.base)).toFixed();
    }
    if (sourceType === 'PURCHASE' && def.family === 'VAT') {
      if (direction !== 'INPUT') no('Register purchase VAT as input tax.');
      booked = {
        tax: money(w, row.vat),
        recoverable: money(w, row.recoverable),
        journal: row.journal,
      };
      sourceKey = 'PURCHASE/' + source + '/VAT/' + transaction;
      row.gross = row.total;
    }
    if (sourceType === 'PURCHASE' && def.family === 'WITHHOLDING')
      no('Select the posted supplier payment that withheld the tax.');
    if (
      sourceType !== 'GL' &&
      sourceParties.length &&
      !sourceParties.includes(party)
    )
      stale('The assessment taxpayer must match the posted source.');
    basis = money(w, def.basis === 'INCLUSIVE' ? row.gross : row.base);
  }
  let exemption: null | string = null;
  if (f.exemption) {
    const e = await parent(w, f.exemption, ['EXEMPTION']);
    if (!sourceParties.includes(party))
      stale('The exemption belongs to a different taxpayer from the source.');
    if (
      e.data.rule !== r.id ||
      e.data.code !== code ||
      e.data.party !== party ||
      e.day > taxPoint ||
      e.data.ends < taxPoint
    )
      stale('Exemption does not cover this taxpayer, code and date.');
    exemption = e.id;
  }
  const grossTax = exemption ? new Money(0) : calculateTax(basis, def, w.scale);
  const incremental = grossTax.minus(priorTax),
    amount = incremental.abs();
  const recoverable =
    direction === 'INPUT'
      ? amount
          .mul(def.recoverable)
          .div(100)
          .toDecimalPlaces(
            w.scale,
            taxRounding[def.rounding as keyof typeof taxRounding],
          )
      : new Money(0);
  const mode = choice(
    f.mode,
    ['REGISTER', 'ACCRUE'] as const,
    'accounting treatment',
  );
  if (booked) {
    if (mode !== 'REGISTER')
      stale(
        'This tax is already accounted for in the posted supplier journal. Register the assessment.',
      );
    const role =
      sourceType === 'PURCHASE' ? def.roles.receivable : def.roles.payable;
    const expected = booked.recoverable ?? booked.tax;
    const [posted] = await m.query(
      `SELECT coalesce(sum(CASE WHEN $3 THEN transaction_debit-transaction_credit ELSE transaction_credit-transaction_debit END),0)::text amount
       FROM finance_foundation_lines WHERE journal_id=$1 AND role_code=$2`,
      [booked.journal, role, sourceType === 'PURCHASE'],
    );
    if (new Money(posted.amount).lt(expected))
      stale(
        'The approved statutory role does not reconcile to the posted supplier tax account.',
      );
    if (
      !booked.tax.eq(amount) ||
      (booked.recoverable && !booked.recoverable.eq(recoverable))
    )
      stale(
        'The statutory amount differs from the tax recorded by Accounts Payable. Reconcile the source classification and rate.',
      );
  }
  const lines =
    mode === 'ACCRUE' && !amount.isZero()
      ? direction === 'OUTPUT'
        ? pair(
            w,
            ['VAT', 'WITHHOLDING'].includes(def.family)
              ? def.roles.counterparty
              : def.roles.expense,
            def.roles.payable,
            amount,
          )
        : [
            ...(recoverable.gt(0)
              ? [
                  {
                    role: def.roles.receivable,
                    debit: recoverable.toFixed(),
                    credit: '0',
                    dimensions: v.dimensions,
                  },
                ]
              : []),
            ...(amount.gt(recoverable)
              ? [
                  {
                    role: def.roles.expense,
                    debit: amount.minus(recoverable).toFixed(),
                    credit: '0',
                    dimensions: v.dimensions,
                  },
                ]
              : []),
            {
              role: def.roles.counterparty ?? def.roles.payable,
              debit: '0',
              credit: amount.toFixed(),
              dimensions: v.dimensions,
            },
          ]
      : [];
  return result(
    {
      code,
      sourceType,
      source,
      taxPoint,
      ...(policyVersion ? { policyVersion } : {}),
      sourceKey: sourceKey ?? [sourceType, source, code, direction].join('/'),
      ...(booked ? { bookedJournal: booked.journal } : {}),
      rule: r.id,
      version: r.version,
      party,
      family: def.family,
      basis: basis.toFixed(),
      grossTax: grossTax.toFixed(),
      priorTax: priorTax.toFixed(),
      coveredAssessments,
      ...(profitComputation ? { profitComputation } : {}),
      taxSign: incremental.isNegative() ? -1 : 1,
      direction,
      exemption,
      recoverable: recoverable.toFixed(),
      payable: def.roles.payable,
      receivable: def.roles.receivable,
      mode,
    },
    amount,
    incremental.isNegative()
      ? lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }))
      : lines,
  );
}
async function taxReturn(w: Work) {
  const { f, v, b, m } = w;
  const from = date(f.from),
    end = date(f.end);
  if (from > end || end > v.day) no('Use a completed filing period.');
  const group = await parent(w, f.group, ['TAX_GROUP']);
  if (group.day > from || group.data.ends < end)
    no('The tax group must cover the entire filing period.');
  const previous = f.supersedes
    ? await parent(w, f.supersedes, ['TAX_RETURN'])
    : null;
  if (!previous) {
    const [overlap] = await m.query(
      "SELECT d.id FROM finance_cycle_documents d JOIN finance_cycle_documents g ON g.id::text=d.data->>'group' WHERE d.book_id=$1 AND d.kind='TAX_RETURN' AND d.currency=$2 AND d.id<>$3 AND d.state NOT IN ('REJECTED','WITHDRAWN') AND (d.data->>'from')::date<=$4 AND (d.data->>'end')::date>=$5 AND (g.data->'codes') ?| $6::text[]",
      [b.book_id, v.currency, w.id, end, from, group.data.codes],
    );
    if (overlap)
      stale(
        'Amend the existing return for the overlapping tax codes and period.',
      );
  }
  if (
    previous &&
    (previous.data.from !== from ||
      previous.data.end !== end ||
      previous.data.group !== group.id)
  )
    no('The amendment must relate to the same return.');
  const parts: Fields[] = [],
    chart = await bookChart(m, b);
  let total = new Money(0);
  for (const code of group.data.codes) {
    const rows = await m.query(
      "SELECT id,day::text,data,amount::text FROM finance_cycle_documents WHERE book_id=$1 AND currency=$2 AND day BETWEEN $3 AND $4 AND kind='TAX_ASSESS' AND (state='POSTED' OR state='APPROVED' AND NOT financial) AND data->>'code'=$5 ORDER BY day,id",
      [b.book_id, v.currency, from, end, code],
    );
    const versions = await m.query(
      "SELECT DISTINCT definition#>>'{roles,payable}' payable,definition#>>'{roles,receivable}' receivable FROM finance_statutory_rules WHERE company_id=$1 AND book_id=$2 AND code=$3 AND currency=$4 AND ((starts<=$5 AND ends>=$6) OR id=ANY($7::uuid[])) ORDER BY 1,2",
      [
        b.company_id,
        b.book_id,
        code,
        v.currency,
        end,
        from,
        rows.map((a: CycleDoc) => a.data.rule).filter(Boolean),
      ],
    );
    if (!versions.length)
      stale('No approved tax rule covers the filing period for ' + code + '.');
    const account = (role: string) =>
      chart.roles.find((x) => x.code === role)?.accountCode;
    for (const { payable, receivable } of versions) {
      const matching = rows.filter(
        (a: CycleDoc) =>
          a.data.payable === payable && a.data.receivable === receivable,
      );
      const [gl] = await m.query(
        `SELECT coalesce(sum(CASE WHEN l.account_code=$5 THEN l.transaction_credit-l.transaction_debit ELSE 0 END),0) output,
      coalesce(sum(CASE WHEN l.account_code=$6 THEN l.transaction_debit-l.transaction_credit ELSE 0 END),0) input
      FROM finance_foundation_lines l JOIN finance_foundation_journals j ON j.id=l.journal_id WHERE j.book_id=$1 AND j.mode='LIVE' AND j.transaction_currency=$2 AND j.accounting_date BETWEEN $3 AND $4 AND NOT EXISTS(SELECT 1 FROM finance_cycle_documents d WHERE d.journal_id=j.id AND d.kind IN ('TAX_PAYMENT','TAX_RETURN'))`,
        [
          b.book_id,
          v.currency,
          from,
          end,
          account(payable),
          account(receivable),
        ],
      );
      let output = new Money(0),
        input = new Money(0);
      for (const a of matching) {
        if (a.data.direction === 'OUTPUT')
          output = output.plus(new Money(a.amount).mul(a.data.taxSign ?? 1));
        else input = input.plus(a.data.recoverable);
      }
      parts.push({
        code,
        payable,
        receivable,
        payableAccount: account(payable),
        receivableAccount: account(receivable),
        output: output.toFixed(),
        input: input.toFixed(),
        glOutput: String(gl.output),
        glInput: String(gl.input),
        liability: output.minus(input).toFixed(),
        sources: matching.map((a: CycleDoc) => a.id),
      });
      total = total.plus(output).minus(input);
    }
  }
  // Include other filing groups that share a GL control account in the reconciliation.
  const other = await m.query(
    "SELECT id,data,amount::text FROM finance_cycle_documents WHERE book_id=$1 AND currency=$2 AND day BETWEEN $3 AND $4 AND kind='TAX_ASSESS' AND (state='POSTED' OR state='APPROVED' AND NOT financial) AND NOT ((data->>'code')=ANY($5::text[])) ORDER BY id",
    [b.book_id, v.currency, from, end, group.data.codes],
  );
  const sharedControls: Fields[] = [];
  for (const side of ['output', 'input'] as const) {
    const role = side === 'output' ? 'payableAccount' : 'receivableAccount',
      gl = side === 'output' ? 'glOutput' : 'glInput';
    for (const key of new Set(parts.map((p) => p[role]))) {
      const group = parts.filter((p) => p[role] === key);
      const outside = other.filter((a: CycleDoc) => {
        const roleCode = side === 'output' ? a.data.payable : a.data.receivable;
        return (
          a.data.direction === side.toUpperCase() &&
          chart.roles.some((x) => x.code === roleCode && x.accountCode === key)
        );
      });
      const otherTotal = outside.reduce(
        (a: InstanceType<typeof Money>, x: CycleDoc) =>
          a.plus(
            side === 'output'
              ? new Money(x.amount).mul(x.data.taxSign ?? 1)
              : x.data.recoverable,
          ),
        new Money(0),
      );
      if (outside.length)
        sharedControls.push({
          account: key,
          side,
          amount: otherTotal.toFixed(),
          sources: outside.map((x: CycleDoc) => x.id),
        });
      const sum = group.reduce((a, p) => a.plus(p[side]), otherTotal);
      if (!sum.eq(group[0][gl]))
        stale(
          'Tax register and posted GL differ for ' +
            key +
            ' by ' +
            sum.minus(group[0][gl]).toFixed() +
            '.',
        );
    }
  }
  // Apply refundable input against output in the approved filing group. Post only the change on amendment.
  const offsets: { payable: string; receivable: string; amount: string }[] = [];
  const credits = parts.map((p) => ({
    role: p.receivable,
    remaining: new Money(p.input),
  }));
  for (const part of parts) {
    let due = new Money(part.output);
    for (const credit of credits) {
      const applied = Money.min(due, credit.remaining);
      if (!applied.gt(0)) continue;
      due = due.minus(applied);
      credit.remaining = credit.remaining.minus(applied);
      offsets.push({
        payable: part.payable,
        receivable: credit.role,
        amount: applied.toFixed(),
      });
    }
    part.liability = due.toFixed();
  }
  const deltas = new Map<
    string,
    { payable: string; receivable: string; value: InstanceType<typeof Money> }
  >();
  function add(
    pair: { payable: string; receivable: string; amount: string },
    sign: number,
  ) {
    const key = JSON.stringify([pair.payable, pair.receivable]);
    const prior = deltas.get(key)?.value ?? new Money(0);
    deltas.set(key, {
      payable: pair.payable,
      receivable: pair.receivable,
      value: prior.plus(new Money(pair.amount).mul(sign)),
    });
  }
  offsets.forEach((o) => add(o, 1));
  for (const o of previous?.data.offsets ?? []) add(o, -1);
  const lines = Array.from(deltas.values()).flatMap((o) =>
    o.value.isZero()
      ? []
      : o.value.gt(0)
        ? pair(w, o.payable, o.receivable, o.value)
        : pair(w, o.receivable, o.payable, o.value.abs()),
  );
  return result(
    {
      offsets,
      sharedControls,
      issuer: await statutoryIssuer(w),
      sourceKey: previous
        ? 'amend/' + previous.id
        : [group.id, from, end].join('/'),
      supersedes: previous?.id ?? null,
      root: previous?.data.root ?? previous?.id ?? w.id,
      from,
      end,
      group: group.id,
      parts,
      credit: Money.max(0, total.neg()).toFixed(),
      authority: word(f.authority, 'filing authority'),
    },
    Money.max(0, total),
    lines,
  );
}
export async function publishTaxRule(w: Work, d: CycleDoc) {
  const v = d.data;
  await w.m.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    d.company_id + '/tax/' + v.code,
  ]);
  const [{ version }] = await w.m.query(
    'SELECT coalesce(max(version),0)+1 version FROM finance_statutory_rules WHERE company_id=$1 AND code=$2',
    [d.company_id, v.code],
  );
  await w.m.query(
    'INSERT INTO finance_statutory_rules(id,company_id,book_id,code,kind,starts,ends,currency,version,definition) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
    [
      d.id,
      d.company_id,
      d.book_id,
      v.code,
      v.family,
      d.day,
      v.ends,
      d.currency,
      version,
      v,
    ],
  );
  if (
    v.basis !== 'PROFIT' &&
    ['ALL', 'PREMIUM', 'GROSS_WRITTEN_PREMIUM'].includes(v.applies)
  ) {
    const fraction =
      v.method === 'PERCENT' ? new Money(v.rate).div(100).toFixed() : '0';
    await w.m.query(
      'INSERT INTO taxes(company_id,tax_code,tax_name,tax_rate,is_active,is_default) VALUES($1,$2,$2,$3,true,false) ON CONFLICT(company_id,tax_code) DO NOTHING',
      [d.company_id, v.code, fraction],
    );
  }
  if (
    v.family === 'LEVY' &&
    v.authority === 'TIRA' &&
    v.applies === 'GROSS_WRITTEN_PREMIUM'
  ) {
    const authority = await companyRegulatoryAuthority(w.m, d.company_id);
    const [n] = await w.m.query(
      "SELECT coalesce(max(version_number),0)+1 v FROM regulatory_levy_rules WHERE company_id=$1 AND levy_code='PREMIUM_LEVY'",
      [d.company_id],
    );
    await w.m.query(
      `INSERT INTO regulatory_levy_rules(statutory_rule_id,company_id,authority_profile_id,levy_code,levy_name,basis_type,rate_type,rate_value,currency_code,effective_from,effective_to,version_number,calculation_configuration,rule_snapshot,rule_snapshot_hash,active,created_by)
      VALUES($1,$2,$3,'PREMIUM_LEVY',$4,'GROSS_WRITTEN_PREMIUM',$5,$6,$7,$8,$9,$10,$11,$11,$12,true,$13)`,
      [
        d.id,
        d.company_id,
        authority.id,
        v.code,
        v.method === 'FIXED' ? 'FIXED' : 'PERCENTAGE',
        v.rate,
        d.currency,
        d.day,
        v.ends,
        n.v,
        v,
        hash(v),
        d.maker_user,
      ],
    );
  }
}
