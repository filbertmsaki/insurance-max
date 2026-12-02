import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import Decimal from 'decimal.js';
import type { EntityManager } from 'typeorm';
import type { ApprovalBand } from '@insurance-max/contracts';
import {
  FINANCE_UUID,
  isFinanceDate,
} from '../foundation/finance-configuration/finance-configuration.types';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';

export const Money = Decimal.clone({ precision: 48 });
export function bad(message: string): never {
  throw new BadRequestException(message);
}
export function conflict(message: string): never {
  throw new ConflictException(message);
}
export function label(v: unknown, name: string, max = 200): string {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > max)
    bad('Enter a valid ' + name + '.');
  return v.trim();
}
export function id(v: unknown): string {
  if (typeof v !== 'string' || !FINANCE_UUID.test(v))
    bad('Select an existing record.');
  return v;
}
export function day(v: unknown): string {
  if (typeof v !== 'string' || !isFinanceDate(v)) bad('Choose a valid date.');
  return v;
}
export function amount(v: unknown, scale = 12, signed = false): string {
  if (typeof v !== 'string' || !/^-?\d{1,24}(\.\d{1,12})?$/.test(v))
    bad('Enter a decimal amount.');
  const n = new Money(v);
  if (n.dp() > scale || (!signed && n.isNegative()))
    bad('Check the currency precision and amount.');
  return n.toFixed();
}
export function options<T extends string>(
  v: unknown,
  choices: readonly T[],
): T {
  if (!choices.includes(v as T))
    bad('Select one of ' + choices.join(', ') + '.');
  return v as T;
}
export const sum = (xs: Decimal.Value[]) =>
  xs.reduce<Decimal>((a, x) => a.plus(x), new Money(0));
