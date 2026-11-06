import { Injectable } from '@nestjs/common';
import type { TimeEntry } from '@crewledger/contracts';
import { contains, type Day } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { PrismaService } from '../../platform/prisma.service';
import { PeopleService } from '../people';
import { splitWeek, type DayMinutes, type OvertimeRules } from './overtime';
import { STANDARD_POLICY } from './overtime-policies.service';

interface Row extends Pick<TimeEntry, 'day' | 'minutes' | 'kind'> {
  employeeId: string;
  timesheetId: string;
  /** Null when the company had chosen nothing by then. */
  weeklyThresholdMinutes: number | null;
  dailyMinimumMinutes: number | null;
}

/** For other modules. Nothing here checks who is asking. */
@Injectable()
export class TimeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly people: PeopleService,
  ) {}

  /**
   * The approved time of people on the days in [from, to), by employee and in the order of the
   * days. Someone without any has an empty list, and a day without any is not in it.
   *
   * Regular, overtime and rest-day minutes do not overlap, so add them up per segment and pass
   * them on as they are. Whether someone gets more for overtime depends on their pay, which
   * this knows nothing about.
   *
   * Overtime is about a whole week. When one crosses the edge of the period, all of it is
   * counted, and each day is returned to the period it is in.
   *
   * Leaves out days on which someone is not employed. A last day can be recorded after the week
   * was approved.
   */
  async approvedMinutes(
    companyId: string,
    employeeIds: string[],
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<Map<string, DayMinutes[]>> {
    // One query, so that a week that is approved right now is in it completely or not at all.
    const rows = await db.$queryRaw<Row[]>`
      SELECT t.employee_id AS "employeeId", t.id AS "timesheetId",
        e.day::text AS day, e.minutes, e.kind::text AS kind,
        o.weekly_threshold_minutes AS "weeklyThresholdMinutes",
        o.daily_minimum_minutes AS "dailyMinimumMinutes"
      FROM timesheets t
      JOIN timesheet_entries e ON e.company_id = t.company_id AND e.timesheet_id = t.id
      LEFT JOIN LATERAL (
        SELECT weekly_threshold_minutes, daily_minimum_minutes
        FROM overtime_policies
        WHERE company_id = t.company_id AND effective_from <= t.week_start
        ORDER BY effective_from DESC
        LIMIT 1
      ) AS o ON true
      WHERE t.company_id = ${companyId}::uuid AND t.employee_id = ANY(${employeeIds}::uuid[])
        AND t.status = 'approved'
        AND t.week_start < ${to}::date AND t.week_end > ${from}::date
        -- No week is longer. The index can skip the years before the period with this.
        AND t.week_start > ${from}::date - 7
      ORDER BY t.week_start, e.day`;

    const employments = await this.people.employments(companyId, employeeIds, db);
    const weeks = new Map<string, Row[]>();
    for (const row of rows) {
      if (!contains(employments.get(row.employeeId)!, row.day)) continue;
      const week = weeks.get(row.timesheetId);
      if (week) week.push(row);
      else weeks.set(row.timesheetId, [row]);
    }
    const minutes = new Map<string, DayMinutes[]>(employeeIds.map((id) => [id, []]));
    for (const week of weeks.values()) {
      const [first] = week;
      const days = splitWeek(week, rulesOf(first!)).filter(({ day }) => from <= day && day < to);
      minutes.get(first!.employeeId)!.push(...days);
    }
    return minutes;
  }
}

const rulesOf = ({ weeklyThresholdMinutes, dailyMinimumMinutes }: Row): OvertimeRules => ({
  weeklyThresholdMinutes: weeklyThresholdMinutes ?? STANDARD_POLICY.weeklyThresholdMinutes,
  dailyMinimumMinutes: dailyMinimumMinutes ?? STANDARD_POLICY.dailyMinimumMinutes,
});
