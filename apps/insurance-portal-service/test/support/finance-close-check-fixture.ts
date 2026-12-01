import { randomUUID } from 'node:crypto';
import type { exerciseTradePayables } from './finance-trade-payables-workflow';
type Fixture = Pick<
  Parameters<typeof exerciseTradePayables>[0],
  'call' | 'post' | 'maker' | 'checker' | 'document'
>;

/** Exercise the same inspection and certification endpoints used at period close. */
export async function closingCheck(
  f: Fixture,
  query: string,
  day: string,
  dimensions: Record<string, string>,
) {
  const { call, post, checker, maker } = f;
  const ws = await call(checker, 'cycles?area=closing&' + query);
  const period = ws.periods.find(
    (r: { start: string; finish: string }) => r.start <= day && r.finish >= day,
  );
  if (!period) throw Error('Missing operating period for ' + day);
  const create = (
    kind: string,
    fields: Record<string, unknown>,
    status?: number,
  ) =>
    post(
      maker,
      'cycles/documents',
      {
        input: {
          kind,
          fields,
          currency: 'TZS',
          day,
          dimensions,
          reference: kind + '-' + randomUUID(),
          evidence: f.document,
        },
      },
      status,
    );
  const calendar = ws.documents.find(
    (d: any) =>
      d.kind === 'CALENDAR' &&
      d.data?.period === period.id &&
      d.data.revision === period.revision &&
      d.state === 'APPROVED',
  );
  if (!calendar) {
    const d = await create('CALENDAR', {
      period: period.id,
      owner: maker,
      deadline: period.finish,
    });
    await post(checker, 'cycles/documents/' + d.id + '/review', {
      input: { action: 'APPROVE' },
      reason: 'Approve close responsibility',
    });
  }
  async function section(area: string) {
    const report = await call(
      checker,
      'cycles/periods/' + period.id + '/checks?' + query,
    );
    const checks = report.checks.filter(
      (c: { area: string }) => c.area === area,
    );
    expect(checks.length).toBeGreaterThan(0);
    return {
      issues: checks.flatMap((c: { issues: string[] }) => c.issues),
      evidence: checks.flatMap((c: { evidence: unknown }) =>
        Array.isArray(c.evidence) ? c.evidence : [],
      ),
    };
  }
  return {
    section,
    async blocked(area: string, message: RegExp) {
      const detail = await section(area);
      expect(detail.issues.join(' ')).toMatch(message);
      const denial = await create(
        'SUBLEDGER',
        { period: period.id, area },
        409,
      );
      expect(denial.error.message).toMatch(message);
      const close = await create('CLOSE', { period: period.id }, 409);
      expect(close.error.message).toMatch(message);
    },
  };
}
