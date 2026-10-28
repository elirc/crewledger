const day = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  // A calendar day has no time zone. Midnight UTC is already the day before in Chicago.
  timeZone: 'UTC',
});

/** `2026-10-05` as `5 Oct 2026`, which nobody can read as the tenth of May. */
export function formatDay(value: string): string {
  return day.format(new Date(`${value}T00:00:00Z`));
}

/** A line of text from the API, with the days in it written the way the page writes them. */
export const withDaysWritten = (text: string): string =>
  text.replace(/\b\d{4}-\d{2}-\d{2}\b/g, formatDay);

/** `2026-10-05T15:15:00Z` as `5 Oct 2026, 10:15`, by the clock of the company. */
export function formatMoment(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone,
  }).format(new Date(value));
}

/**
 * When a day begins by the clock of the company, for a list of moments that is asked for by day.
 * Looks twice, because the clocks can have changed since midnight in UTC.
 */
export function startOfDay(day: string, timeZone: string): string {
  const midnight = Date.parse(`${day}T00:00:00Z`);
  const guess = midnight - aheadOfUtc(midnight, timeZone);
  return new Date(midnight - aheadOfUtc(guess, timeZone)).toISOString();
}

/** In milliseconds, and below zero in America. */
function aheadOfUtc(moment: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hourCycle: 'h23',
    timeZone,
  }).formatToParts(moment);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const shown = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
  );
  return shown - moment;
}

/**
 * The API works with the first day that something is over. People expect the last day that it
 * still is, so convert with these two and nowhere else. See ADR 3.
 */
export const lastDay = (end: string): string => shift(end, -1);

/**
 * The way back, for a last day that someone chose. What is not a day, such as an empty field,
 * stays as it is. The API then says what is wrong with it.
 */
export const dayAfter = (last: string): string => (isWholeDay(last) ? shift(last, 1) : last);

function shift(value: string, days: number): string {
  const moment = Date.parse(`${value}T00:00:00Z`) + days * 86_400_000;
  return new Date(moment).toISOString().slice(0, 10);
}

/**
 * False for an empty date field, and while someone types the year 2026: it is 0002 first. A year
 * can also get five digits in some browsers.
 */
export const isWholeDay = (value: string): boolean =>
  value >= '1900-01-01' && value.length === 'YYYY-MM-DD'.length;
