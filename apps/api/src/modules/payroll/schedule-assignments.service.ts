import { Injectable } from '@nestjs/common';
import type {
  PayPeriodDetails,
  PayScheduleChange,
  PayScheduleChanged,
  PayScheduleEntry,
} from '@crewledger/contracts';
import { toDay, type Day, type DayRange } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import {
  changeHistory,
  datesOf,
  daysOf,
  lockEmployment,
  withinEmployment,
  type DatedTable,
  type Whose,
} from '../people';
import { scheduleAssignments, type AssignmentFact } from './dated-tables';
import { findSchedule } from './pay-schedules.service';

/** Which schedule pays someone, on which days. */
@Injectable()
export class ScheduleAssignmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
  ) {}

  /** Newest first. Days without an entry are not paid. */
  async list(actor: UserActor, employeeId: string): Promise<PayScheduleEntry[]> {
    await this.access.assert(actor, 'payroll.read', employeeId);
    const rows = await this.prisma.client.payScheduleAssignment.findMany({
      where: { companyId: actor.companyId, employeeId, supersededAt: null },
      orderBy: { effectiveFrom: 'desc' },
      select: {
        schedule: { select: { id: true, name: true } },
        effectiveFrom: true,
        effectiveTo: true,
      },
    });
    return rows.map(({ schedule, ...days }) => ({ schedule, ...datesOf(days) }));
  }

  /**
   * This may be in the middle of a period. Each of the two schedules then pays the days that
   * someone was on it, the same as for a person who joins or leaves on that day.
   */
  async change(
    actor: UserActor,
    employeeId: string,
    { scheduleId, effectiveFrom, replacesLater }: PayScheduleChange,
  ): Promise<PayScheduleChanged> {
    await this.access.assert(actor, 'pay_schedule.update', employeeId);
    const { companyId, today, userId: recordedBy } = actor;
    const whose = { companyId, employeeId };
    const days = { from: effectiveFrom, to: null };
    const missed = await this.prisma.transaction(async (tx) => {
      // The lock makes everything that we check here hold until the change is made.
      const employed = withinEmployment(await lockEmployment(tx, whose), days);
      if (scheduleId !== null) {
        const { firstDay } = await findSchedule(tx, companyId, scheduleId);
        assertHasPeriods(toDay(firstDay), effectiveFrom);
      }
      await assertPayDaysToCome(tx, whose, scheduleId, employed, today);
      const table = scheduleAssignments(tx);
      if (!replacesLater) assertNothingLater(await table.rows(whose), scheduleId, effectiveFrom);
      const missedPeriods = await findMissedPeriods(tx, whose, scheduleId, employed, today);
      const changed = await changeHistory(tx, this.clock, table, {
        ...whose,
        days,
        fact: scheduleId === null ? null : { scheduleId },
        recordedBy,
      });
      if (!changed) return [];
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'pay_schedule.assigned', target, {
        scheduleId,
        effectiveFrom,
        missedPeriods: missedPeriods.map((period) => period.startDate),
      });
      return missedPeriods;
    });
    return { items: await this.list(actor, employeeId), missedPeriods: missed };
  }
}

/** Days before the first period would look as if they were paid. */
function assertHasPeriods(firstDay: Day, effectiveFrom: Day): void {
  if (effectiveFrom >= firstDay) return;
  throw AppError.invalid(
    'before_first_period',
    `The first period of this schedule starts on ${firstDay}. Choose that day or a later one`,
    [{ path: 'effectiveFrom', message: `Choose ${firstDay} or a later day` }],
  );
}

/**
 * Moving days from one schedule to another only works while both still have to pay them. When the
 * old one has, they would be paid twice. When the new one has, it did so without this person, and
 * the old one is going to leave them out.
 *
 * Until there are runs, a pay day that has come stands for "paid". This has to look at the runs
 * before the first one can be finalised, because that is when the money is decided.
 */
