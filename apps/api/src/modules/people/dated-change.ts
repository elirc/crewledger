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
type Version<Fact> = Fact &
  Whose &
  Edges & { endsWithEmployment: boolean; recordedAt: Date; recordedBy: string | null };
type Row<Fact> = Fact & Edges & { id: string; endsWithEmployment: boolean; recordedAt: Date };

/** Which versions of the rows to read. */
interface VersionFilter {
  recordedAt?: { lte: Date } | { gt: Date };
  endsWithEmployment?: true;
  supersededAt?: Date | null;
  OR?: { supersededAt: { gt: Date } | null }[];
}
const replacedAt = (moment: Date): VersionFilter => ({ supersededAt: moment });
const knownAt = (moment: Date): VersionFilter => ({
  recordedAt: { lte: moment },
  OR: [{ supersededAt: null }, { supersededAt: { gt: moment } }],
});
/** Changes without an end, also ones that were replaced again. */
const openSince = (moment: Date): VersionFilter => ({
  recordedAt: { gt: moment },
  endsWithEmployment: true,
});

/** A table with a row for each version of a fact, see "Effective dating" in docs/data-model.md. */
export interface DatedTable<Fact extends object> {
  /**
   * For rows that go on after the employment. Whoever reads them has to look at the employment
   * as well, and nothing has to happen to them when someone leaves or stays after all. Whoever
   * changes them has to check the days before, with `withinEmployment`.
   */
  outlastsEmployment?: true;
  /** The current version of history, oldest first. */
  rows(whose: Whose): Promise<Row<Fact>[]>;
  /** The columns that say something about the person, without the ones that say when. */
  fact(row: Fact): Fact;
  supersede(whose: Whose, ids: string[], supersededAt: Date): Promise<unknown>;
  insert(versions: Version<Fact>[]): Promise<unknown>;
}

/** A table that stops with the employment, and has to go on when someone stays after all. */
interface EmploymentTable<Fact extends object> extends DatedTable<Fact> {
  outlastsEmployment?: never;
  /** The current version of history unless you ask for others, oldest first. */
  rows(whose: Whose, which?: VersionFilter): Promise<Row<Fact>[]>;
  /** The part of the fact by which we tell whether two rows say the same. */
  decision(row: Fact): Partial<Fact>;
}

const versions = (whose: Whose, which: VersionFilter = { supersededAt: null }) =>
  ({ where: { ...whose, ...which }, orderBy: { effectiveFrom: 'asc' } }) as const;

export type JobFact = Pick<
  JobAssignment,
  'departmentId' | 'positionId' | 'employmentType' | 'weeklyMinutes'
>;
const jobFact = ({ departmentId, positionId, employmentType, weeklyMinutes }: JobFact) => ({
  departmentId,
  positionId,
  employmentType,
  weeklyMinutes,
});
export const jobs = (db: Db): EmploymentTable<JobFact> => ({
  rows: (whose, which) => db.jobAssignment.findMany(versions(whose, which)),
  fact: jobFact,
  decision: jobFact,
  supersede: (whose, ids, supersededAt) =>
    db.jobAssignment.updateMany({ where: { ...whose, id: { in: ids } }, data: { supersededAt } }),
  insert: (data) => db.jobAssignment.createMany({ data }),
});

