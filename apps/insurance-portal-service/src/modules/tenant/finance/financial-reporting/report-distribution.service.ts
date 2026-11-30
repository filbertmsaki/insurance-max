import {
  FinancialReportAutomation,
  scheduleEnd,
} from './report-automation.service';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { MailService } from '../../../shared/mail/mail.service';

@Injectable()
export class FinancialReportDistribution {
  constructor(
    private readonly db: DataSource,
    private readonly mail: MailService,
    private readonly config: ConfigService,
    private readonly automation: FinancialReportAutomation,
  ) {}
  async run(now = new Date()) {
    const [{ installed }] = await this.db.query(
      "SELECT to_regclass('public.finance_fr_schedules') IS NOT NULL installed",
    );
    if (!installed) return;
    await this.automation.prepareDue(now);
    await this.db.transaction(async (m) => {
      // Each recipient receives a distinct approved revision once, even after the schedule advances.
      await m.query(`INSERT INTO finance_fr_deliveries(schedule_id,report_id,recipient,period_start)
        SELECT DISTINCT s.id,newer.id,earlier.recipient,earlier.period_start FROM finance_fr_deliveries earlier
        JOIN finance_fr_schedules s ON s.id=earlier.schedule_id AND s.active
        JOIN finance_fr_documents old ON old.id=earlier.report_id
        JOIN finance_fr_documents newer ON newer.book_id=old.book_id AND newer.kind=old.kind AND newer.name=old.name
          AND newer.starts=old.starts AND newer.ends=old.ends AND newer.version>old.version AND newer.state='APPROVED'
        WHERE earlier.recipient=ANY(s.recipients) AND NOT EXISTS(SELECT 1 FROM finance_fr_deliveries sent WHERE sent.schedule_id=s.id AND sent.report_id=newer.id AND sent.recipient=earlier.recipient)
        ORDER BY 1,2,3 LIMIT 500 ON CONFLICT DO NOTHING`);
      const due = await m.query(
        `SELECT s.*,d.id report,n.ends::text ends FROM finance_fr_schedules s
        CROSS JOIN LATERAL (SELECT ${scheduleEnd} ends)n
        JOIN LATERAL (SELECT p.id FROM finance_fr_documents p WHERE p.book_id=s.book_id AND p.state='APPROVED'
          AND p.kind=s.source_kind AND p.payload#>>'{pack,currency}'=s.currency AND (s.group_name IS NULL OR p.payload#>>'{input,name}'=s.group_name) AND p.starts=s.period_start AND p.ends=n.ends
          ORDER BY p.reviewed_at DESC,p.version DESC LIMIT 1)d ON true
        WHERE s.active AND n.ends<($1::timestamptz AT TIME ZONE s.timezone)::date ORDER BY s.period_start,s.id LIMIT 100 FOR UPDATE OF s SKIP LOCKED`,
        [now],
      );
      for (const s of due) {
        await m.query(
          'INSERT INTO finance_fr_deliveries(schedule_id,report_id,recipient,period_start) SELECT $1,$2,u,$3 FROM unnest($4::uuid[]) u ON CONFLICT DO NOTHING',
          [s.id, s.report, s.period_start, s.recipients],
        );
        await m.query(
          'UPDATE finance_fr_schedules SET period_start=$2::date+1 WHERE id=$1',
          [s.id, s.ends],
        );
      }
    });
    for (let i = 0; i < 100; i++) {
      const job = await this.db.transaction(async (m) => {
        const [j] = await m.query(
          `SELECT d.id,d.report_id,d.recipient,d.attempts,s.id schedule_id,s.source_kind,s.book_id,s.company_id,s.section,s.template_id,s.format,u.email,p.version,EXISTS(SELECT 1 FROM finance_fr_deliveries older JOIN finance_fr_documents previous ON previous.id=older.report_id WHERE older.schedule_id=d.schedule_id AND older.recipient=d.recipient AND older.period_start=d.period_start AND previous.version<p.version) corrected,
          EXISTS(SELECT 1 FROM company_users cu JOIN finance_foundation_identity_bindings f ON f.source_user_id=cu.user_id AND f.source_company_id=cu.company_id WHERE cu.company_id=s.company_id AND cu.user_id=d.recipient AND cu.status='active'
            AND EXISTS(SELECT 1 FROM finance_foundation_authorities a WHERE a.book_id=f.book_id AND a.subject_id=f.subject_id AND a.natural_person_id=f.natural_person_id AND a.capability='READ' AND a.revoked_at IS NULL AND a.valid_from<=now() AND (a.valid_to IS NULL OR a.valid_to>now())) AND f.book_id=s.book_id AND f.revoked_at IS NULL AND f.valid_from<=now() AND (f.valid_to IS NULL OR f.valid_to>now())) AND u.status='active' AND u.deleted_at IS NULL AS eligible
          FROM finance_fr_deliveries d JOIN finance_fr_schedules s ON s.id=d.schedule_id JOIN users u ON u.id=d.recipient JOIN finance_fr_documents p ON p.id=d.report_id
          WHERE s.active AND d.status IN ('PENDING','RETRY') AND d.retry_at<=$1 ORDER BY d.retry_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
          [now],
        );
        if (!j) return;
        await m.query(
          "UPDATE finance_fr_deliveries SET status=$2,attempts=attempts+1,retry_at=$3::timestamptz+interval '15 minutes' WHERE id=$1",
          [j.id, j.eligible ? 'SENDING' : 'SKIPPED', now],
        );
        return j;
      });
      if (!job) break;
      if (!job.eligible) continue;
      try {
        if (
          !(await this.automation.canRead(
            job.recipient,
            job.company_id,
            job.schedule_id,
            job.source_kind,
            job.section,
          ))
        ) {
          await this.db.query(
            "UPDATE finance_fr_deliveries SET status='SKIPPED',last_error='Reporting authority unavailable' WHERE id=$1 AND status='SENDING'",
            [job.id],
          );
          continue;
        }
      } catch {
        await this.db.query(
          "UPDATE finance_fr_deliveries SET status='RETRY',retry_at=$2::timestamptz+interval '10 minutes',last_error='Could not verify reporting authority' WHERE id=$1 AND status='SENDING'",
          [job.id, now],
        );
        continue;
      }
      const params = new URLSearchParams({
        book: job.book_id,
        doc: job.report_id,
        view: job.section,
        format: job.format,
        ...(job.template_id ? { template: job.template_id } : {}),
      });
      const portal =
        this.config.get<string>('app.frontendUrl') ??
        this.config.get<string>('FRONTEND_URL') ??
        '';
      const link =
        portal.replace(/\/$/, '') +
        '/apps/finance/financial-reporting?' +
        params.toString();
      try {
        await this.mail.sendMail({
          to: job.email,
          subject: job.corrected
            ? 'Corrected financial report available · version ' + job.version
            : 'Approved financial report available',
          text:
            'Open Financial Reporting in Insurance Max to download your approved ' +
            job.format +
            ' report. ' +
            link,
          messageId: '<' + job.id + '@insurance-max>',
        });
      } catch (e) {
        const explicit =
          Number((e as { responseCode?: number })?.responseCode) >= 400 ||
          ['ECONNREFUSED', 'EDNS', 'EAUTH', 'EENVELOPE'].includes(
            (e as { code?: string })?.code ?? '',
          );
        await this.db.query(
          "UPDATE finance_fr_deliveries SET status=$2,last_error=$3,retry_at=$4::timestamptz+interval '10 minutes' WHERE id=$1 AND status='SENDING'",
          [
            job.id,
            explicit ? 'RETRY' : 'UNCERTAIN',
            explicit
              ? 'Mail server rejected delivery'
              : 'Check transport acknowledgement before retrying',
            now,
          ],
        );
        continue;
      }
      await this.db.query(
        "UPDATE finance_fr_deliveries SET status='DELIVERED',delivered_at=now(),last_error=NULL WHERE id=$1 AND status='SENDING'",
        [job.id],
      );
    }
    await this.db.query(
      "UPDATE finance_fr_deliveries SET status='UNCERTAIN',last_error='Worker interrupted. Verify transport acknowledgement.' WHERE status='SENDING' AND retry_at<$1",
      [now],
    );
  }
}
