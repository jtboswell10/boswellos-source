// BoswellOS AI panel (AGPL-3.0). Budget months run from the first of the
// month at midnight in America/Chicago, so the family's caps reset when
// their calendar says so, DST included.
import { BUDGET_TIMEZONE } from './ai-pricing.config';

function zonedParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month), // 1-12
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** Offset (ms) of the zone from UTC at the given instant. */
function zoneOffsetMs(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** The instant of local midnight on the 1st of (year, month0) in the zone. */
export function zonedMonthStart(
  year: number,
  month0: number,
  timeZone = BUDGET_TIMEZONE,
): Date {
  const naive = Date.UTC(year, month0, 1, 0, 0, 0);
  // Two passes settle the offset across a DST change.
  let guess = naive - zoneOffsetMs(new Date(naive), timeZone);
  guess = naive - zoneOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

export interface BudgetWindow {
  start: Date;
  end: Date; // exclusive; also the moment caps reset
  label: string; // e.g. 2026-12
}

/** Budget month containing `now`, shifted by `offset` months (-1 = last month). */
export function budgetWindow(
  now: Date = new Date(),
  offset = 0,
  timeZone = BUDGET_TIMEZONE,
): BudgetWindow {
  const p = zonedParts(now, timeZone);
  const m0 = p.month - 1 + offset;
  const year = p.year + Math.floor(m0 / 12);
  const month0 = ((m0 % 12) + 12) % 12;
  const start = zonedMonthStart(year, month0, timeZone);
  const end = zonedMonthStart(
    month0 === 11 ? year + 1 : year,
    (month0 + 1) % 12,
    timeZone,
  );
  return { start, end, label: `${year}-${String(month0 + 1).padStart(2, '0')}` };
}
