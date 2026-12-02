import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { PaymentTransactionStatus } from '@insurance-max/contracts';
import {
  canonicalFinanceJson,
  financeConfigurationHash as hash,
  FINANCE_UUID,
} from '../../foundation/finance-configuration/finance-configuration.types';
import type {
  PaymentProviderAdapter,
  PaymentProviderEvent,
} from './payment-provider.adapter';

export function connector(alias: string, company?: string) {
  if (!/^[A-Z][A-Z0-9_]{0,39}$/.test(alias)) return null;
  const prefix = 'FINANCE_CONNECTOR_' + alias + '_';
  const owner = process.env[prefix + 'COMPANY'],
    secret = process.env[prefix + 'SECRET'],
    url = process.env[prefix + 'URL'];
  if (
    !owner ||
    !FINANCE_UUID.test(owner) ||
    (company && owner !== company) ||
    !secret ||
    Buffer.byteLength(secret) < 32
  )
    return null;
  return { company: owner, secret, url };
}
export const signature = (secret: string, body: Buffer | string) =>
  createHmac('sha256', secret).update(body).digest('hex');
export function signed(
  secret: string,
  body: Buffer | string,
  sig: string | undefined,
) {
  return (
    typeof sig === 'string' &&
    /^[0-9a-f]{64}$/.test(sig) &&
    timingSafeEqual(
      Buffer.from(sig, 'hex'),
      Buffer.from(signature(secret, body), 'hex'),
    )
  );
}
function requiredString(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.length > max)
    throw new BadRequestException('Invalid payment gateway field.');
  return v.trim();
}
export class CollectionGatewayAdapter implements PaymentProviderAdapter {
  constructor(
    readonly providerCode: string,
    private readonly owner: string,
    private readonly secret: string,
  ) {}
  async verifySignature(headers: Record<string, string>, raw: Buffer) {
    return signed(this.secret, raw, headers['x-request-signature']);
  }
  async parseEvent(
    _headers: Record<string, string>,
    raw: Buffer,
  ): Promise<PaymentProviderEvent> {
    let v;
    try {
      v = JSON.parse(raw.toString('utf8'));
    } catch {
      throw new BadRequestException('Invalid collection event JSON.');
    }
    if (
      !v ||
      v.companyId !== this.owner ||
      v.providerCode !== this.providerCode ||
      !Object.values(PaymentTransactionStatus).includes(v.status) ||
      typeof v.amount !== 'string' ||
      !/^\d{1,16}(\.\d{1,4})?$/.test(v.amount) ||
      !/[1-9]/.test(v.amount) ||
      !/^[A-Z]{3}$/.test(v.currencyCode)
    )
      throw new BadRequestException(
        'Invalid company, provider, amount, currency or settlement status.',
      );
    const instant = (value: unknown) => {
      const t = requiredString(value, 45);
      if (
        !/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(t) ||
        !Number.isFinite(Date.parse(t))
      )
        throw new BadRequestException('Supply an offset-aware event time.');
      return new Date(t);
    };
    return {
      companyId: this.owner,
      providerCode: this.providerCode,
      eventId: requiredString(v.eventId, 120),
      providerTransactionId: requiredString(v.transactionId, 120),
      eventType: requiredString(v.eventType, 80),
      paymentReference: requiredString(v.reference, 180),
      status: v.status,
      amount: v.amount,
      currencyCode: v.currencyCode,
      receivedAt: instant(v.receivedAt),
      settledAt: v.status === 'SUCCESSFUL' ? instant(v.settledAt) : null,
      payerEmail: null,
      payerName: null,
      payerPhone: null,
      rawPayload: v,
    };
  }
}

export async function issueProviderCrn(
  m: EntityManager,
  company: string,
  referenceId: string,
) {
  const [r] = await m.query(
    `SELECT p.*,c.alias,c.state channel_state,e.acknowledgement FROM payment_references p JOIN finance_exchange_crns e ON e.reference_id=p.id
    JOIN finance_exchange_channels c ON c.id=e.channel_id AND c.company_id=p.company_id WHERE p.id=$1 AND p.company_id=$2 FOR UPDATE OF p,e`,
    [referenceId, company],
  );
  if (!r) throw new ConflictException('The reference has no provider request.');
  if (r.acknowledgement) return { ok: true };
  if (
    r.channel_state !== 'ACTIVE' ||
    r.status !== 'PENDING' ||
    new Date(r.expires_at) <= new Date()
  )
    throw new ConflictException(
      'Select an active channel and unexpired pending request.',
    );
  const config = connector(r.alias, company);
  const request = {
    id: r.id,
    companyId: company,
    invoiceId: r.invoice_id,
    amount: r.amount,
    currency: r.currency,
    expiresAt: new Date(r.expires_at).toISOString(),
  };
  const digest = hash(request),
    body = canonicalFinanceJson({ ...request, digest });
  try {
    if (!config?.url || new URL(config.url).protocol !== 'https:')
      throw new Error('The approved HTTPS collection gateway is unavailable.');
    const response = await fetch(config.url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': r.id,
        'X-Request-Signature': signature(config.secret, body),
      },
      body,
    });
    if (!response.ok)
      throw new Error(
        'Collection provider returned HTTP ' + response.status + '.',
      );
    const raw = await response.text();
    if (
      !signed(
        config.secret,
        raw,
        response.headers.get('x-response-signature') ?? '',
      )
    )
      throw new Error('Unverified collection acknowledgement.');
    const ack = JSON.parse(raw);
    if (
      ack.id !== r.id ||
      ack.digest !== digest ||
      ack.companyId !== company ||
      typeof ack.controlNumber !== 'string' ||
      !/^\d{4,80}$/.test(ack.controlNumber)
    )
      throw new Error(
        'The returned control number does not match this request.',
      );
    await m.query('SAVEPOINT allocate_control_number');
    try {
      await m.query(
        "UPDATE payment_references SET control_number=$2,status='ACTIVE' WHERE id=$1",
        [r.id, ack.controlNumber],
      );
    } catch (error) {
      await m.query('ROLLBACK TO SAVEPOINT allocate_control_number');
      if (
        error &&
        typeof error === 'object' &&
        'code' in error &&
        error.code === '23505'
      )
        throw new Error(
          'This provider control number already belongs to another reference.',
        );
      throw error;
    } finally {
      await m.query('RELEASE SAVEPOINT allocate_control_number');
    }
    await m.query(
      'UPDATE finance_exchange_crns SET digest=$2,acknowledgement=$3,attempts=attempts+1,error=NULL WHERE reference_id=$1',
      [r.id, digest, { id: ack.id, digest, controlNumber: ack.controlNumber }],
    );
    return { ok: true };
  } catch (error) {
    if (error && typeof error === 'object' && 'driverError' in error)
      throw error;
    const reason =
      error instanceof Error
        ? error.message
        : 'Collection gateway delivery failed.';
    await m.query(
      'UPDATE finance_exchange_crns SET digest=$2,attempts=attempts+1,error=$3 WHERE reference_id=$1',
      [r.id, digest, reason.slice(0, 300)],
    );
    return { ok: false };
  }
}
export function requireDelivery(result: { ok: boolean }) {
  if (!result.ok)
    throw new ServiceUnavailableException(
      'Provider acknowledgement is pending. Retry the same invoice reference.',
    );
}
