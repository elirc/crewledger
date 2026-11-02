import { addDays, isWorkingDay, toDate, toDay, type Day } from '@crewledger/dates';
import type { Frequency } from './rules';

export interface Period {
  readonly from: Day;
  /** The first day of the next period. */
  readonly to: Day;
  readonly payDay: Day;
}

const FORTNIGHT = 14;
/** The last day that every month has. */
const LAST_COMMON_DAY = 28;

/**
 * Periods without a gap between them. The first one starts on `from`, and the last one is the
 * one with `until` in it.
 *
 * Every period starts on the same weekday, or on the same day of the month, as the one before.
 * So this can go on from the end of any period, and gives the same as from the very first day.
 */
export function periodsFrom(
  from: Day,
  until: Day,
  frequency: Frequency,
  payDayOffset: number,
): Period[] {
  const periods: Period[] = [];
  for (let start = from; start <= until;) {
    const to = nextStart(start, frequency);
    periods.push({ from: start, to, payDay: payDayOf(to, payDayOffset) });
    start = to;
  }
  return periods;
}

/**
 * The offset is counted from the last day of the period, which is the day before `to`. When
 * that is a weekend, people are paid on the Friday before it and do not have to wait.
 */
export function payDayOf(to: Day, offset: number): Day {
  let day = addDays(to, offset - 1);
  while (!isWorkingDay(day)) day = addDays(day, -1);
  return day;
}

function nextStart(start: Day, frequency: Frequency): Day {
  if (frequency === 'fortnightly') return addDays(start, FORTNIGHT);
  const date = toDate(start);
  // The 31st would become the 1st or the 3rd, and stay there for good.
  if (date.getUTCDate() > LAST_COMMON_DAY) {
    throw new RangeError(`a monthly period cannot start after the ${LAST_COMMON_DAY}th`);
  }
  date.setUTCMonth(date.getUTCMonth() + 1);
  return toDay(date);
}
