import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DataSource } from 'typeorm';
import { DateTime } from 'luxon';
import { activePostingBook } from '../accounting/general-ledger/finance-book-request';
import { monitor, openCase } from './assurance-register';
import { installed } from './planning-controls';
@Injectable()
export class AssuranceMonitorJob {
  private readonly log = new Logger(AssuranceMonitorJob.name);
  constructor(private readonly db: DataSource) {}
  @Cron('0 10 * * * *')
  async run() {
    if (!(await installed(this.db.manager))) return;
    await this.db.query('SELECT finance_refresh_retention(NULL)');
    const policies = await this.db
      .query(`SELECT s.book_id,s.purpose,s.document,a.company_id,a.timezone FROM finance_assurance_schedules s
    JOIN finance_plan_documents d ON d.id=s.document AND d.state='APPROVED' AND d.body->>'enabled'='true'
    JOIN finance_operating_setups a ON a.book_id=s.book_id AND a.withdrawn_at IS NULL WHERE s.next_run<=(now() AT TIME ZONE a.timezone)::date`);
    for (const p of policies) {
      try {
        await this.db.transaction(async (m) => {
          const b = await activePostingBook(
            m,
            p.company_id,
            'UPDATE',
            p.book_id,
          );
          if (!b) return;
          const today = DateTime.now().setZone(b.timezone).toISODate()!;
          const [s] = await m.query(
            `SELECT s.next_run::text,s.last_run::text,d.body FROM finance_assurance_schedules s JOIN finance_plan_documents d ON d.id=s.document
       WHERE s.book_id=$1 AND s.purpose=$2 AND s.document=$3 AND s.next_run<=$4 FOR UPDATE OF s`,
            [p.book_id, p.purpose, p.document, today],
          );
          if (!s) return;
          const automatic = { subjectId: null, naturalPersonId: null },
            next = DateTime.fromISO(today)
              .plus({ days: s.body.interval })
              .toISODate()!;
          if (p.purpose === 'ACCESS_REVIEW')
            await openCase(m, b, automatic, {
              kind: 'ACCESS_REVIEW',
              reference: 'ACCESS-' + s.next_run,
              title: 'Scheduled finance access review',
              owner: s.body.owner,
              due: next,
              source: p.document,
              details:
                'Review active book mandates and company financial permissions.',
            });
          else {
            const from =
              s.last_run ??
              DateTime.fromISO(s.next_run)
                .minus({ days: s.body.interval })
                .toISODate()!;
            await monitor(m, b, automatic, today, s.body.owner, from);
          }
          await m.query(
            'UPDATE finance_assurance_schedules SET next_run=$3,last_run=$4,last_error=null WHERE book_id=$1 AND purpose=$2',
            [p.book_id, p.purpose, next, today],
          );
        });
      } catch (e) {
        this.log.error('Scheduled finance review failed for ' + p.book_id);
        await this.db.query(
          'UPDATE finance_assurance_schedules SET last_error=$4 WHERE book_id=$1 AND purpose=$2 AND document=$3',
          [
            p.book_id,
            p.purpose,
            p.document,
            e instanceof Error ? e.message.slice(0, 500) : 'Review failed',
          ],
        );
      }
    }
  }
}
