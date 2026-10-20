import { addDays, isWorkingDay, toDate, todayIn, type Day } from '@crewledger/dates';

const HOUR_MS = 3_600_000;
const OPENS = 9;
const CLOSES = 17;

/**
 * The moment when a number of working hours have passed. They run from 9:00 to 17:00 in the
 * company's time zone, on days that are neither at the weekend nor a holiday.
 */
export function afterWorkingHours(
  start: Date,
  hours: number,
  timeZone: string,
  holidays: ReadonlySet<Day>,
): Date {
  let left = hours * HOUR_MS;
  for (let day = todayIn(timeZone, start); ; day = addDays(day, 1)) {
    if (!isWorkingDay(day) || holidays.has(day)) continue;
    const from = Math.max(start.getTime(), momentOf(day, OPENS, timeZone));
    const open = momentOf(day, CLOSES, timeZone) - from;
    if (open <= 0) continue;
    if (left <= open) return new Date(from + left);
    left -= open;
  }
}

/** Only right for hours in the daytime. Clocks change at night, so these exist exactly once. */
function momentOf(day: Day, hour: number, timeZone: string): number {
  const wall = toDate(day).getTime() + hour * HOUR_MS;
  // The first guess can land on the other side of a clock change. The second one cannot.
  const guess = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(guess, timeZone);
}

/** How far the wall clock in a time zone is ahead of UTC, in milliseconds. */
function offsetAt(moment: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(moment);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)!.value);
  const wall = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return wall - moment;
}
