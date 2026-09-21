/** A calendar day as YYYY-MM-DD. It has no time and no time zone. See ADR 3. */
export type Day = string;

/** Days from `from` up to but not including `to`. An open range has no end yet. */
export interface DayRange {
  readonly from: Day;
  readonly to: Day | null;
}

const DAY_MS = 86_400_000;
const SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** For database columns of type `date`, which Prisma reads and writes as midnight UTC. */
export function toDate(day: Day): Date {
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!SHAPE.test(day) || Number.isNaN(date.getTime()) || toDay(date) !== day) {
    throw new RangeError(`not a calendar day: ${day}`);
  }
  return date;
}

export function toDay(date: Date): Day {
  return date.toISOString().slice(0, 10);
}

export function isDay(value: string): boolean {
  try {
    toDate(value);
    return true;
  } catch {
    return false;
  }
}

/** The day it is right now for people in a time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): Day {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function addDays(day: Day, count: number): Day {
  return toDay(new Date(toDate(day).getTime() + count * DAY_MS));
}

/** Whole days from the first to the second, negative when the second is earlier. */
export function daysBetween(from: Day, to: Day): number {
  return (toDate(to).getTime() - toDate(from).getTime()) / DAY_MS;
}

/** 0 is Sunday, 6 is Saturday. */
export function weekday(day: Day): number {
  return toDate(day).getUTCDay();
}

/** Monday to Friday. Public holidays are still working days here, because they are paid. */
export function isWorkingDay(day: Day): boolean {
  const index = weekday(day);
  return index !== 0 && index !== 6;
}

export function eachDay(from: Day, to: Day): Day[] {
  const days: Day[] = [];
  for (let day = from; day < to; day = addDays(day, 1)) days.push(day);
  return days;
}

/** Working days in [from, to). */
export function workingDays(from: Day, to: Day): number {
  const length = daysBetween(from, to);
  if (length <= 0) return 0;
  const weeks = Math.floor(length / 7);
  return weeks * 5 + eachDay(addDays(from, weeks * 7), to).filter(isWorkingDay).length;
}

export function contains(range: DayRange, day: Day): boolean {
  return range.from <= day && (range.to === null || day < range.to);
}

/** The days two ranges share, or null when they share none. */
export function intersect(a: DayRange, b: DayRange): DayRange | null {
  const from = a.from > b.from ? a.from : b.from;
  const to = a.to === null ? b.to : b.to === null || a.to < b.to ? a.to : b.to;
  return to !== null && from >= to ? null : { from, to };
}

export function overlaps(a: DayRange, b: DayRange): boolean {
  return intersect(a, b) !== null;
}
