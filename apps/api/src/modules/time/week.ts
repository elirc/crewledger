import { addDays, eachDay, weekday, type Day } from '@crewledger/dates';

/** Days from `from` up to but not including `to`, seven at most. */
export interface Week {
  from: Day;
  to: Day;
}

/**
 * The week around a day that is in no timesheet yet.
 *
 * A company can change the day on which its weeks start. Timesheets that exist keep their
 * days, because someone has filled them in, and they may be approved and paid. A new week is
 * cut off where one of them begins or ends. So the first one after a change can be shorter
 * than seven days, and no day of a person is ever in two weeks.
 *
 * `weekStartsOn` is the setting of the company: 1 is Monday and 7 is Sunday.
 */
export function weekOf(day: Day, weekStartsOn: number, existing: readonly Week[]): Week {
  const first = addDays(day, -((weekday(day) - weekStartsOn + 7) % 7));
  const week = { from: first, to: addDays(first, 7) };
  for (const other of existing) {
    if (other.to <= day && other.to > week.from) week.from = other.to;
    if (other.from > day && other.from < week.to) week.to = other.from;
  }
  return week;
}

/** The days of a week that fall on certain weekdays, counted from 1 for Monday to 7 for Sunday. */
export function daysOn(weekdays: readonly number[], { from, to }: Week): Day[] {
  return eachDay(from, to).filter((day) => weekdays.includes(weekday(day) || 7));
}
