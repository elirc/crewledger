import { Injectable } from '@nestjs/common';
import type {
  Absence,
  AbsenceQuery,
  CreateLeaveRequest,
  LeaveRequestDetails,
  LeaveRequestPage,
  LeaveRequestQuery,
} from '@crewledger/contracts';
import { addDays, toDate, toDay, type DayRange } from '@crewledger/dates';
import type { Db, LeaveRequest, Prisma } from '@crewledger/db';
import type { Permission } from '@crewledger/permissions';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { Clock } from '../../platform/clock';
import { Outbox } from '../../platform/events';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { ApprovalsService } from '../approvals';
import { CalendarService } from '../companies';
import { PeopleService } from '../people';
import { BalancesService } from './balances.service';
import type { Period } from './entitlement';
import { typeFields } from './leave-types.service';
import { total, WorkdaysService } from './workdays.service';

const withType = { type: { select: typeFields } } satisfies Prisma.LeaveRequestInclude;
type RequestWithType = Prisma.LeaveRequestGetPayload<{ include: typeof withType }>;

/**
 * What lets HR read a note. `leave.read` would show it to payroll and to every manager above, and
 * they need the days and not the reason.
 */
const NOTES: Permission = 'leave.adjust';

/** Requests that take up days and minutes. */
const OPEN: Prisma.LeaveRequestWhereInput = { status: { in: ['pending', 'approved'] } };

const periodOf = ({ firstDay, endDay }: Pick<LeaveRequest, 'firstDay' | 'endDay'>): Period => ({
  from: toDay(firstDay),
  to: toDay(endDay),
});

export const touching = ({ from, to }: DayRange): Prisma.LeaveRequestWhereInput => ({
  endDay: { gt: toDate(from) },
  firstDay: to === null ? undefined : { lt: toDate(to) },
});

/**
 * Asking for leave, and what comes of it. The entries of a request always add up to what it
 * costs now: minus its minutes while it is pending or approved, and nothing after that.
 */
