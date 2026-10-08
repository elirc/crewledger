import { Injectable } from '@nestjs/common';
import type {
  AddHoliday,
  CalendarChoice,
  CreateHolidayCalendar,
  Holiday,
  HolidayCalendarList,
  HolidayCalendarSummary,
} from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import type { Db, Prisma } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { CompaniesService } from './companies.service';

/**
 * Shared calendars and those of the company, never those of another one. The database cannot
 * enforce this with a composite foreign key, because a shared calendar has no company. So
 * every query here has this condition, also `holidaysBetween`, which follows a choice that we
 * checked when it was made.
 */
const visibleTo = (companyId: string): Prisma.HolidayCalendarWhereInput => ({
  OR: [{ companyId: null }, { companyId }],
});

@Injectable()
export class CalendarService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly companies: CompaniesService,
  ) {}

  /**
   * The public holidays in [from, to), in order, from the calendar that was in use on each
   * day. For other modules. Weekends are not left out, so ask `isWorkingDay` if that matters.
   *
   * The list is empty for a company without a calendar, and also for a year that nobody has
   * filled in yet. The two look the same from here.
   */
  async holidaysBetween(
    companyId: string,
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<Holiday[]> {
    return db.$queryRaw<Holiday[]>`
      SELECT h.day::text AS day, h.name
      FROM (
        SELECT calendar_id, effective_from AS first_day,
          lead(effective_from) OVER (ORDER BY effective_from) AS next_day
        FROM holiday_calendar_choices WHERE company_id = ${companyId}::uuid
      ) AS choice
      JOIN holiday_calendars c ON c.id = choice.calendar_id
        AND (c.company_id IS NULL OR c.company_id = ${companyId}::uuid)
      JOIN public_holidays h ON h.calendar_id = c.id
        AND h.day >= choice.first_day AND (choice.next_day IS NULL OR h.day < choice.next_day)
      WHERE h.day >= ${from}::date AND h.day < ${to}::date
      ORDER BY h.day`;
  }

  async list(actor: UserActor, from: Day, to: Day): Promise<Holiday[]> {
    this.access.assertCompany(actor, 'company.read');
    return this.holidaysBetween(actor.companyId, from, to);
  }

  /** The calendars a company can use, and which of them it does. */
  async calendars(actor: UserActor): Promise<HolidayCalendarList> {
    this.access.assertCompany(actor, 'company.read');
    const db = this.prisma.client;
    const [rows, choices] = await Promise.all([
      db.holidayCalendar.findMany({
        where: visibleTo(actor.companyId),
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
      }),
      this.choices(db, actor.companyId),
    ]);
    return { items: rows.map(summary), choices };
  }

  /**
   * Takes the place of choices for later days as well, planned or already in use. The days
   * before it keep the calendar they had, because they may be paid already.
   */
  async choose(actor: UserActor, choice: CalendarChoice): Promise<CalendarChoice[]> {
    this.access.assertCompany(actor, 'company.update');
    const { companyId } = actor;
    const { calendarId, from } = choice;
    return this.prisma.transaction(async (tx) => {
      if (calendarId) await this.visible(tx, companyId, calendarId);
      await this.companies.lock(tx, companyId);
      const replaced = (await this.choices(tx, companyId)).filter((old) => old.from >= from);
      const effectiveFrom = toDate(from);
      await tx.holidayCalendarChoice.deleteMany({
        where: { companyId, effectiveFrom: { gte: effectiveFrom } },
      });
      await tx.holidayCalendarChoice.create({ data: { companyId, calendarId, effectiveFrom } });
      const target = { type: 'company', id: companyId };
      await this.audit(tx, actor, 'holiday_calendar.chosen', target, {
        calendarId,
        from,
        replaced,
      });
      return this.choices(tx, companyId);
    });
  }

  /** What is in one calendar, so that you can look before you choose it. */
  async holidaysOf(actor: UserActor, calendarId: string, from: Day, to: Day): Promise<Holiday[]> {
    this.access.assertCompany(actor, 'company.read');
    const { id } = await this.visible(this.prisma.client, actor.companyId, calendarId);
    const rows = await this.prisma.client.publicHoliday.findMany({
      where: { calendarId: id, day: { gte: toDate(from), lt: toDate(to) } },
      orderBy: { day: 'asc' },
    });
    return rows.map(({ day, name }) => ({ day: toDay(day), name }));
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
      await this.audit(tx, actor, 'holiday_calendar.created', calendarTarget(created.id), {
        name,
        copyFromId,
      });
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
      await this.audit(tx, actor, 'holiday.added', calendarTarget(calendarId), { day, name });
      return { day, name };
    });
  }

  async removeHoliday(actor: UserActor, calendarId: string, day: Day): Promise<void> {
    this.access.assertCompany(actor, 'company.update');
    await this.prisma.transaction(async (tx) => {
      await this.own(tx, actor.companyId, calendarId);
      const [removed] = await tx.$queryRaw<{ name: string }[]>`
        DELETE FROM public_holidays WHERE calendar_id = ${calendarId}::uuid AND day = ${day}::date
        RETURNING name`;
      if (!removed) throw AppError.notFound('The holiday');
      const { name } = removed;
      await this.audit(tx, actor, 'holiday.removed', calendarTarget(calendarId), { day, name });
    });
  }

  /** Throws 404 for a calendar the company may not use, as if it did not exist. */
  private async visible(db: Db, companyId: string, calendarId: string) {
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

  private async choices(db: Db, companyId: string): Promise<CalendarChoice[]> {
    const rows = await db.holidayCalendarChoice.findMany({
      where: { companyId },
      orderBy: { effectiveFrom: 'asc' },
    });
    return rows.map((row) => ({ calendarId: row.calendarId, from: toDay(row.effectiveFrom) }));
  }

  private async audit(
    tx: Db,
    actor: UserActor,
    action: string,
    target: { type: string; id: string },
    details: Prisma.InputJsonObject,
  ): Promise<void> {
    await tx.auditEntry.create({
      data: {
        companyId: actor.companyId,
        actorId: actor.userId,
        actorType: actor.type,
        action,
        targetType: target.type,
        targetId: target.id,
        details,
      },
    });
  }
}

const calendarTarget = (id: string) => ({ type: 'holiday_calendar', id });

const summary = (row: {
  id: string;
  companyId: string | null;
  name: string;
}): HolidayCalendarSummary => ({ id: row.id, name: row.name, shared: row.companyId === null });
