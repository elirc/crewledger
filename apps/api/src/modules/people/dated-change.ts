import { isDeepStrictEqual } from 'node:util';
import { intersect, overlaps, toDate, toDay, type Day, type DayRange } from '@crewledger/dates';
import type { CompensationRecord, Db, JobAssignment, ManagerAssignment } from '@crewledger/db';
import type { Clock } from '../../platform/clock';
import { AppError } from '../../platform/problem';

export interface Whose {
  companyId: string;
  employeeId: string;
}

interface Edges {
  effectiveFrom: Date;
  effectiveTo: Date | null;
}
type Version<Fact> = Fact & Whose & Edges & { recordedAt: Date; recordedBy: string | null };

/** A table with a row for each version of a fact, see "Effective dating" in docs/data-model.md. */
interface DatedTable<Fact extends object> {
  /** The current version of history, oldest first, or the rows that were replaced at a moment. */
  rows(whose: Whose, supersededAt?: Date): Promise<(Fact & Edges & { id: string })[]>;
  /** The columns that say something about the person, without the ones that say when. */
  fact(row: Fact): Fact;
  supersede(whose: Whose, ids: string[], supersededAt: Date): Promise<unknown>;
  insert(versions: Version<Fact>[]): Promise<unknown>;
}

const versions = (whose: Whose, supersededAt: Date | null = null) =>
  ({ where: { ...whose, supersededAt }, orderBy: { effectiveFrom: 'asc' } }) as const;

export type JobFact = Pick<
  JobAssignment,
  'departmentId' | 'positionId' | 'employmentType' | 'weeklyMinutes'
>;
export const jobs = (db: Db): DatedTable<JobFact> => ({
  rows: (whose, at) => db.jobAssignment.findMany(versions(whose, at)),
  fact: ({ departmentId, positionId, employmentType, weeklyMinutes }) => ({
    departmentId,
    positionId,
    employmentType,
    weeklyMinutes,
  }),
  supersede: (whose, ids, supersededAt) =>
    db.jobAssignment.updateMany({ where: { ...whose, id: { in: ids } }, data: { supersededAt } }),
  insert: (data) => db.jobAssignment.createMany({ data }),
});

export type ManagerFact = Pick<ManagerAssignment, 'managerId'>;
export const managers = (db: Db): DatedTable<ManagerFact> => ({
  rows: (whose, at) => db.managerAssignment.findMany(versions(whose, at)),
  fact: ({ managerId }) => ({ managerId }),
  supersede: (whose, ids, supersededAt) =>
    db.managerAssignment.updateMany({
      where: { ...whose, id: { in: ids } },
      data: { supersededAt },
    }),
  insert: (data) => db.managerAssignment.createMany({ data }),
});

export type PayFact = Pick<
  CompensationRecord,
  'payType' | 'annualSalaryMinor' | 'hourlyRateMinor' | 'overtimeEligible' | 'reason'
>;
export const pay = (db: Db): DatedTable<PayFact> => ({
  rows: (whose, at) => db.compensationRecord.findMany(versions(whose, at)),
  fact: ({ payType, annualSalaryMinor, hourlyRateMinor, overtimeEligible, reason }) => ({
    payType,
    annualSalaryMinor,
    hourlyRateMinor,
    overtimeEligible,
    reason,
  }),
  supersede: (whose, ids, supersededAt) =>
    db.compensationRecord.updateMany({
      where: { ...whose, id: { in: ids } },
      data: { supersededAt },
    }),
  insert: (data) => db.compensationRecord.createMany({ data }),
});

/**
 * Makes changes to one person's history wait for each other, and returns the days they are
 * employed. NO KEY, because every new row about them takes a key share lock and must not wait.
 */
export async function lockEmployment(tx: Db, whose: Whose): Promise<DayRange> {
  const [employment] = await tx.$queryRaw<DayRange[]>`
    SELECT start_date::text AS "from", end_date::text AS "to" FROM employees
    WHERE company_id = ${whose.companyId}::uuid AND id = ${whose.employeeId}::uuid
    FOR NO KEY UPDATE`;
  if (!employment) throw AppError.notFound('The employee');
  return employment;
}

/** The days of a change. One without an end stops with the employment. */
export function withinEmployment(employment: DayRange, days: DayRange): DayRange {
  const inside = intersect(employment, days);
  if (inside?.from === days.from && (days.to === null || inside.to === days.to)) return inside;
  throw AppError.invalid('outside_employment', 'This person is not employed on all of these days');
}

