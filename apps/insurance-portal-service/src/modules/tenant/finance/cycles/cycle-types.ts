import { BadRequestException, ConflictException } from '@nestjs/common';
import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import type { CycleKind } from '@insurance-max/contracts';
import {
  FINANCE_UUID,
  isFinanceDate,
} from '../foundation/finance-configuration/finance-configuration.types';
import {
  bookChart,
  type ActivePostingBook,
} from '../accounting/general-ledger/finance-book-request';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import type {
  Evidence,
  VoucherLine,
} from '../accounting/general-ledger/finance-gl-program';

export const Money = Decimal.clone({ precision: 52 });
export type Fields = Record<string, any>;
export type CycleInput = {
  kind: CycleKind;
  reference: string;
  day: string;
  currency: string;
  evidence: Evidence;
  dimensions: Record<string, string>;
  fields: Fields;
};
export interface CycleDoc {
  id: string;
  book_id: string;
  company_id: string;
  kind: CycleKind;
  reference: string;
  day: string;
  currency: string;
  amount: string;
  data: Fields;
  input: CycleInput;
  digest: string;
  financial: boolean;
  maker: string;
  maker_user: string;
  state: string;
  candidate_id: string | null;
  journal_id: string | null;
}
export interface Work {
  m: EntityManager;
  b: ActivePostingBook;
  a: FoundationActor;
  id: string;
  v: CycleInput;
  f: Fields;
  scale: number;
}
export interface Plan {
  data: Fields;
  amount: string;
  lines: VoucherLine[];
}
export const no = (s: string): never => {
  throw new BadRequestException(s);
};
export const stale = (s: string): never => {
  throw new ConflictException(s);
};
export function word(v: unknown, label: string, max = 150) {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    no('Enter a valid ' + label + '.');
  return (v as string).trim();
}
export function uid(v: unknown, label: string) {
  const n = word(v, label, 38);
  if (!FINANCE_UUID.test(n)) no('Select a valid ' + label + '.');
  return n;
}
export function date(v: unknown) {
  if (typeof v !== 'string' || !isFinanceDate(v))
    no('Enter a valid accounting date.');
  return v as string;
}
export function choice<T extends string>(
  v: unknown,
  choices: readonly T[],
  label: string,
) {
  if (!choices.includes(v as T)) no('Select a valid ' + label + '.');
  return v as T;
}
export function dec(
  v: unknown,
  scale: number,
  options: { zero?: boolean; signed?: boolean } = {},
) {
  if (
    !['number', 'string'].includes(typeof v) ||
    !/^[-]?\d{1,24}(?:\.\d{1,12})?$/.test(String(v))
  )
    no('Enter a finite decimal amount.');
  const n = new Money(String(v));
  if (
    n.dp() > scale ||
    (!options.signed && n.isNegative()) ||
    (!options.zero && n.isZero())
  )
    no('Amount is outside the currency precision or allowed range.');
  return n;
}
export function list(v: unknown, label: string) {
  if (!Array.isArray(v) || !v.length || v.length > 500)
    no('Enter between one and 500 ' + label + '.');
  return v as any[];
}
export function money(w: Work, v: unknown) {
  return dec(v, w.scale);
}
export function round(w: Work, v: Decimal) {
  return v.toDecimalPlaces(w.scale, Decimal.ROUND_HALF_UP);
}
export async function one(
  w: Pick<Work, 'm'>,
  sql: string,
  args: unknown[],
  label: string,
) {
  const rows = await w.m.query(sql, args);
  if (rows.length !== 1)
    stale('Select one current ' + label + ' in this book.');
  return rows[0];
}
export async function parent(
  w: Work,
  id: unknown,
  kinds: CycleKind[],
  currency = true,
): Promise<CycleDoc> {
  const d = await one(
    w,
    "SELECT *,day::text FROM finance_cycle_documents WHERE book_id=$1 AND id=$2 AND kind=ANY($3) AND state IN ('APPROVED','POSTED') AND (NOT financial OR state='POSTED') AND day<=$4 FOR SHARE",
    [w.b.book_id, uid(id, 'source document'), kinds, w.v.day],
    'approved source document',
  );
  if (currency && d.currency !== w.v.currency)
    stale('Use the currency of the source document.');
  return d;
}
export async function used(
  w: Work,
  origin: string,
  kinds: CycleKind[],
  field = 'amount',
) {
  if (!['amount', 'quantity', 'cost'].includes(field))
    no('Invalid balance column.');
  const [r] = await w.m.query(
    `SELECT coalesce(sum(${field === 'amount' ? 'amount' : "(data->>'" + field + "')::numeric"}),0)::text total FROM finance_cycle_documents WHERE book_id=$1 AND id<>$2 AND kind=ANY($3) AND data->>'origin'=$4 AND state NOT IN ('REJECTED','WITHDRAWN')`,
    [w.b.book_id, w.id, kinds, origin],
  );
  return new Money(r.total);
}
export async function mapping(w: Work) {
  return (await parent(w, w.f.policy, ['ACCOUNT_POLICY'], false)).data
    .roles as Record<string, string>;
}
export function pair(
  w: Work,
  debit: string,
  credit: string,
  value: Decimal,
  dimensions = w.v.dimensions,
): VoucherLine[] {
  if (!debit || !credit || debit === credit)
    no('Select distinct approved debit and credit roles.');
  return [
    { role: debit, debit: value.toFixed(), credit: '0', dimensions },
    { role: credit, debit: '0', credit: value.toFixed(), dimensions },
  ];
}
export function result(
  data: Fields,
  amount: Decimal | string = '0',
  lines: VoucherLine[] = [],
): Plan {
  return {
    data,
    amount: typeof amount === 'string' ? amount : amount.toFixed(),
    lines,
  };
}
export async function settlement(w: Work) {
  const r = await one(
    w,
    "SELECT id,role,branch,currency,account_code FROM finance_cb_accounts WHERE id=$1 AND book_id=$2 AND active AND kind IN ('BANK','WALLET') AND starts<=$3 FOR SHARE",
    [uid(w.f.bank, 'bank account'), w.b.book_id, w.v.day],
    'active bank account',
  );
  if (r.currency !== w.v.currency || r.branch !== w.v.dimensions.BRANCH)
    stale('Use the bank account currency and branch.');
  return r;
}
export async function roleMap(
  w: Work,
  requested: Fields,
  allowed: Record<string, readonly string[]>,
) {
  const chart = await bookChart(w.m, w.b);
  const roles: Record<string, string> = {};
  for (const [semantic, code] of Object.entries(requested ?? {})) {
    const r = chart.roles.find((x) => x.code === code);
    if (
      !r ||
      !allowed[semantic]?.includes(r.accountType) ||
      !chart.accounts.some((a) => a.code === r.accountCode && a.posting)
    )
      no('Select an eligible posting role for ' + semantic + '.');
    roles[semantic] = code as string;
  }
  if (!Object.keys(roles).length) no('Choose at least one accounting role.');
  return roles;
}
export async function event(w: Work, action: string, details: Fields = {}) {
  await w.m.query(
    'INSERT INTO finance_cycle_events(book_id,document_id,action,actor,details) VALUES($1,$2,$3,$4,$5)',
    [w.b.book_id, w.id, action, w.a.naturalPersonId, details],
  );
}
