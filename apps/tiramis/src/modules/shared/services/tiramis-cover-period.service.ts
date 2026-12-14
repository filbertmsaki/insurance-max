import { BadRequestException, Injectable } from '@nestjs/common';
import { DateTime } from 'luxon';
import { RequestContextService } from '@insurance-max/shared-kernel';

const TIRA_DATETIME_FORMAT = "yyyy-MM-dd'T'HH:mm:ss";
const TIRA_TIMEZONE = 'Africa/Dar_es_Salaam';
const MINIMUM_START_GAP_SECONDS = 2;

export interface TiramisCoverPeriod {
  originalStartDateTime: string;
  originalEndDateTime: string;
  startDateTime: string;
  endDateTime: string;
  durationMilliseconds: number;
  adjusted: boolean;
}

@Injectable()
export class TiramisCoverPeriodService {
  constructor(private readonly requestContextService: RequestContextService) {}

  normalize(
    startValue: Date | string,
    endValue: Date | string,
    receivedAt?: Date,
  ): TiramisCoverPeriod {
    const originalStart = this.parse(startValue, 'Cover Note Start Date/Time');
    const originalEnd = this.parse(endValue, 'Cover Note End Date/Time');
    const durationMilliseconds =
      originalEnd.toMillis() - originalStart.toMillis();

    if (durationMilliseconds <= 0) {
      throw new BadRequestException(
        'Cover Note End Date/Time must be later than Start Date/Time',
      );
    }
    if (durationMilliseconds % 1000 !== 0) {
      throw new BadRequestException(
        'Cover period duration must use whole seconds for TIRA XML',
      );
    }

    const arrivalTime = DateTime.fromMillis(
      receivedAt?.getTime() ??
        this.requestContextService.getContext()?.startedAt ??
        Date.now(),
      { zone: TIRA_TIMEZONE },
    );
    const threshold = arrivalTime.plus({ seconds: MINIMUM_START_GAP_SECONDS });
    // Round up to XML's whole-second precision to preserve the full buffer.
    const minimumStart =
      threshold.millisecond === 0
        ? threshold
        : threshold.startOf('second').plus({ seconds: 1 });
    const adjusted =
      originalStart.startOf('second').toMillis() < minimumStart.toMillis();
    const start = adjusted ? minimumStart : originalStart;
    const inclusiveEnd = originalEnd.toFormat('HH:mm:ss') === '23:59:59';
    const annualEnd =
      inclusiveEnd &&
      originalEnd.toISODate() === this.calendarYearEndDate(originalStart);
    const shiftedCalendarDays = Math.round(
      start.startOf('day').diff(originalStart.startOf('day'), 'days').days,
    );
    const end = adjusted
      ? annualEnd
        ? DateTime.fromISO(`${this.calendarYearEndDate(start)}T23:59:59`, {
            zone: TIRA_TIMEZONE,
          })
        : inclusiveEnd
          ? originalEnd.plus({ days: shiftedCalendarDays })
          : start.plus({ milliseconds: durationMilliseconds })
      : originalEnd;

    return {
      originalStartDateTime: originalStart.toFormat(TIRA_DATETIME_FORMAT),
      originalEndDateTime: originalEnd.toFormat(TIRA_DATETIME_FORMAT),
      startDateTime: start.toFormat(TIRA_DATETIME_FORMAT),
      endDateTime: end.toFormat(TIRA_DATETIME_FORMAT),
      durationMilliseconds,
      adjusted,
    };
  }

  normalizeRequestXml(xml: string, receivedAt?: Date) {
    const start = this.readElement(xml, 'CoverNoteStartDate');
    const end = this.readElement(xml, 'CoverNoteEndDate');
    const period = this.normalize(start, end, receivedAt);

    return {
      ...period,
      xml: this.replaceElement(
        this.replaceElement(xml, 'CoverNoteStartDate', period.startDateTime),
        'CoverNoteEndDate',
        period.endDateTime,
      ),
    };
  }

  toDate(value: Date | string): Date {
    return this.parse(value, 'Cover Note Date/Time').toJSDate();
  }

  private calendarYearEndDate(start: DateTime): string {
    const anniversary = new Date(
      Date.UTC(start.year + 1, start.month - 1, start.day),
    );
    anniversary.setUTCDate(anniversary.getUTCDate() - 1);
    return anniversary.toISOString().slice(0, 10);
  }

  private parse(value: Date | string, fieldName: string): DateTime {
    let parsed: DateTime;

    if (value instanceof Date) {
      parsed = DateTime.fromJSDate(value, { zone: TIRA_TIMEZONE });
    } else {
      const input = String(value || '').trim();
      parsed = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(input)
        ? DateTime.fromISO(input, { setZone: true }).setZone(TIRA_TIMEZONE)
        : DateTime.fromISO(input, { zone: TIRA_TIMEZONE });
    }

    if (!parsed.isValid) {
      throw new BadRequestException(
        `${fieldName} must use the format YYYY-MM-DDTHH:mm:ss`,
      );
    }

    return parsed;
  }

  private readElement(xml: string, elementName: string): string {
    const match = new RegExp(
      `<${elementName}[^>]*>([^<]+)</${elementName}>`,
      'i',
    ).exec(xml);

    if (!match?.[1]) {
      throw new BadRequestException(
        `Stored TIRAMIS request XML is missing ${elementName}`,
      );
    }

    return match[1].trim();
  }

  private replaceElement(
    xml: string,
    elementName: string,
    value: string,
  ): string {
    return xml.replace(
      new RegExp(`(<${elementName}[^>]*>)[^<]*(</${elementName}>)`, 'gi'),
      `$1${value}$2`,
    );
  }
}