/**
 * Makes a fact true on the given days and leaves every other day as it was. Null means that
 * nothing is true on them, such as for someone without a manager. Rows are never edited, see
 * "Changing history" in docs/data-model.md.
 *
 * Returns false when it was like that already. Then nothing is written, so a request that is
 * sent twice does not cut history, or a pay period, into more pieces.
 */
export async function changeHistory<Fact extends object>(
  tx: Db,
  clock: Pick<Clock, 'now'>,
  table: DatedTable<Fact>,
  change: Whose & { days: DayRange; fact: Fact | null; recordedBy: string | null },
): Promise<boolean> {
  const { companyId, employeeId, fact, recordedBy } = change;
  const whose = { companyId, employeeId };
  const days = withinEmployment(await lockEmployment(tx, whose), change.days);
  const cut = (await table.rows(whose)).filter((row) => overlaps(daysOf(row), days));
  const same = cut.filter((row) => isDeepStrictEqual(table.fact(row), fact));
  if (same.length === cut.length && (fact === null || cover(same.map(daysOf), days))) return false;

  // Asked after the lock, so that a later version never seems to be recorded earlier.
  const recordedAt = clock.now();
  const version = (what: Fact, { from, to }: DayRange) => ({
    ...whose,
    ...what,
    effectiveFrom: toDate(from),
    effectiveTo: to === null ? null : toDate(to),
    recordedAt,
    recordedBy,
  });
  const kept = cut.flatMap((row) =>
    without(daysOf(row), days).map((rest) => version(table.fact(row), rest)),
  );
  // First, because the database refuses two current rows for one day.
  await table.supersede(
    whose,
    cut.map((row) => row.id),
    recordedAt,
  );
  await table.insert(fact === null ? kept : [...kept, version(fact, days)]);
  return true;
}

export interface Reopening extends Whose {
  /** The day the employment was going to end. The employee must not have it any more. */
  endDate: Day;
  /** The moment at which the rows were closed. */
  endRecordedAt: Date;
  recordedBy: string | null;
}

/**
 * Takes back that everything stops on the end date, and returns what goes on or starts after
 * it. A row that was cut in two becomes one again, so history does not show a change that
 * nobody made.
 *
 * Something may have been changed after the end was recorded, such as the manager for the last
 * weeks. Then that goes on, and not what was there before.
 */
export async function reopenHistory<Fact extends object>(
  tx: Db,
  clock: Pick<Clock, 'now'>,
  table: DatedTable<Fact>,
  { companyId, employeeId, endDate, endRecordedAt, recordedBy }: Reopening,
): Promise<{ fact: Fact; days: DayRange }[]> {
  const whose = { companyId, employeeId };
  const last = (await table.rows(whose)).at(-1);
  const reopened: { fact: Fact; days: DayRange }[] = [];
  for (const row of await table.rows(whose, endRecordedAt)) {
    const { from, to } = daysOf(row);
    if (from >= endDate) reopened.push({ fact: table.fact(row), days: { from, to } });
    else if (last && daysOf(last).to === endDate && (to === null || to > endDate)) {
      reopened.push({ fact: table.fact(last), days: { from: daysOf(last).from, to } });
    }
  }
  for (const change of reopened) {
    await changeHistory(tx, clock, table, { ...whose, ...change, recordedBy });
  }
  return reopened;
}

export const daysOf = (row: Edges): DayRange => ({
  from: toDay(row.effectiveFrom),
  to: row.effectiveTo && toDay(row.effectiveTo),
});

/** The same as the API shows them. */
export const datesOf = (row: Edges) => {
  const { from, to } = daysOf(row);
  return { effectiveFrom: from, effectiveTo: to };
};

/** What is left of a range after taking out another one that overlaps it. */
function without(range: DayRange, taken: DayRange): DayRange[] {
  const rest: DayRange[] = [];
  if (range.from < taken.from) rest.push({ from: range.from, to: taken.from });
  if (taken.to !== null && (range.to === null || taken.to < range.to)) {
    rest.push({ from: taken.to, to: range.to });
  }
  return rest;
}

/** True when ranges, oldest first, leave no day of another one out. */
function cover(ranges: DayRange[], days: DayRange): boolean {
  let next: Day | null = days.from;
  for (const { from, to } of ranges) {
    if (next === null || from > next) break;
    next = to;
  }
  return next === null || (days.to !== null && next >= days.to);
}
