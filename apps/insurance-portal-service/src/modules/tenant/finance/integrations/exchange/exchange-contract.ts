import { BadRequestException, ConflictException } from '@nestjs/common';
import { createPublicKey, verify } from 'node:crypto';
import {
  canonicalFinanceJson,
  financeConfigurationHash,
  isFinanceDate,
} from '../../foundation/finance-configuration/finance-configuration.types';
import { nativeLedgerEvents } from '../../accounting/general-ledger/finance-native-sources';
import type {
  Evidence,
  VoucherLine,
} from '../../accounting/general-ledger/finance-gl-program';
import { Money } from '../../financial-reporting/report-validation';

export interface RuleLine {
  field: string;
  role: string;
  side: 'DEBIT' | 'CREDIT';
}
export interface ImportRow {
  externalKey: string;
  code: string;
  day: string;
  currency: string;
  description: string;
  amounts: Record<string, string>;
  dimensions: Record<string, string>;
  parentKey?: string;
}
export interface EventBatch {
  system: string;
  rows: ImportRow[];
  evidence: Evidence;
  signature?: string;
}
export interface Expectation {
  externalKey: string;
  code: string;
  day: string;
  currency: string;
  amount: string;
}
export const nativeEventCodes = [
  ...nativeLedgerEvents,
  'REINSURANCE_SETTLEMENT_PAID',
  'REFUND_PAID',
  'PREMIUM_BILLED',
  'PREMIUM_RECEIVED',
  'POLICY_CANCELLED',
  'CLAIM_LIABILITY_RECOGNIZED',
  'CLAIM_PAID',
  'COMMISSION_ACCRUED',
  'COMMISSION_PAID',
  'SUPPLIER_INVOICE_APPROVED',
  'ASSET_CAPITALIZED',
  'DEPRECIATION_PROCESSED',
];
export function invalid(message: string): never {
  throw new BadRequestException(message);
}
export function conflict(message: string): never {
  throw new ConflictException(message);
}
export function label(value: unknown, max = 120) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    invalid('Enter a reference or description of the required length.');
  return value.trim();
}
export function code(value: unknown) {
  const result = label(value, 64).toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(result))
    invalid('Use letters, digits and underscores for codes.');
  return result;
}
export function date(value: unknown) {
  if (typeof value !== 'string' || !isFinanceDate(value))
    invalid('Enter a valid accounting date.');
  return value;
}
export function amount(value: unknown, scale: number) {
  if (
    typeof value !== 'string' ||
    !/^\d{1,20}(\.\d{1,12})?$/.test(value) ||
    new Money(value).dp() > scale
  )
    invalid('Use an unsigned decimal amount in the currency precision.');
  return new Money(value);
}
export function publicKey(pem: unknown) {
  try {
    const key = createPublicKey(label(pem, 2048));
    if (key.asymmetricKeyType === 'ed25519')
      return key.export({ format: 'pem', type: 'spki' }).toString();
  } catch {
    // Invalid keys are reported through the validation error below.
  }
  return invalid('Provide an Ed25519 public signing key.');
}
export function verifyBatch(book: string, key: string, b: EventBatch) {
  const message = canonicalFinanceJson({
    book,
    system: b.system,
    rows: b.rows,
    evidence: b.evidence,
  });
  if (
    typeof b.signature !== 'string' ||
    !verify(null, Buffer.from(message), key, Buffer.from(b.signature, 'base64'))
  )
    invalid('The source signature does not match this book and batch.');
}
export function ruleLines(input: unknown): RuleLine[] {
  if (!Array.isArray(input) || input.length < 2 || input.length > 64)
    invalid('Define between two and 64 posting lines.');
  const lines = input.map((x): RuleLine => {
    if (!x || !['DEBIT', 'CREDIT'].includes(x.side))
      invalid('Choose debit or credit for every line.');
    return { field: code(x.field), role: label(x.role, 100), side: x.side };
  });
  if (
    new Set(lines.map((l) => [l.side, l.field].join('/'))).size !==
      lines.length ||
    new Set(lines.map((l) => l.side)).size !== 2
  )
    invalid('Use each amount once per side and define both sides.');
  return lines;
}
export function eventLines(mapping: RuleLine[], r: ImportRow, scale: number) {
  if (
    !r.amounts ||
    typeof r.amounts !== 'object' ||
    Array.isArray(r.amounts) ||
    !r.dimensions ||
    typeof r.dimensions !== 'object' ||
    Array.isArray(r.dimensions)
  )
    invalid('Supply the named amounts and financial dimensions.');
  if (Object.keys(r.amounts).some((k) => !mapping.some((l) => l.field === k)))
    invalid('An imported amount has no approved mapping.');
  let dr = new Money(0),
    cr = new Money(0);
  const lines: VoucherLine[] = [];
  for (const l of mapping) {
    const n = amount(r.amounts[l.field], scale);
    if (n.isZero()) continue;
    if (l.side === 'DEBIT') dr = dr.plus(n);
    else cr = cr.plus(n);
    lines.push({
      role: l.role,
      debit: l.side === 'DEBIT' ? n.toFixed() : '0',
      credit: l.side === 'CREDIT' ? n.toFixed() : '0',
      dimensions: r.dimensions,
    });
  }
  if (!dr.isPositive() || !dr.eq(cr))
    invalid('The mapped debits and credits must balance.');
  return { total: dr.toFixed(), lines };
}
export const rowDigest = (row: ImportRow) => financeConfigurationHash(row);
