import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import type {
  SaveTimesheet,
  SubmitTimesheet,
  TimeEntry,
  TimesheetDetails,
  TimesheetList,
  TimesheetQuery,
  TimesheetStatus,
} from '@crewledger/contracts';
import {
  addDays,
  contains,
  intersect,
  toDate,
  toDay,
  type Day,
  type DayRange,
} from '@crewledger/dates';
import type { Db, Prisma, Timesheet } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { ApprovalsService } from '../approvals';
import { CompaniesService } from '../companies';
import { PeopleService } from '../people';
import { OvertimePoliciesService } from './overtime-policies.service';
import { daysOn, weekOf, type Week } from './week';

interface LockedSheet extends Week {
  id: string;
  status: TimesheetStatus;
  version: number;
}

interface Whose {
  companyId: string;
  employeeId: string;
}

const covering = (day: Day): Prisma.TimesheetWhereInput => ({
  weekStart: { lte: toDate(day) },
  weekEnd: { gt: toDate(day) },
});

/**
 * The weeks that people fill in, and what comes of them. Only approved ones are paid, and an
 * approved one never changes again.
 */
@Injectable()
export class TimesheetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly approvals: ApprovalsService,
    private readonly companies: CompaniesService,
    private readonly people: PeopleService,
    private readonly policies: OvertimePoliciesService,
  ) {}

  async list(
    actor: UserActor,
    { page, pageSize, status, employeeId }: TimesheetQuery,
  ): Promise<TimesheetList> {
    const { companyId } = actor;
    const db = this.prisma.client;
    const where: Prisma.TimesheetWhereInput = {
      companyId,
      status,
      employeeId,
      employee: await this.access.employeeFilter(actor, 'timesheet.read'),
    };
    const [rows, total] = await Promise.all([
      db.timesheet.findMany({
        where,
        orderBy: [{ weekStart: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.timesheet.count({ where }),
    ]);
    const sums = await db.timesheetEntry.groupBy({
      by: ['timesheetId'],
      where: { companyId, timesheetId: { in: rows.map(({ id }) => id) } },
      _sum: { minutes: true },
    });
    const minutes = new Map(sums.map((sum) => [sum.timesheetId, sum._sum.minutes ?? 0]));
    const names = await this.people.names(
      companyId,
      rows.map((row) => row.employeeId),
    );
    const data = rows.map((row) => ({
      id: row.id,
      employee: { id: row.employeeId, name: names.get(row.employeeId)! },
      ...stateOf(row),
      totalMinutes: minutes.get(row.id) ?? 0,
    }));
    return { data, total, page };
  }

  async read(actor: UserActor, employeeId: string, day: Day): Promise<TimesheetDetails> {
    const { companyId } = actor;
    const db = this.prisma.client;
    const sheet = await db.timesheet.findFirst({
      where: { companyId, employeeId, ...covering(day) },
      include: { entries: { orderBy: [{ day: 'asc' }, { id: 'asc' }] } },
    });
    await this.assertMayRead(actor, employeeId, sheet?.id);
    const names = await this.people.names(companyId, [employeeId]);
    const employee = { id: employeeId, name: names.get(employeeId)! };
    if (!sheet) {
      const week = await this.newWeek(db, { companyId, employeeId }, day);
      return {
        id: null,
        version: 0,
        employee,
        ...week,
        status: 'draft',
        totalMinutes: 0,
        submittedAt: null,
        entries: [],
        restDays: await this.restDays(db, companyId, week),
      };
    }
    const entries = sheet.entries.map(toEntry);
    return {
      id: sheet.id,
      version: sheet.version,
      employee,
      ...stateOf(sheet),
      totalMinutes: entries.reduce((sum, { minutes }) => sum + minutes, 0),
      entries,
      restDays: await this.restDays(db, companyId, weekFrom(sheet)),
    };
  }

  async save(
    actor: UserActor,
    employeeId: string,
    day: Day,
    { version, entries }: SaveTimesheet,
  ): Promise<TimesheetDetails> {
    await this.access.assert(actor, 'timesheet.submit', employeeId);
    const { companyId, today } = actor;
    const whose = { companyId, employeeId };
    await this.prisma.transaction(async (tx) => {
      const sheet = await this.open(tx, whose, day, today);
      assertDraft(sheet, version);
      const employment = await this.people.employment(companyId, employeeId, tx);
      assertDays(entries, sheet, employment, today);
      assertRestDays(entries, await this.restDays(tx, companyId, sheet));
      await tx.timesheetEntry.deleteMany({ where: { companyId, timesheetId: sheet.id } });
      await tx.timesheetEntry.createMany({
        data: entries.map((entry) => ({
          companyId,
          timesheetId: sheet.id,
          ...entry,
          day: toDate(entry.day),
        })),
      });
      await tx.timesheet.update({ where: { id: sheet.id }, data: { version: version + 1 } });
    });
    return this.read(actor, employeeId, day);
  }

  /**
   * Not before the last day, because an approved week is closed and nobody could add the rest.
   *
   * Someone who does not work here after this week can submit it earlier. Their last day is often
   * one on which they do not work, and once it is over they cannot submit anything.
   */
  async submit(
    actor: UserActor,
    employeeId: string,
    day: Day,
    { version }: SubmitTimesheet,
  ): Promise<TimesheetDetails> {
    await this.access.assert(actor, 'timesheet.submit', employeeId);
    const { companyId, today } = actor;
    await this.prisma.transaction(async (tx) => {
      const sheet = await this.lock(tx, { companyId, employeeId }, day);
      if (sheet) assertDraft(sheet, version);
      const entries = await tx.timesheetEntry.count({
        where: { companyId, timesheetId: { in: sheet ? [sheet.id] : [] } },
      });
      if (!sheet || entries === 0) {
        throw new BadRequestException('Enter your time first. There is nothing to approve yet');
      }
      const employment = await this.people.employment(companyId, employeeId, tx);
      const leaves = employment.to !== null && employment.to <= sheet.to;
      const lastDay = addDays(sheet.to, -1);
      if (!leaves && today < lastDay) {
        throw new BadRequestException(`You can submit this week on ${lastDay}, its last day`);
      }

      const names = await this.people.names(companyId, [employeeId], tx);
      const approvalRequestId = await this.approvals.start(tx, actor, {
        subjectType: 'timesheet',
        subjectId: sheet.id,
        aboutEmployeeId: employeeId,
        summary: `Timesheet of ${names.get(employeeId)}, ${sheet.from} to ${addDays(sheet.to, -1)}`,
        link: `/timesheets/${employeeId}/${sheet.from}`,
      });
      await tx.timesheet.update({
        where: { id: sheet.id },
        data: { status: 'submitted', submittedAt: this.clock.now(), approvalRequestId },
      });
    });
    return this.read(actor, employeeId, day);
  }

  /** Makes a draft again of a week that waits for approval, or that was rejected. */
  async recall(actor: UserActor, employeeId: string, day: Day): Promise<TimesheetDetails> {
    await this.access.assert(actor, 'timesheet.submit', employeeId);
    const { companyId } = actor;
    await this.prisma.transaction(async (tx) => {
      const sheet = await this.lock(tx, { companyId, employeeId }, day);
      if (!sheet || sheet.status === 'draft') {
        throw new ConflictException('This week has not been submitted');
      }
      if (sheet.status === 'approved') throw new ConflictException(REASONS.approved);
      if (sheet.status === 'submitted') {
        // Refuses when someone decided a moment ago and we have not heard of it yet.
        await this.approvals.cancel(tx, companyId, 'timesheet', sheet.id);
      }
      await tx.timesheet.update({
        where: { id: sheet.id },
        data: { status: 'draft', submittedAt: null, decidedAt: null, approvalRequestId: null },
      });
    });
    return this.read(actor, employeeId, day);
  }

  /**
   * What the approvers decided. The event can come again, also after the week was rejected,
   * recalled and submitted once more. So only the request that the week waits for counts.
   */
  async complete(
    companyId: string,
    id: string,
    approvalRequestId: string,
    outcome: 'approved' | 'rejected',
  ): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const [sheet] = await tx.timesheet.updateManyAndReturn({
        where: { companyId, id, approvalRequestId, status: 'submitted' },
        data: { status: outcome, decidedAt: this.clock.now() },
      });
      if (!sheet || outcome !== 'approved') return;
      const { employeeId } = sheet;
      const { from, to } = weekFrom(sheet);
      await this.outbox.publish(tx, companyId, 'timesheet.approved', {
        timesheetId: id,
        employeeId,
        from,
        to,
      });
    });
  }

  /**
   * Also for the approver, for as long as it waits for them. That is not always someone above
   * the employee: it can be a company admin, or a colleague who stands in.
   */
  private async assertMayRead(actor: UserActor, employeeId: string, id?: string): Promise<void> {
    if (await this.access.can(actor, 'timesheet.read', employeeId)) return;
    if (id && (await this.approvals.isWaitingFor(actor, 'timesheet', id))) return;
    // Knows whether this is a 403, or a 404 because it is about another company.
    await this.access.assert(actor, 'timesheet.read', employeeId);
  }

  /** The timesheet for the week of a day, locked. Makes one when there is none. */
  private async open(tx: Db, whose: Whose, day: Day, today: Day): Promise<LockedSheet> {
    const existing = await this.lock(tx, whose, day);
    if (existing) return existing;

    const week = await this.newWeek(tx, whose, day);
    if (week.from > today) throw new BadRequestException('This week has not started yet');
    const employment = await this.people.employment(whose.companyId, whose.employeeId, tx);
    if (!intersect(employment, week)) {
      throw new BadRequestException('You are not employed in this week');
    }
    // When another request was first, this waits until it is done and then adds nothing.
    await tx.timesheet.createMany({
      data: [{ ...whose, weekStart: toDate(week.from), weekEnd: toDate(week.to) }],
      skipDuplicates: true,
    });
    const opened = await this.lock(tx, whose, day);
    if (opened) return opened;
    // The other one had different weeks, because the setting changed in between.
    throw new ConflictException('The weeks of your company have just changed. Try again');
  }

  /** So that saving, submitting and recalling a week happen one after the other. */
  private async lock(
    tx: Db,
    { companyId, employeeId }: Whose,
    day: Day,
  ): Promise<LockedSheet | null> {
    const [sheet] = await tx.$queryRaw<LockedSheet[]>`
      SELECT id, week_start::text AS "from", week_end::text AS "to", status::text, version
      FROM timesheets
      WHERE company_id = ${companyId}::uuid AND employee_id = ${employeeId}::uuid
        AND week_start <= ${day}::date AND week_end > ${day}::date
      FOR UPDATE`;
    return sheet ?? null;
  }

  private async restDays(db: Db, companyId: string, week: Week): Promise<Day[]> {
    const { restDays } = await this.policies.forWeek(db, companyId, week.from);
    return daysOn(restDays, week);
  }

  /** The week that a day without a timesheet belongs to. */
  private async newWeek(db: Db, whose: Whose, day: Day): Promise<Week> {
    const { weekStartsOn } = await this.companies.details(whose.companyId, db);
    const existing = await db.timesheet.findMany({
      where: {
        ...whose,
        // Whatever the week is, it has no day before or after these.
        weekStart: { lt: toDate(addDays(day, 7)) },
        weekEnd: { gt: toDate(addDays(day, -6)) },
      },
      select: { weekStart: true, weekEnd: true },
    });
    return weekOf(day, weekStartsOn, existing.map(weekFrom));
  }
}

