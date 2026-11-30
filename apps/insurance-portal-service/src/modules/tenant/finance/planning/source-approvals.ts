import type { EntityManager } from 'typeorm';
import { PLAN_KINDS } from '@insurance-max/contracts';
import type { FoundationActor } from '../accounting/general-ledger/finance-ledger-foundation.service';
import { kinds as payables } from '../payables/trade-payables/trade-payables.types';
import { kinds as receivables } from '../receivables/customer-accounts/customer-accounts.types';
import { kinds as assets } from '../assets/fixed-assets/fixed-asset.types';
import { journalKinds as cashMovements } from '../cash-bank/cash-bank.types';
import { decide, installed, type DecisionSubject } from './planning-controls';

export const financialApprovalActions = [
  ...PLAN_KINDS,
  'GL_JOURNAL',
  ...payables.map((k) => 'AP_' + k),
  ...receivables.map((k) => 'AR_' + k),
  ...assets.map((k) => 'ASSET_' + k),
  ...[...cashMovements, 'EFT'].map((k) => 'CASH_' + k),
  ...['PACK', 'GROUP', 'MAPPING', 'SHARE', 'TEMPLATE', 'SCHEDULE_INPUT'].map(
    (k) => 'REPORT_' + k,
  ),
];

export async function reviewFinancialSource(
  m: EntityManager,
  actor: FoundationActor,
  subject: DecisionSubject,
  reason: string,
) {
  if (!(await installed(m))) return 0;
  return (await decide(m, subject, actor, true, reason, true)).remaining;
}