export type ManagerFact = Pick<ManagerAssignment, 'managerId'>;
const managerFact = ({ managerId }: ManagerFact) => ({ managerId });
export const managers = (db: Db): EmploymentTable<ManagerFact> => ({
  rows: (whose, which) => db.managerAssignment.findMany(versions(whose, which)),
  fact: managerFact,
  decision: managerFact,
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
export const pay = (db: Db): EmploymentTable<PayFact> => ({
  rows: (whose, which) => db.compensationRecord.findMany(versions(whose, which)),
  fact: ({ payType, annualSalaryMinor, hourlyRateMinor, overtimeEligible, reason }) => ({
    payType,
    annualSalaryMinor,
    hourlyRateMinor,
    overtimeEligible,
    reason,
  }),
  decision: ({ payType, annualSalaryMinor, hourlyRateMinor, overtimeEligible }) => ({
    payType,
    annualSalaryMinor,
    hourlyRateMinor,
    overtimeEligible,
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
 * Pass the days as someone asked for them. A change without an end is cut at the end of the
 * employment here, unless the table outlasts it, and we have to remember that it had none.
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
  const employment = await lockEmployment(tx, whose);
  const days = table.outlastsEmployment ? change.days : withinEmployment(employment, change.days);
  const cut = (await table.rows(whose)).filter((row) => overlaps(daysOf(row), days));
  const same = cut.filter((row) => isDeepStrictEqual(table.fact(row), fact));
  const endsWithEmployment = change.days.to === null && days.to !== null;
  const isSaid = () =>
    cover(same.map(daysOf), days) && (!endsWithEmployment || same.at(-1)!.endsWithEmployment);
  if (same.length === cut.length && (fact === null || isSaid())) return false;

  // Asked after the lock, so that a later version never seems to be recorded earlier.
  const recordedAt = clock.now();
  const version = (what: Fact, { from, to }: DayRange, endsWithEmployment: boolean) => ({
    ...whose,
    ...what,
    effectiveFrom: toDate(from),
    effectiveTo: to === null ? null : toDate(to),
    endsWithEmployment,
    recordedAt,
    recordedBy,
  });
  const kept = cut.flatMap((row) =>
    without(daysOf(row), days).map((rest) =>
      version(table.fact(row), rest, row.endsWithEmployment && rest.to === daysOf(row).to),
    ),
  );
  // First, because the database refuses two current rows for one day.
  await table.supersede(
    whose,
    cut.map((row) => row.id),
    recordedAt,
  );
  await table.insert(fact === null ? kept : [...kept, version(fact, days, endsWithEmployment)]);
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
 * Takes back that everything stops on the end date. What was planned for later comes back, and
 * a row that was cut in two becomes one again.
 *
 * Something may have been decided since the end was recorded, such as a counter-offer. When it
 * has no end, it goes on, and replaces the older plan as it would have done for anybody else.
 * When it was only meant until the end date, what comes after it is the last thing that was
 * decided without an end, or else the older plan.
 *
 * Returns the days on which something goes on or starts, and the first days of plans that are
 * not coming back.
 */
export async function reopenHistory<Fact extends object>(
  tx: Db,
  clock: Pick<Clock, 'now'>,
  table: EmploymentTable<Fact>,
  { companyId, employeeId, endDate, endRecordedAt, recordedBy }: Reopening,
): Promise<{ reopened: { fact: Fact; days: DayRange }[]; notRestored: Day[] }> {
  const whose = { companyId, employeeId };
  const onTheLastDay = (rows: Row<Fact>[]) =>
    rows.find((row) => daysOf(row).from < endDate && daysOf(row).to === endDate);
  const last = onTheLastDay(await table.rows(whose));
  const before = onTheLastDay(await table.rows(whose, knownAt(endRecordedAt)));
  const isSame = (one?: Row<Fact>, other?: Row<Fact>) =>
    isDeepStrictEqual(one && table.decision(one), other && table.decision(other));
  const closed = await table.rows(whose, replacedAt(endRecordedAt));
  const newest = (await table.rows(whose, openSince(endRecordedAt)))
    .sort((a, b) => a.recordedAt.getTime() - b.recordedAt.getTime())
    .at(-1);

  const reopened: { fact: Fact; days: DayRange }[] = [];
  const notRestored: Day[] = [];
  // Without a row there is nothing to say until when. Nobody removes a manager for a few weeks.
  const isReplaced = last ? newest && !isSame(newest, before) : before;
  if (isReplaced) {
    if (last && newest) {
      const from = last.endsWithEmployment ? daysOf(last).from : endDate;
      reopened.push({ fact: table.fact(newest), days: { from, to: null } });
    }
    notRestored.push(...closed.map((row) => daysOf(row).from).filter((from) => from >= endDate));
  } else {
    for (const row of closed) {
      const { from, to } = daysOf(row);
      if (from >= endDate) reopened.push({ fact: table.fact(row), days: { from, to } });
      else if (last && isSame(last, before)) {
        reopened.push({ fact: table.fact(last), days: { from: daysOf(last).from, to } });
      } else reopened.push({ fact: table.fact(row), days: { from: endDate, to } });
    }
  }
  for (const change of reopened) {
    await changeHistory(tx, clock, table, { ...whose, ...change, recordedBy });
  }
  return { reopened, notRestored };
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
