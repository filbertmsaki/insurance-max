import type { DataSource } from 'typeorm';

export async function financeTestCalendar(
  source: DataSource,
  businessDate?: string,
) {
  const [dates]: {
    today: string;
    start: string;
    end: string;
    afterEnd: string;
    later: string;
    prior: string;
    nextYear: string;
  }[] = await source.query(
    `WITH clock AS (SELECT coalesce($1::date,(statement_timestamp() AT TIME ZONE 'Africa/Dar_es_Salaam')::date) d),
      bounds AS (SELECT d,date_trunc('month',d) - interval '1 month' first_day,
        date_trunc('month',d) + interval '2 months' last_day FROM clock)
      SELECT d::text today,first_day::date::text start,last_day::date::text "end",
        (last_day::date+1)::text "afterEnd",(d+2)::text later,(d-1)::text prior,
        (date_trunc('year',d)+interval '1 year')::date::text "nextYear" FROM bounds`,
    [businessDate ?? null],
  );
  return dates;
}

export function allocationTestDate(month: string, offset: number, day: number) {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + offset, day))
    .toISOString()
    .slice(0, 10);
}
