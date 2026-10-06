import { Injectable } from '@nestjs/common';
import type {
  AddHoliday,
  CreateHolidayCalendar,
  Holiday,
  HolidayCalendarSummary,
} from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import type { Db, Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';

/**
 * Shared calendars and those of the company, never those of another one. The database cannot
 * enforce this with a composite foreign key, because a shared calendar has no company. So
 * every query here uses it, also the ones that follow a link we checked when it was made.
 */
const visibleTo = (companyId: string): Prisma.HolidayCalendarWhereInput => ({
  OR: [{ companyId: null }, { companyId }],
});

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
  ) {}

  /**
   * The public holidays in [from, to), in order. Empty for a company without a calendar.
   * For other modules. Weekends are not left out, so ask `isWorkingDay` if that matters.
   */
  async holidaysBetween(
    companyId: string,
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<Holiday[]> {
    return this.holidays(db, from, to, {
      usedBy: { some: { companyId } },
      ...visibleTo(companyId),
    });
  }

  async list(actor: UserActor, from: Day, to: Day): Promise<Holiday[]> {
    this.access.assertCompany(actor, 'company.read');
    return this.holidaysBetween(actor.companyId, from, to);
  }

  async calendars(actor: UserActor): Promise<HolidayCalendarSummary[]> {
    this.access.assertCompany(actor, 'company.read');
    const rows = await this.prisma.client.holidayCalendar.findMany({
      where: visibleTo(actor.companyId),
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
    return rows.map(summary);
  }

  /** What is in one calendar, so that you can look before you choose it. */
  async holidaysOf(actor: UserActor, calendarId: string, from: Day, to: Day): Promise<Holiday[]> {
    this.access.assertCompany(actor, 'company.read');
    const { id } = await this.visible(this.prisma.client, actor.companyId, calendarId);
    return this.holidays(this.prisma.client, from, to, { id });
  }

  /** A calendar of the company's own, usually a copy of a shared one to add a few days to. */
  async create(actor: UserActor, input: CreateHolidayCalendar): Promise<HolidayCalendarSummary> {
    this.access.assertCompany(actor, 'company.update');
    const { companyId } = actor;
    const { name, copyFromId } = input;
    return this.prisma.transaction(async (tx) => {
      if (copyFromId) await this.visible(tx, companyId, copyFromId);
      const [created] = await tx.holidayCalendar.createManyAndReturn({
        data: [{ companyId, name }],
        skipDuplicates: true,
      });
      if (!created) {
        throw AppError.conflict(
          'calendar_name_taken',
          'You already have a calendar with this name',
        );
      }
      if (copyFromId) {
        await tx.$executeRaw`
          INSERT INTO public_holidays (calendar_id, day, name)
          SELECT ${created.id}::uuid, day, name FROM public_holidays
          WHERE calendar_id = ${copyFromId}::uuid`;
      }
      await this.audit(tx, actor, created.id, 'holiday_calendar.created', { name, copyFromId });
      return summary(created);
    });
  }

  async addHoliday(actor: UserActor, calendarId: string, holiday: AddHoliday): Promise<Holiday> {
    this.access.assertCompany(actor, 'company.update');
    return this.prisma.transaction(async (tx) => {
      await this.own(tx, actor.companyId, calendarId);
      const { day, name } = holiday;
      const { count } = await tx.publicHoliday.createMany({
        data: [{ calendarId, day: toDate(day), name }],
        skipDuplicates: true,
      });
      if (count === 0) {
        throw AppError.conflict('holiday_exists', 'This day is already a public holiday');
      }
      await this.audit(tx, actor, calendarId, 'holiday.added', { day, name });
      return { day, name };
    });
  }

  async removeHoliday(actor: UserActor, calendarId: string, day: Day): Promise<void> {
    this.access.assertCompany(actor, 'company.update');
    await this.prisma.transaction(async (tx) => {
      await this.own(tx, actor.companyId, calendarId);
      const { count } = await tx.publicHoliday.deleteMany({
        where: { calendarId, day: toDate(day) },
      });
      if (count === 0) throw AppError.notFound('The holiday');
      await this.audit(tx, actor, calendarId, 'holiday.removed', { day });
    });
  }

  /** Throws 404 for a calendar the company may not use, as if it did not exist. */
  async visible(db: Db, companyId: string, calendarId: string) {
    const calendar = await db.holidayCalendar.findFirst({
      where: { id: calendarId, ...visibleTo(companyId) },
    });
    if (!calendar) throw AppError.notFound('The holiday calendar');
    return calendar;
  }

  private async own(db: Db, companyId: string, calendarId: string): Promise<void> {
    const calendar = await this.visible(db, companyId, calendarId);
    if (calendar.companyId === companyId) return;
    throw new AppError(
      403,
      'calendar_is_shared',
      'Other companies use this calendar too. Make a copy to change it',
    );
  }

  private async holidays(
    db: Db,
    from: Day,
    to: Day,
    calendar: Prisma.HolidayCalendarWhereInput,
  ): Promise<Holiday[]> {
    const rows = await db.publicHoliday.findMany({
      where: { day: { gte: toDate(from), lt: toDate(to) }, calendar },
      orderBy: { day: 'asc' },
    });
    return rows.map(({ day, name }) => ({ day: toDay(day), name }));
  }

  private async audit(
    tx: Db,
    actor: UserActor,
    calendarId: string,
    action: string,
    details: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.auditEntry.create({
      data: {
        companyId: actor.companyId,
        actorId: actor.userId,
        actorType: actor.type,
        action,
        targetType: 'holiday_calendar',
        targetId: calendarId,
        details,
      },
    });
  }
}

const summary = (row: {
  id: string;
  companyId: string | null;
  name: string;
}): HolidayCalendarSummary => ({ id: row.id, name: row.name, shared: row.companyId === null });