@Injectable()
export class RequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly clock: Clock,
    private readonly outbox: Outbox,
    private readonly approvals: ApprovalsService,
    private readonly calendar: CalendarService,
    private readonly people: PeopleService,
    private readonly balances: BalancesService,
    private readonly workdays: WorkdaysService,
  ) {}

  async create(actor: UserActor, input: CreateLeaveRequest): Promise<LeaveRequestDetails> {
    const { companyId, employeeId } = actor;
    if (!employeeId) throw AppError.notFound('Your employee record');
    await this.access.assert(actor, 'leave.request', employeeId);
    const { typeId, note, ...days } = input;

    const id = await this.prisma.transaction(async (tx) => {
      const type = await tx.leaveType.findUnique({
        where: { companyId_id: { companyId, id: typeId } },
        select: { policy: { select: { allowsNegative: true } } },
      });
      if (!type) throw AppError.notFound('The leave type');
      const minutes = await this.cost(tx, companyId, employeeId, days);

      const others = await tx.leaveRequest.count({
        where: { AND: [{ companyId, employeeId }, OPEN, touching(days)] },
      });
      if (others > 0) {
        throw AppError.conflict(
          'leave_overlaps',
          'You have asked for leave on some of these days already',
        );
      }

      const balance = await this.balances.of(tx, { companyId, employeeId, typeId });
      if (balance < minutes && !type.policy?.allowsNegative) {
        throw AppError.conflict(
          'not_enough_leave',
          'You do not have enough leave of this type for all of these days',
        );
      }

      const request = await tx.leaveRequest.create({
        data: {
          companyId,
          employeeId,
          typeId,
          firstDay: toDate(days.from),
          endDay: toDate(days.to),
          minutes,
          note,
          createdAt: this.clock.now(),
        },
      });
      await this.enter(tx, request, 'hold', -minutes);
      const names = await this.people.names(companyId, [employeeId], tx);
      await this.approvals.start(tx, actor, {
        subjectType: 'leave_request',
        subjectId: request.id,
        aboutEmployeeId: employeeId,
        // Lists show this to anyone who has to decide something, so it does not say why.
        summary: `Time off for ${names.get(employeeId)}, ${days.from} to ${addDays(days.to, -1)}`,
        link: `/leave/requests/${request.id}`,
      });
      return request.id;
    });
    return this.read(actor, id);
  }

  /** For people with `leave.read`, and for an approver as long as it waits for them. */
  async read(actor: UserActor, id: string): Promise<LeaveRequestDetails> {
    const { companyId } = actor;
    const request = await this.prisma.client.leaveRequest.findUnique({
      where: { companyId_id: { companyId, id } },
      include: withType,
    });
    if (!request) throw notFound();
    const decides = await this.approvals.isWaitingFor(actor, 'leave_request', id);
    if (!decides && !(await this.access.can(actor, 'leave.read', request.employeeId))) {
      throw AppError.forbidden();
    }
    const [details] = await this.describe(actor, [request], decides);
    return details!;
  }

  /** The newest first. `team` is everyone else whose leave someone may see. */
  async list(
    actor: UserActor,
    { box, cursor, limit }: LeaveRequestQuery,
  ): Promise<LeaveRequestPage> {
    const { companyId, employeeId } = actor;
    // Nobody is in an empty list. A missing ID in a condition would let everybody in.
    const own = employeeId ? [employeeId] : [];
    const whose: Prisma.LeaveRequestWhereInput =
      box === 'mine'
        ? { employeeId: { in: own } }
        : {
            employeeId: { notIn: own },
            employee: await this.access.employeeFilter(actor, 'leave.read'),
          };
    const rows = await this.prisma.client.leaveRequest.findMany({
      where: { AND: [{ companyId, id: { lt: cursor } }, whose] },
      orderBy: { id: 'desc' },
      take: limit + 1,
      include: withType,
    });
    const page = rows.slice(0, limit);
    return {
      items: await this.describe(actor, page),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    };
  }

  /**
   * Who is away among the people someone works with directly. Everyone may know that, to plan
   * their own work, and not why.
   */
  async away(actor: UserActor, days: AbsenceQuery): Promise<Absence[]> {
    const { companyId, employeeId, today } = actor;
    if (!employeeId) return [];
    const team = await this.people.teamOf(companyId, employeeId, today);
    const rows = await this.prisma.client.leaveRequest.findMany({
      where: {
        AND: [{ companyId, employeeId: { in: team }, status: 'approved' }, touching(days)],
      },
      orderBy: [{ firstDay: 'asc' }, { id: 'asc' }],
      include: withType,
    });
    const types = await this.covered(actor, 'leave.read', rows);
    const notes = await this.covered(actor, NOTES, rows);
    const names = await this.people.names(
      companyId,
      rows.map((row) => row.employeeId),
    );
    return rows.map((row) => ({
      employee: { id: row.employeeId, name: names.get(row.employeeId)! },
      ...periodOf(row),
      ...(types.has(row.id) && { type: row.type }),
      ...(notes.has(row.id) && { note: row.note }),
    }));
  }

  /** Someone takes back their own request. Safe to repeat. */
  async cancel(actor: UserActor, id: string): Promise<LeaveRequestDetails> {
    const { companyId, today } = actor;
    await this.prisma.transaction(async (tx) => {
      const request = await this.lock(tx, companyId, id);
      if (!request) throw notFound();
      await this.access.assert(actor, 'leave.request', request.employeeId);
      const { status } = request;
      if (status === 'cancelled') return;
      if (status === 'rejected') {
        throw AppError.conflict('leave_was_rejected', 'This request was rejected already');
      }
      if (status === 'approved' && !startsAfter(request, today)) {
        throw AppError.conflict(
          'leave_has_started',
          'This leave has started, so ask HR to correct it',
        );
      }
      // Says so when someone decided a moment ago and we have not heard of it yet.
      if (status === 'pending') {
        await this.approvals.cancel(tx, companyId, 'leave_request', id);
      }
      await this.close(tx, request, 'cancelled');
      await this.enter(tx, request, 'release', request.minutes);
      if (status === 'approved') await this.announce(tx, request, 'leave.cancelled');
    });
    return this.read(actor, id);
  }

  /** What the approvers decided. A repeat finds the request closed and changes nothing. */
  async complete(companyId: string, id: string, outcome: 'approved' | 'rejected'): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      const request = await this.lock(tx, companyId, id);
      if (request?.status !== 'pending') return;
      const { minutes } = request;
      await this.close(tx, request, outcome);
      await this.enter(tx, request, 'release', minutes);
      if (outcome === 'rejected') return;
      await this.enter(tx, request, 'use', -minutes);
      await this.announce(tx, request, 'leave.approved');
    });
  }

  /**
   * Counts the requests on some days again, because the holidays, someone's hours or their last
   * day changed.
   * Leave that is over counts too, so that the ledger agrees with what payroll gets for those
   * days. A balance may end up below zero, because it is not the person who asks for more.
   *
   * Only leave that is taken gets corrected here. What someone earned stays as it was entered.
   */
  async recount(companyId: string, days: DayRange, employeeId?: string): Promise<void> {
    const requests = await this.prisma.client.leaveRequest.findMany({
      where: { AND: [{ companyId, employeeId }, OPEN, touching(days)] },
      orderBy: { id: 'asc' },
      select: { id: true },
    });
    for (const { id } of requests) {
      await this.prisma.transaction(async (tx) => {
        const request = await this.lock(tx, companyId, id);
        if (request?.status !== 'pending' && request?.status !== 'approved') return;
        // Read after the lock, so that of two changes at once the last one sees both.
        const period = periodOf(request);
        const workdays = await this.workdays.load(tx, companyId, [request.employeeId], period);
        const minutes = total(workdays.of(request.employeeId, period));
        const less = request.minutes - minutes;
        if (less === 0) return;
        await tx.leaveRequest.update({ where: { id }, data: { minutes } });
        const more = request.status === 'pending' ? 'hold' : 'use';
        await this.enter(tx, request, less > 0 ? 'release' : more, less);
      });
    }
  }

  /** The working time in some days. Refuses days that cannot be counted. */
  private async cost(tx: Db, companyId: string, employeeId: string, days: Period): Promise<number> {
    const [year] = await this.calendar.emptyYears(companyId, days.from, days.to, tx);
    if (year !== undefined) {
      throw AppError.conflict(
        'holidays_unknown',
        `The public holidays of ${year} are not in the calendar yet. Ask a company admin`,
      );
    }
    const workdays = await this.workdays.load(tx, companyId, [employeeId], days);
    const off = workdays.of(employeeId, days);
    if (off.length < workdays.in(days).length) {
      throw AppError.invalid('not_employed', 'You are not employed on all of these days');
    }
    if (off.length === 0) {
      throw AppError.invalid('no_working_days', 'You do not work on any of these days');
    }
    return total(off);
  }

  /** Whatever happens to a request that exists starts here, so it happens one after the other. */
  private async lock(tx: Db, companyId: string, id: string): Promise<LeaveRequest | null> {
    await tx.$queryRaw`
      SELECT 1 FROM leave_requests WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid
      FOR UPDATE`;
    return tx.leaveRequest.findUnique({ where: { companyId_id: { companyId, id } } });
  }

  private async close(
    tx: Db,
    { id }: LeaveRequest,
    status: 'approved' | 'rejected' | 'cancelled',
  ): Promise<void> {
    await tx.leaveRequest.update({
      where: { id },
      data: { status, statusChangedAt: this.clock.now() },
    });
  }

  /** After a recount a request can cost nothing at all, and then there is nothing to write. */
  private async enter(
    tx: Db,
    { id: requestId, companyId, employeeId, typeId }: LeaveRequest,
    kind: 'hold' | 'use' | 'release',
    minutes: number,
  ): Promise<void> {
    if (minutes === 0) return;
    await this.balances.enter(tx, { companyId, employeeId, typeId }, { requestId, kind, minutes });
  }

  private announce(
    tx: Db,
    request: LeaveRequest,
    event: 'leave.approved' | 'leave.cancelled',
  ): Promise<void> {
    const { id: requestId, companyId, employeeId } = request;
    return this.outbox.publish(tx, companyId, event, {
      requestId,
      employeeId,
      ...periodOf(request),
    });
  }

  /**
   * The minutes change when someone's last day or new hours are entered ahead of time. So they
   * are only for people who may know about that, and always left out for the others, because a
   * number that is missing now and then says as much.
   */
  private async describe(
    actor: UserActor,
    rows: RequestWithType[],
    decides = false,
  ): Promise<LeaveRequestDetails[]> {
    const costs = await this.covered(actor, 'employee.read_private', rows);
    const notes = await this.covered(actor, NOTES, rows);
    const names = await this.people.names(
      actor.companyId,
      rows.map(({ employeeId }) => employeeId),
    );
    return rows.map((row) => {
      const { status } = row;
      const own = row.employeeId === actor.employeeId;
      return {
        id: row.id,
        employee: { id: row.employeeId, name: names.get(row.employeeId)! },
        type: row.type,
        ...periodOf(row),
        ...(costs.has(row.id) && { minutes: row.minutes }),
        ...((own || decides || notes.has(row.id)) && { note: row.note }),
        status,
        requestedAt: row.createdAt.toISOString(),
        canCancel:
          own && (status === 'pending' || (status === 'approved' && startsAfter(row, actor.today))),
      };
    });
  }

  /** Which of these requests are about someone whom a permission covers. */
  private async covered(
    actor: UserActor,
    permission: Permission,
    rows: Pick<LeaveRequest, 'id'>[],
  ): Promise<Set<string>> {
    const found = await this.prisma.client.leaveRequest.findMany({
      where: {
        companyId: actor.companyId,
        id: { in: rows.map(({ id }) => id) },
        employee: await this.access.employeeFilter(actor, permission),
      },
      select: { id: true },
    });
    return new Set(found.map(({ id }) => id));
  }
}

const startsAfter = ({ firstDay }: Pick<LeaveRequest, 'firstDay'>, today: string) =>
  toDay(firstDay) > today;

const notFound = () => AppError.notFound('The leave request');
