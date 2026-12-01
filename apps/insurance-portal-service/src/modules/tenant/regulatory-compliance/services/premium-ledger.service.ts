import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';

import { DecimalUtil } from '../../../shared/finance/decimal.util';
import { PremiumLedgerEntry } from '../entities/premium-ledger-entry.entity';
import { createHash } from 'node:crypto';

@Injectable()
export class PremiumLedgerService {
  constructor(
    @InjectRepository(PremiumLedgerEntry)
    private readonly ledgerRepository: Repository<PremiumLedgerEntry>,
  ) {}

  createEntry(entry: Partial<PremiumLedgerEntry>) {
    return this.ledgerRepository.save(this.ledgerRepository.create(entry));
  }

  async summarizeGrossPremium(
    companyId: string,
    periodStart: string,
    periodEnd: string,
    currency?: string,
    manager: EntityManager = this.ledgerRepository.manager,
  ) {
    // Issued versions keep the original premium even after an endorsement or cancellation.
    const rows: {
      id: string;
      policy: string | null;
      day: string;
      currency: string;
      amount: string | null;
      conflict: boolean;
    }[] = await manager.query(
      `WITH native AS (
           SELECT v.id,p.id policy,t.id AS transaction_id,v.version_type kind,
               CASE WHEN v.version_type='NEW_BUSINESS' THEN p.issue_date ELSE v.effective_from END AS day,
               coalesce(t.currency_code,p.currency) currency,
               CASE WHEN v.version_type IN ('NEW_BUSINESS','RENEWAL') THEN (v.policy_snapshot#>>'{totals,basicPremium}')::numeric
                    WHEN v.version_type='CANCELLATION' THEN -(t.pricing_snapshot->>'unearnedPremium')::numeric
                    WHEN v.version_type='ENDORSEMENT' THEN t.net_premium_difference-t.tax_difference-coalesce((t.pricing_snapshot->>'chargeDifference')::numeric,0) END amount
           FROM policy_versions v JOIN policies p ON p.company_id=v.company_id AND p.id=v.policy_id
           LEFT JOIN policy_transactions t ON t.company_id=v.company_id AND t.id=v.policy_transaction_id
           WHERE v.company_id=$1 AND v.version_type IN ('NEW_BUSINESS','RENEWAL','CANCELLATION','ENDORSEMENT')
             AND (v.version_type='NEW_BUSINESS' AND v.version_number=1 AND v.regulatory_reference IS NOT NULL
                  OR t.stage='APPLIED' AND t.target_policy_version_id=v.id)
         ), events AS (SELECT * FROM native WHERE day BETWEEN $2 AND $3 AND ($4::text IS NULL OR currency=$4)),
         prior AS (SELECT * FROM premium_ledger_entries WHERE company_id=$1),
         links AS (SELECT e.id event,l.id legacy,(l.currency<>e.currency OR l.gross_written_premium IS DISTINCT FROM e.amount OR l.transaction_date IS DISTINCT FROM e.day OR l.status<>'POSTED') AS mismatch FROM native e JOIN prior l ON l.entry_type NOT IN ('REVERSAL','MANUAL_ADJUSTMENT','CANCELLATION_CHARGE') AND
           (l.source_id IN (e.id,e.transaction_id) OR (e.kind='NEW_BUSINESS' AND l.entry_type='NEW_POLICY' AND (l.source_id=e.policy OR l.policy_id=e.policy)))),
         source AS (
           SELECT e.id,e.policy,e.day,e.currency,e.amount,
             EXISTS(SELECT 1 FROM links x WHERE x.event=e.id AND x.mismatch)
             OR (SELECT count(*) FROM links x WHERE x.event=e.id)>1 AS conflict FROM events e
           UNION ALL
           SELECT l.id,l.policy_id,l.transaction_date,l.currency,l.gross_written_premium,
             EXISTS(SELECT 1 FROM links x WHERE x.legacy=l.id AND x.mismatch) OR EXISTS(SELECT 1 FROM events e WHERE e.currency=l.currency AND (l.policy_id=e.policy OR l.policy_id IS NULL)
               AND l.entry_type NOT IN ('REVERSAL','MANUAL_ADJUSTMENT','CANCELLATION_CHARGE')
               AND (l.policy_id IS NOT NULL OR l.source_id IS NULL)) FROM prior l
           WHERE l.status='POSTED' AND l.transaction_date BETWEEN $2 AND $3 AND ($4::text IS NULL OR l.currency=$4)
             AND (NOT EXISTS(SELECT 1 FROM links x WHERE x.legacy=l.id) OR EXISTS(SELECT 1 FROM links x WHERE x.legacy=l.id AND x.mismatch)))
         SELECT id,policy,day::text,currency,amount::text,conflict FROM source ORDER BY day,id`,
      [companyId, periodStart, periodEnd, currency ?? null],
    );
    if (!currency && new Set(rows.map((row) => row.currency)).size > 1)
      throw new BadRequestException(
        'Select a reporting currency for this premium population.',
      );
    if (rows.some((row) => row.conflict || row.amount === null))
      throw new ConflictException(
        'Reconcile the original policy version, premium amount and imported ledger references before calculating this return.',
      );
    const population = rows.map(({ id, policy, day, currency, amount }) => ({
      id,
      policy,
      day,
      currency,
      amount,
    }));
    return {
      gross_premium: DecimalUtil.money(
        rows.reduce((sum, row) => sum.plus(row.amount!), DecimalUtil.value(0)),
      ),
      population,
      populationHash: createHash('sha256')
        .update(JSON.stringify(population))
        .digest('hex'),
    };
  }
}
