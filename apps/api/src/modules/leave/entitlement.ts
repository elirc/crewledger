import { addDays, intersect, workingDays, type Day, type DayRange } from '@crewledger/dates';

/** The week that policies are written for. Payroll counts with the same one: 2,080 hours a year. */
const FULL_WEEK_MINUTES = 40 * 60;

export interface Period {
  from: Day;
  to: Day;
}

/** Days with the same hours. */
export interface Hours extends DayRange {
  weeklyMinutes: number;
}

export function monthOf(day: Day): Period {
  const from = `${day.slice(0, 7)}-01`;
  return { from, to: `${addDays(from, 31).slice(0, 7)}-01` };
}

export function yearOf(day: Day): Period {
  const year = Number(day.slice(0, 4));
  return { from: `${year}-01-01`, to: `${year + 1}-01-01` };
}

/**
 * What someone earned in a month. Twelve months add up to exactly a year, also when its minutes
 * cannot be divided by twelve, so some months have one more than others.
 */
export function monthlyAccrual(minutesPerYear: number, jobs: Hours[], month: Period): number {
  const number = Number(month.from.slice(5, 7));
  return inProportion(jobs, month, (weeklyMinutes) => {
    const year = yearFor(minutesPerYear, weeklyMinutes);
    const until = (months: number) => Math.round((year * months) / 12);
    return until(number) - until(number - 1);
  });
}

/** What someone gets for a year, or for the part of it that they are employed. */
export function yearlyGrant(minutesPerYear: number, jobs: Hours[], year: Period): number {
  return inProportion(jobs, year, (weeklyMinutes) => yearFor(minutesPerYear, weeklyMinutes));
}

const yearFor = (minutesPerYear: number, weeklyMinutes: number) =>
  Math.round((minutesPerYear * weeklyMinutes) / FULL_WEEK_MINUTES);

/**
 * Counts working days, as pay does. Someone who starts on the first Monday of a month that began
 * on a Saturday gets all of it.
 */
function inProportion(
  jobs: Hours[],
  period: Period,
  whole: (weeklyMinutes: number) => number,
): number {
  const total = jobs.reduce((sum, job) => {
    const days = intersect(job, period);
    if (!days) return sum;
    return sum + whole(job.weeklyMinutes) * workingDays(days.from, days.to ?? period.to);
  }, 0);
  return Math.round(total / workingDays(period.from, period.to));
}
