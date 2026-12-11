import { connector } from '../integrations/payment-providers/signed-collection-gateway';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DataSource, type EntityManager } from 'typeorm';
import { canonicalFinanceJson } from '../foundation/finance-configuration/finance-configuration.types';
import { stale, type Fields } from './cycle-types';

interface Envelope {
  id: string;
  company_id: string;
  mode: 'SANDBOX' | 'PROVIDER';
  payload: Fields;
  digest: string;
}
interface Ack {
  id: string;
  digest: string;
  code: string;
  channel: string;
  reference?: string;
}
const sign = (secret: Buffer | string, raw: string) =>
  createHmac('sha256', secret).update(raw).digest('hex');

export async function approvedFiscalConnection(
  m: EntityManager,
  book: string,
  company: string,
) {
  const [configured] = await m.query(
    "SELECT alias,state FROM finance_exchange_channels WHERE book_id=$1 AND purpose='FISCAL' AND state IN ('ACTIVE','SUSPENDED') ORDER BY (state='ACTIVE') DESC, id LIMIT 1",
    [book],
  );
  const connection = configured
    ? configured.state === 'ACTIVE' && connector(configured.alias, company)
    : {
        url: process.env.FINANCE_FISCAL_PROVIDER_URL,
        secret: process.env.FINANCE_FISCAL_PROVIDER_SECRET,
      };
  if (
    !connection ||
    !connection.url ||
    !connection.secret ||
    !URL.canParse(connection.url)
  )
    return null;
  if (new URL(connection.url).protocol !== 'https:') return null;
  return { url: connection.url, secret: connection.secret };
}

export class FiscalSandbox {
  private readonly credential = randomBytes(32);
  issue(d: Envelope): Ack {
    const message = canonicalFinanceJson(d.payload);
    return this.accept(d, message, sign(this.credential, message));
  }
  private accept(d: Envelope, body: string, signature: string) {
    if (
      !timingSafeEqual(
        Buffer.from(signature),
        Buffer.from(sign(this.credential, body)),
      )
    )
      throw Error('Sandbox request authentication failed.');
    return {
      id: d.id,
      digest: d.digest,
      code: 'TEST-' + d.id.toUpperCase(),
      channel: 'LOCAL_SANDBOX',
    };
  }
}
@Injectable()
export class FiscalDeliveryService {
  private readonly sandbox = new FiscalSandbox();
  constructor(private readonly db: DataSource) {}
  async deliver(m: EntityManager, book: string, id: string) {
    const [d] = await m.query(
      `SELECT f.* FROM finance_fiscal_deliveries f JOIN finance_cycle_documents d ON d.id=f.id WHERE f.id=$1 AND d.book_id=$2 FOR UPDATE OF f`,
      [id, book],
    );
    if (!d) stale('Choose an approved fiscal document.');
    if (d.state === 'ACCEPTED') return d.acknowledgement;
    try {
      let ack: Ack;
      if (d.mode === 'SANDBOX') {
        if (
          process.env.NODE_ENV === 'production' ||
          process.env.APP_ENV === 'production'
        )
          throw Error(
            'Sandbox credentials are restricted to non-production fiscal testing.',
          );
        ack = this.sandbox.issue(d);
      } else {
        const connection = await approvedFiscalConnection(
          m,
          book,
          d.company_id,
        );
        if (!connection)
          throw Error(
            'Configure the approved fiscal gateway HTTPS address and secret-store credential.',
          );
        const { url, secret } = connection;
        const body = canonicalFinanceJson({
          id: d.id,
          companyId: d.company_id,
          digest: d.digest,
          invoice: d.payload,
        });
        const response = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'Idempotency-Key': d.id,
            'X-Request-Signature': sign(secret, body),
          },
          body,
          signal: AbortSignal.timeout(12000),
        });
        if (!response.ok)
          throw Error('Fiscal gateway returned HTTP ' + response.status + '.');
        const raw = await response.text(),
          signature = response.headers.get('X-Response-Signature') ?? '';
        if (
          !/^[0-9a-f]{64}$/.test(signature) ||
          !timingSafeEqual(
            Buffer.from(signature),
            Buffer.from(sign(secret, raw)),
          )
        )
          throw Error('Unverified fiscal acknowledgement.');
        ack = JSON.parse(raw);
        if (
          ack.channel !== 'PROVIDER' ||
          ack.id !== d.id ||
          ack.digest !== d.digest ||
          typeof ack.code !== 'string' ||
          !/^[-A-Za-z0-9/]{1,120}$/.test(ack.code)
        )
          throw Error(
            'Fiscal acknowledgement differs from the submitted document.',
          );
      }
      await m.query(
        "UPDATE finance_fiscal_deliveries SET state='ACCEPTED',attempts=attempts+1,last_attempt=statement_timestamp(),last_error=NULL,verification_code=$2,acknowledgement=$3 WHERE id=$1",
        [id, ack.code, ack],
      );
      return ack;
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Fiscal submission failed.';
      await m.query(
        "UPDATE finance_fiscal_deliveries SET state='FAILED',attempts=attempts+1,last_attempt=statement_timestamp(),last_error=$2 WHERE id=$1",
        [id, message.slice(0, 240)],
      );
      return { state: 'FAILED', message };
    }
  }
  @Interval(60000)
  async dispatch() {
    if (process.env.NODE_ENV === 'test') return;
    const [schema] = await this.db.query(
      "SELECT to_regclass('public.finance_fiscal_deliveries') IS NOT NULL installed",
    );
    if (!schema.installed) return;
    for (let i = 0; i < 20; i++) {
      const more = await this.db.transaction(async (m) => {
        const [next] = await m.query(
          `SELECT f.id,d.book_id FROM finance_fiscal_deliveries f JOIN finance_cycle_documents d ON d.id=f.id WHERE f.state<>'ACCEPTED' AND (f.last_attempt IS NULL OR f.last_attempt<statement_timestamp()-least(3600,30*power(2,least(f.attempts,7))) * interval '1 second') ORDER BY d.created_at LIMIT 1 FOR UPDATE OF f SKIP LOCKED`,
        );
        if (!next) return false;
        await this.deliver(m, next.book_id, next.id);
        return true;
      });
      if (!more) break;
    }
  }
}
