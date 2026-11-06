import type { TimeEntry } from '@crewledger/contracts';
import type { Day } from '@crewledger/dates';

/** The part of a company's overtime policy that turns minutes into overtime. */
export interface OvertimeRules {
  /** What someone works in a week before the rest is overtime. */
  weeklyThresholdMinutes: number;
  /** Overtime of less than this on a day is regular time. */
  dailyMinimumMinutes: number;
}

/** The time of one day, divided by how it is paid. Every minute is in exactly one of them. */
export interface DayMinutes {
  day: Day;
  regularMinutes: number;
  overtimeMinutes: number;
  restDayMinutes: number;
}

/**
 * Divides the time of one week the way docs/payroll/specification.md describes it. Returns the
 * days that have time, in order.
 *
 * Overtime belongs to the day on which it was worked, because the pay can change in the middle
 * of a week. So the days are added up in order, and later days never change what an earlier
 * one was. A pay period that ends within the week can rely on that.
 *
 * Pass all the time of the week, also the days that you do not need.
 *
 * Other rules need a first day, and the weeks before it have to keep these. Payroll divides old
 * weeks again when it corrects a period, and would pay people the difference.
 */
export function splitWeek(
  entries: readonly Pick<TimeEntry, 'day' | 'minutes' | 'kind'>[],
  { weeklyThresholdMinutes, dailyMinimumMinutes }: OvertimeRules,
): DayMinutes[] {
  const days = [...new Set(entries.map(({ day }) => day))].sort();
  const minutesOf = (day: Day, kind: TimeEntry['kind']) =>
    entries
      .filter((entry) => entry.day === day && entry.kind === kind)
      .reduce((sum, { minutes }) => sum + minutes, 0);

  let worked = 0;
  return days.map((day) => {
    const work = minutesOf(day, 'work');
    const untilThreshold = Math.max(0, weeklyThresholdMinutes - worked);
    const beyond = Math.max(0, work - untilThreshold);
    // Time on a rest day has its own rate, so it does not use up any of the threshold.
    worked += work;
    const overtimeMinutes = beyond >= dailyMinimumMinutes ? beyond : 0;
    return {
      day,
      regularMinutes: work - overtimeMinutes,
      overtimeMinutes,
      restDayMinutes: minutesOf(day, 'rest_day'),
    };
  });
}
