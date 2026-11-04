import { Injectable } from '@nestjs/common';
import { contains, eachDay, isWorkingDay, type Day } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { CalendarService } from '../companies';
import { PeopleService, type JobHours } from '../people';
import type { Period } from './entitlement';

/** A day that costs leave, with the time someone would have worked on it. */
export interface Workday {
  day: Day;
  minutes: number;
}

/** What leave costs on the days that were loaded. */
export class Workdays {
  private readonly jobs = new Map<string, JobHours[]>();

  constructor(
    private readonly holidays: ReadonlySet<Day>,
    hours: JobHours[],
  ) {
    for (const job of hours) {
      const known = this.jobs.get(job.employeeId);
      if (known) known.push(job);
      else this.jobs.set(job.employeeId, [job]);
    }
  }

  /** The days on which the company works, also for someone who has no job there. */
  in({ from, to }: Period): Day[] {
    return eachDay(from, to).filter((day) => isWorkingDay(day) && !this.holidays.has(day));
  }

  /**
   * Leaves out days without a job. The time of a day is rounded, and not the total, so that a
   * request costs exactly what payroll gets to see day by day.
   */
  of(employeeId: string, period: Period): Workday[] {
    const jobs = this.jobs.get(employeeId) ?? [];
    return this.in(period).flatMap((day) => {
      const job = jobs.find((range) => contains(range, day));
      return job ? [{ day, minutes: Math.round(job.weeklyMinutes / 5) }] : [];
    });
  }
}

export const total = (days: Workday[]) => days.reduce((sum, { minutes }) => sum + minutes, 0);

@Injectable()
export class WorkdaysService {
  constructor(
    private readonly people: PeopleService,
    private readonly calendar: CalendarService,
  ) {}

  async load(
    db: Db,
    companyId: string,
    employeeIds: string[],
    { from, to }: Period,
  ): Promise<Workdays> {
    const holidays = await this.calendar.holidaysBetween(companyId, from, to, db);
    const hours = await this.people.hoursBetween(companyId, employeeIds, from, to, db);
    return new Workdays(new Set(holidays.map(({ day }) => day)), hours);
  }
}