async function assertPayDaysToCome(
  tx: Db,
  { companyId, employeeId }: Whose,
  scheduleId: string | null,
  days: DayRange,
  today: Day,
): Promise<void> {
  const [passed] = await tx.$queryRaw<{ until: Day | null }[]>`
    SELECT max(LEAST(p.end_date, a.effective_to))::text AS until
    FROM pay_schedule_assignments a
    JOIN pay_periods p ON p.company_id = a.company_id
      AND p.schedule_id IN (a.schedule_id, ${scheduleId}::uuid)
    WHERE a.company_id = ${companyId}::uuid AND a.employee_id = ${employeeId}::uuid
      AND a.superseded_at IS NULL AND a.schedule_id IS DISTINCT FROM ${scheduleId}::uuid
      AND p.pay_date <= ${today}::date
      AND daterange(a.effective_from, a.effective_to)
        && (daterange(p.start_date, p.end_date) * daterange(${days.from}::date, ${days.to}::date))`;
  const until = passed?.until;
  if (!until) return;
  const message = `Choose ${until} or a later day`;
  throw AppError.conflict(
    'pay_day_has_come',
    `The pay day for some of these days has come already. ${message}`,
    [{ path: 'effectiveFrom', message }],
  );
}

/**
 * Today, or the day after a period that has been paid before it is over. What counts for the whole
 * of a period cannot change on its last days any more. "Paid" means the same as above, and has to
 * become a look at the runs together with it.
 */
export async function firstUnpaidDay(
  tx: Db,
  { companyId, employeeId }: Whose,
  today: Day,
): Promise<Day> {
  const [paid] = await tx.$queryRaw<{ until: Day | null }[]>`
    SELECT max(p.end_date)::text AS until
    FROM pay_schedule_assignments a
    JOIN pay_periods p ON p.company_id = a.company_id AND p.schedule_id = a.schedule_id
    WHERE a.company_id = ${companyId}::uuid AND a.employee_id = ${employeeId}::uuid
      AND a.superseded_at IS NULL
      AND p.pay_date <= ${today}::date AND p.end_date > ${today}::date
      AND daterange(a.effective_from, a.effective_to) && daterange(p.start_date, p.end_date)`;
  return paid?.until ?? today;
}

/** A change counts from its first day on, so it would take a later one away. */
function assertNothingLater(
  rows: Awaited<ReturnType<DatedTable<AssignmentFact>['rows']>>,
  scheduleId: string | null,
  effectiveFrom: Day,
): void {
  const starts = rows.map((row) => daysOf(row).from);
  const changes = rows.flatMap((row) => {
    const { from, to } = daysOf(row);
    const isOther = row.scheduleId !== scheduleId;
    const stops = to !== null && scheduleId !== null && !starts.includes(to);
    return [...(isOther ? [from] : []), ...(stops ? [to] : [])];
  });
  const [later] = changes.filter((day) => day > effectiveFrom).sort();
  if (!later) return;
  throw AppError.conflict(
    'later_schedule',
    `There is another change on ${later}, and this one would replace it`,
  );
}

/**
 * The periods that a schedule has paid while this person was on none, for at least one of the
 * days. They got nothing for those, and no later run is going to find that out by itself.
 */
function findMissedPeriods(
  tx: Db,
  { companyId, employeeId }: Whose,
  scheduleId: string | null,
  days: DayRange,
  today: Day,
): Promise<PayPeriodDetails[]> {
  return tx.$queryRaw<PayPeriodDetails[]>`
    SELECT p.id, p.start_date::text AS "startDate", p.end_date::text AS "endDate",
      p.pay_date::text AS "payDate"
    FROM pay_periods p
    CROSS JOIN LATERAL (
      SELECT daterange(p.start_date, p.end_date)
        * daterange(${days.from}::date, ${days.to}::date) AS days
    ) AS worked
    WHERE p.company_id = ${companyId}::uuid AND p.schedule_id = ${scheduleId}::uuid
      AND p.pay_date <= ${today}::date AND NOT isempty(worked.days)
      AND NOT worked.days <@ COALESCE((
        SELECT range_agg(daterange(a.effective_from, a.effective_to))
        FROM pay_schedule_assignments a
        WHERE a.company_id = ${companyId}::uuid AND a.employee_id = ${employeeId}::uuid
          AND a.superseded_at IS NULL
      ), '{}'::datemultirange)
    ORDER BY p.start_date`;
}
