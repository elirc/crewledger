import { Injectable } from '@nestjs/common';
import type { PayScheduleChange, PayScheduleEntry } from '@crewledger/contracts';
import { toDay, type Day } from '@crewledger/dates';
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
  lockEmployment,
  withinEmployment,
  type DatedTable,
  type Whose,
} from '../people';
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
    { scheduleId, effectiveFrom }: PayScheduleChange,
  ): Promise<PayScheduleEntry[]> {
    await this.access.assert(actor, 'pay_schedule.update', employeeId);
    const { companyId, today, userId: recordedBy } = actor;
    const whose = { companyId, employeeId };
    const days = { from: effectiveFrom, to: null };
    await this.prisma.transaction(async (tx) => {
      // The lock makes everything that we check here hold until the change is made.
      withinEmployment(await lockEmployment(tx, whose), days);
      if (scheduleId !== null) {
        const { firstDay } = await findSchedule(tx, companyId, scheduleId);
        assertHasPeriods(toDay(firstDay), effectiveFrom);
      }
      await assertNotPaidElsewhere(tx, whose, scheduleId, effectiveFrom, today);
      const changed = await changeHistory(tx, this.clock, assignments(tx), {
        ...whose,
        days,
        fact: scheduleId === null ? null : { scheduleId },
        recordedBy,
      });
      if (!changed) return;
      const target = { type: 'employee', id: employeeId, companyId };
      await this.audit.record(tx, actor, 'pay_schedule.assigned', target, {
        scheduleId,
        effectiveFrom,
      });
    });
    return this.list(actor, employeeId);
  }
}

interface AssignmentFact {
  scheduleId: string;
}
const assignmentFact = ({ scheduleId }: AssignmentFact) => ({ scheduleId });

const assignments = (db: Db): DatedTable<AssignmentFact> => ({
  outlastsEmployment: true,
  rows: async (whose) => {
    const rows = await db.payScheduleAssignment.findMany({
      where: { ...whose, supersededAt: null },
      orderBy: { effectiveFrom: 'asc' },
    });
    return rows.map((row) => ({ ...row, endsWithEmployment: false }));
  },
  fact: assignmentFact,
  decision: assignmentFact,
  supersede: (whose, ids, supersededAt) =>
    db.payScheduleAssignment.updateMany({
      where: { ...whose, id: { in: ids } },
      data: { supersededAt },
    }),
  insert: (versions) =>
    db.payScheduleAssignment.createMany({
      data: versions.map(({ endsWithEmployment: _never, ...version }) => version),
    }),
});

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
 * Someone who goes to another schedule for days that were paid would be paid for them twice.
 * Until there are runs to look at, a period counts as paid when its pay day has come.
 */
async function assertNotPaidElsewhere(
  tx: Db,
  { companyId, employeeId }: Whose,
  scheduleId: string | null,
  effectiveFrom: Day,
  today: Day,
): Promise<void> {
  const [paid] = await tx.$queryRaw<{ until: Day | null }[]>`
    SELECT max(LEAST(p.end_date, a.effective_to))::text AS until
    FROM pay_schedule_assignments a
    JOIN pay_periods p ON p.company_id = a.company_id AND p.schedule_id = a.schedule_id
    WHERE a.company_id = ${companyId}::uuid AND a.employee_id = ${employeeId}::uuid
      AND a.superseded_at IS NULL AND a.schedule_id IS DISTINCT FROM ${scheduleId}::uuid
      AND p.pay_date <= ${today}::date
      AND daterange(a.effective_from, a.effective_to)
        && (daterange(p.start_date, p.end_date) * daterange(${effectiveFrom}::date, NULL))`;
  const until = paid?.until;
  if (!until) return;
  throw AppError.conflict(
    'paid_by_other_schedule',
    `The pay day for the days before ${until} has come, on the schedule this person has now`,
    [{ path: 'effectiveFrom', message: `Choose ${until} or a later day` }],
  );
}