const REASONS = {
  submitted: 'This week waits for approval. Recall it to change something',
  approved: 'This week has been approved, so it cannot be changed any more',
  rejected: 'This week was rejected. Recall it to change something',
} as const;

function assertDraft(sheet: LockedSheet, version: number): void {
  if (sheet.status !== 'draft') throw new ConflictException(REASONS[sheet.status]);
  if (sheet.version === version) return;
  throw new ConflictException('This week was changed somewhere else. Load it again first');
}

function assertDays(entries: TimeEntry[], week: Week, employment: DayRange, today: Day): void {
  for (const { day } of entries) {
    if (!contains(week, day)) {
      throw new BadRequestException(
        `${day} is not in the week from ${week.from} to ${addDays(week.to, -1)}`,
      );
    }
    if (day > today) throw new BadRequestException(`${day} is still to come`);
    if (!contains(employment, day)) {
      throw new BadRequestException(`You are not employed on ${day}`);
    }
  }
}

/** Such time is paid at a higher rate, so people cannot choose it for a normal day. */
function assertRestDays(entries: TimeEntry[], restDays: Day[]): void {
  const wrong = entries.find(({ day, kind }) => kind === 'rest_day' && !restDays.includes(day));
  if (wrong) throw new BadRequestException(`${wrong.day} is not a rest day in your company`);
}

const weekFrom = ({ weekStart, weekEnd }: Pick<Timesheet, 'weekStart' | 'weekEnd'>): Week => ({
  from: toDay(weekStart),
  to: toDay(weekEnd),
});

const stateOf = (row: Timesheet) => ({
  ...weekFrom(row),
  status: row.status,
  submittedAt: row.submittedAt?.toISOString() ?? null,
});

const toEntry = ({ day, minutes, kind, note }: Omit<TimeEntry, 'day'> & { day: Date }) => ({
  day: toDay(day),
  minutes,
  kind,
  note,
});