export function bands(value: unknown, scale: number): ApprovalBand[] {
  if (!Array.isArray(value) || !value.length || value.length > 30)
    bad('Enter the approval bands in ascending order.');
  let floor = new Money(-1);
  return value.map((b, i) => {
    if (!b || !Array.isArray(b.roles) || !b.roles.length || b.roles.length > 8)
      bad('Each band needs approval roles.');
    const roles = b.roles.map((r: unknown) => label(r, 'mandate role', 80));
    if (new Set(roles).size !== roles.length) bad('Use distinct role levels.');
    const maximum = b.maximum === null ? null : amount(b.maximum, scale);
    if (maximum === null ? i !== value.length - 1 : floor.gte(maximum))
      bad('Order inclusive approval maxima from smallest to largest.');
    if (maximum !== null) floor = new Money(maximum);
    return { maximum, roles };
  });
}
export function approvalRoles(bands: ApprovalBand[], total: string) {
  return (
    bands.find((b) => b.maximum === null || new Money(total).lte(b.maximum))
      ?.roles ?? conflict('The amount exceeds every approved authority band.')
  );
}
export async function installed(m: EntityManager) {
  const [r] = await m.query(
    "SELECT to_regclass('public.finance_plan_documents') IS NOT NULL ready",
  );
  return r.ready as boolean;
}
export interface DecisionSubject {
  book: string;
  source: string;
  action: string;
  route?: string;
  day: string;
  currency: string;
  amount: string;
  branch?: string | null;
  maker: string;
}
export async function event(
  m: EntityManager,
  s: Pick<DecisionSubject, 'book' | 'source' | 'action'> &
    Partial<DecisionSubject>,
  a: { subjectId: string | null; naturalPersonId: string | null },
  action: string,
  prev: string | null,
  next: string | null,
  reason: string,
  role?: string,
  evidence?: unknown,
) {
  await m.query(
    `INSERT INTO finance_control_events(book_id,source,kind,action,previous,next_state,actor,person,role_code,amount,currency,reason,evidence)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb)`,
    [
      s.book,
      s.source,
      s.action,
      action,
      prev,
      next,
      a.subjectId,
      a.naturalPersonId,
      role ?? null,
      s.amount ?? null,
      s.currency ?? null,
      reason,
      JSON.stringify(evidence ?? null),
    ],
  );
}
export async function requireTransactionBranch(
  m: EntityManager,
  book: string,
  currency: string,
  action: string,
  date: string,
  branch?: string | null,
) {
  if (branch || !['REQUEST', 'OVERRIDE'].includes(action)) return;
  const [local] = await m.query(
    "SELECT 1 FROM finance_plan_documents WHERE book_id=$1 AND kind='MATRIX' AND state='APPROVED' AND branch IS NOT NULL AND currency=$2 AND body->>'action'=$3 AND day<=$4 AND (body->>'until' IS NULL OR (body->>'until')::date>=$4) LIMIT 1",
    [book, currency, action, date],
  );
  if (local)
    bad(
      'Select the transaction branch to determine the effective approval limit.',
    );
}
export async function matrix(m: EntityManager, s: DecisionSubject) {
  const [pinned] = await m.query(
    'SELECT rule_id FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND action=$3 ORDER BY stage LIMIT 1',
    [s.book, s.source, s.action],
  );
  if (pinned)
    return (
      await m.query(
        'SELECT id,body,branch FROM finance_plan_documents WHERE book_id=$1 AND id=$2',
        [s.book, pinned.rule_id],
      )
    )[0];
  await requireTransactionBranch(
    m,
    s.book,
    s.currency,
    s.action,
    s.day,
    s.branch,
  );
  const [rule] = await m.query(
    `SELECT id,body,branch FROM finance_plan_documents WHERE book_id=$1 AND kind='MATRIX' AND state='APPROVED' AND currency=$2
    AND body->>'action'=$3 AND day<=$4 AND (body->>'until' IS NULL OR (body->>'until')::date>=$4)
    AND (branch IS NULL OR branch=$5) ORDER BY (branch IS NOT NULL) DESC,day DESC,created_at DESC LIMIT 1`,
    [s.book, s.currency, s.route ?? s.action, s.day, s.branch ?? null],
  );
  return rule;
}
export async function assertCurrentVotes(m: EntityManager, s: DecisionSubject) {
  const [expired] = await m.query(
    `SELECT 1 FROM finance_control_steps v JOIN finance_approval_mandates leaf ON leaf.id=v.mandate_id
    JOIN finance_approval_mandates root ON root.id=coalesce(leaf.delegated_from_id,leaf.id)
    WHERE v.book_id=$1 AND v.source=$2 AND v.action=$3 AND v.decision='APPROVED' AND (
    leaf.state<>'ENABLED' OR root.state<>'ENABLED' OR leaf.revoked_at IS NOT NULL OR root.revoked_at IS NOT NULL
    OR now()<leaf.valid_from OR now()<root.valid_from OR leaf.valid_to<=now() OR root.valid_to<=now()
    OR leaf.max_amount<v.amount OR root.max_amount<leaf.max_amount OR leaf.role_code<>v.role_code OR leaf.currency<>v.currency
    OR root.role_code<>leaf.role_code OR root.currency<>leaf.currency OR leaf.natural_person_id<>v.person OR root.natural_person_id<>v.represented_person) LIMIT 1`,
    [s.book, s.source, s.action],
  );
  if (expired)
    conflict(
      'An earlier approval mandate changed. Withdraw and resubmit this transaction for fresh approval.',
    );
}
async function decisionStep(
  m: EntityManager,
  s: DecisionSubject,
  a: FoundationActor,
  approve: boolean,
  optional: boolean,
  lock: boolean,
) {
  const rule = await matrix(m, s);
  if (!rule && optional) return { remaining: 0, configured: false };
  if (s.maker === a.naturalPersonId)
    throw new ForbiddenException(
      'An independent person must review this transaction.',
    );
  const roles = rule
    ? approvalRoles(rule.body.bands, s.amount)
    : ['BOOK_REVIEWER'];
  const votes = await m.query(
    'SELECT * FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND action=$3 ORDER BY stage',
    [s.book, s.source, s.action],
  );
  if (rule && votes.length) await assertCurrentVotes(m, s);
  const prior = votes.find(
    (v: { person: string }) => v.person === a.naturalPersonId,
  );
  if (prior && prior.decision !== (approve ? 'APPROVED' : 'REJECTED'))
    conflict('This reviewer already recorded a different decision.');
  if (prior || votes.length >= roles.length)
    return {
      remaining: Math.max(0, roles.length - votes.length),
      configured: !!rule,
    };
  const role = roles[votes.length];
  let mandateId: string | null = null,
    represented: string | null = null;
  if (rule) {
    const representedBefore = votes.flatMap(
      (v: { person: string; represented_person: string | null }) => [
        v.person,
        v.represented_person ?? v.person,
      ],
    );
    if (representedBefore.includes(a.naturalPersonId))
      throw new ForbiddenException('A represented reviewer cannot vote again.');
    const [mandate] = await m.query(
      `SELECT leaf.id,root.natural_person_id represented FROM finance_approval_mandates leaf JOIN finance_approval_mandates root ON root.id=coalesce(leaf.delegated_from_id,leaf.id)
      AND root.delegated_from_id IS NULL AND (leaf.book_id,leaf.role_code,leaf.currency)=(root.book_id,root.role_code,root.currency)
      WHERE leaf.book_id=$1 AND leaf.subject_id=$2 AND leaf.natural_person_id=$3 AND leaf.role_code=$4 AND leaf.currency=$5
      AND leaf.max_amount>=$6 AND root.max_amount>=leaf.max_amount AND root.natural_person_id<>ALL($7::uuid[])
      AND leaf.state='ENABLED' AND root.state='ENABLED' AND leaf.revoked_at IS NULL AND root.revoked_at IS NULL
      AND root.valid_from<=leaf.valid_from AND (root.valid_to IS NULL OR (leaf.valid_to IS NOT NULL AND leaf.valid_to<=root.valid_to))
      AND leaf.valid_from<=now() AND root.valid_from<=now() AND (leaf.valid_to IS NULL OR leaf.valid_to>now()) AND (root.valid_to IS NULL OR root.valid_to>now()) ${lock ? 'FOR SHARE OF leaf,root' : ''}`,
      [
        s.book,
        a.subjectId,
        a.naturalPersonId,
        role,
        s.currency,
        s.amount,
        [s.maker, ...representedBefore],
      ],
    );
    if (!mandate)
      throw new ForbiddenException(
        'This approval level requires a current ' + role + ' mandate.',
      );
    mandateId = mandate.id;
    represented = mandate.represented;
  }
  const remaining = approve ? roles.length - votes.length - 1 : 0;
  return {
    remaining,
    configured: !!rule,
    step: {
      stage: votes.length + 1,
      ruleId: rule?.id ?? null,
      role,
      mandateId,
      represented,
    },
  };
}
export async function canReviewDecision(
  m: EntityManager,
  s: DecisionSubject,
  a: FoundationActor,
  optional = false,
) {
  try {
    const result = await decisionStep(m, s, a, true, optional, false);
    return !!result.step || (optional && !result.configured);
  } catch (error) {
    if (
      error instanceof ForbiddenException ||
      error instanceof ConflictException ||
      error instanceof BadRequestException
    )
      return false;
    throw error;
  }
}
export async function decide(
  m: EntityManager,
  s: DecisionSubject,
  a: FoundationActor,
  approve: boolean,
  reason: string,
  optional = false,
  otherStages = 0,
) {
  const { remaining, configured, step } = await decisionStep(
    m,
    s,
    a,
    approve,
    optional,
    true,
  );
  if (!step) return { remaining, configured };
  const { stage, ruleId, role, mandateId, represented } = step;
  await m.query(
    `INSERT INTO finance_control_steps(book_id,source,action,stage,rule_id,person,actor,role_code,decision,reason,amount,currency,mandate_id,represented_person) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      s.book,
      s.source,
      s.action,
      stage,
      ruleId,
      a.naturalPersonId,
      a.subjectId,
      role,
      approve ? 'APPROVED' : 'REJECTED',
      reason,
      s.amount,
      s.currency,
      mandateId,
      represented,
    ],
  );
  await event(
    m,
    s,
    a,
    approve ? 'APPROVE' : 'REJECT',
    'PENDING',
    approve ? (remaining || otherStages ? 'PENDING' : 'APPROVED') : 'REJECTED',
    reason,
    role,
  );
  return { remaining, configured };
}

export async function requirePaymentExecutor(
  m: EntityManager,
  subject: DecisionSubject,
  actor: FoundationActor,
  reviewer?: string,
) {
  if (!(await installed(m))) return false;
  const rule = await matrix(m, subject);
  if (!rule) return false;
  await assertCurrentVotes(m, subject);
  const approved = await m.query(
    "SELECT person,represented_person FROM finance_control_steps WHERE book_id=$1 AND source=$2 AND action=$3 AND decision='APPROVED'",
    [subject.book, subject.source, subject.action],
  );
  if (approved.length !== approvalRoles(rule.body.bands, subject.amount).length)
    conflict(
      'Complete the effective payment approval matrix before execution.',
    );
  if (
    subject.maker === actor.naturalPersonId ||
    reviewer === actor.naturalPersonId ||
    approved.some((v: { person: string; represented_person: string }) =>
      [v.person, v.represented_person].includes(actor.naturalPersonId),
    )
  )
    throw new ForbiddenException(
      'An independent payment executor is required.',
    );
  const [executor] = await m.query(
    "SELECT id FROM finance_approval_mandates WHERE book_id=$1 AND subject_id=$2 AND natural_person_id=$3 AND role_code='PAYMENT_EXECUTOR' AND delegated_from_id IS NULL AND currency=$4 AND max_amount>=$5 AND state='ENABLED' AND revoked_at IS NULL AND valid_from<=now() AND (valid_to IS NULL OR valid_to>now()) FOR SHARE",
    [
      subject.book,
      actor.subjectId,
      actor.naturalPersonId,
      subject.currency,
      subject.amount,
    ],
  );
  if (!executor)
    throw new ForbiddenException(
      'An active payment execution mandate is required for this amount.',
    );
  return true;
}
