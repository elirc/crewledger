import { Injectable } from '@nestjs/common';
import type {
  ContactDetails,
  EmployeeListQuery,
  EmployeePage,
  EmployeePrivate,
  EmployeeProfile,
  EmployeeSummary,
  EmploymentStatus,
} from '@crewledger/contracts';
import { intersect, toDate, toDay, type Day, type DayRange } from '@crewledger/dates';
import { Prisma, type Db, type Employee } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { describingDay, employedOn, inForceOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { AuditService } from '../audit';
import { OrgService } from '../org';
import { daysOf, lockEmployment, type JobFact } from './dated-change';
import { lastFour } from './masking';

interface Placement {
  employeeId: string;
  departmentId: string;
  positionId: string;
  managerId: string | null;
}

/** Days on which someone has the same hours. */
export interface JobHours extends DayRange {
  employeeId: string;
  weeklyMinutes: number;
}

const summaryFields = {
  id: true,
  number: true,
  firstName: true,
  lastName: true,
  workEmail: true,
  startDate: true,
  endDate: true,
} as const;

const contactFields = ['phone', 'personalEmail', 'address'] as const;

@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly org: OrgService,
    private readonly audit: AuditService,
  ) {}

  async directory(actor: UserActor, query: EmployeeListQuery): Promise<EmployeePage> {
    const { companyId, today } = actor;
    const where = [
      await this.access.employeeFilter(actor, 'employee.read'),
      ...(query.q ?? '').split(/\s+/).filter(Boolean).map(matching),
    ];
    if (query.status) where.push(withStatus(query.status, today));
    if (query.departmentId) {
      const departments = await this.org.departmentAndBelow(companyId, query.departmentId);
      const inside = await this.placements(
        actor,
        Prisma.sql`j.department_id = ANY(${departments}::uuid[])`,
      );
      where.push({ id: { in: inside.map((row) => row.employeeId) } });
    }
    if (query.cursor) where.push(await this.after(companyId, query.cursor));

    const rows = await this.prisma.client.employee.findMany({
      where: { AND: where },
      orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      select: summaryFields,
    });
    const page = rows.slice(0, query.limit);
    const ids = page.map((person) => person.id);
    const placements = await this.placements(actor, Prisma.sql`e.id = ANY(${ids}::uuid[])`);
    return {
      items: await this.summaries(actor, page, placements),
      nextCursor: rows.length > page.length ? page.at(-1)!.id : null,
    };
  }

  async profile(actor: UserActor, id: string): Promise<EmployeeProfile> {
    await this.access.assert(actor, 'employee.read', id);
    const { companyId } = actor;
    const employee = await this.prisma.client.employee.findUniqueOrThrow({
      where: { companyId_id: { companyId, id } },
    });
    const placements = await this.placements(actor, Prisma.sql`e.id = ${id}::uuid`);
    const [summary] = await this.summaries(actor, [employee], placements);
    const managerId = placements[0]?.managerId;
    const manager = managerId
      ? await this.prisma.client.employee.findUnique({
          where: { companyId_id: { companyId, id: managerId } },
          select: { id: true, firstName: true, lastName: true },
        })
      : null;
    const isSelf = id === actor.employeeId;
    const [privately, wholeNationalId, canUpdateContact, seesReason] = await Promise.all([
      this.access.can(actor, 'employee.read_private', id),
      this.access.can(actor, 'employee.read_national_id', id),
      this.access.can(actor, isSelf ? 'contact_details.update' : 'employee.update', id),
      this.access.can(actor, 'employee.terminate', id),
    ]);
    return {
      ...summary!,
      startDate: toDay(employee.startDate),
      manager: manager && { id: manager.id, name: `${manager.firstName} ${manager.lastName}` },
      ...(privately && {
        private: {
          ...privatePart(employee, wholeNationalId),
          ...(seesReason && !isSelf && { endReason: employee.endReason }),
        },
      }),
      isSelf,
      canUpdateContact,
    };
  }

  async updateContact(
    actor: UserActor,
    id: string,
    contact: ContactDetails,
  ): Promise<EmployeeProfile> {
    await this.access.assert(actor, 'employee.update', id);
    return this.saveContact(actor, id, contact);
  }

  async updateOwnContact(actor: UserActor, contact: ContactDetails): Promise<EmployeeProfile> {
    if (!actor.employeeId) throw AppError.notFound('Your employee record');
    await this.access.assert(actor, 'contact_details.update', actor.employeeId);
    return this.saveContact(actor, actor.employeeId, contact);
  }

  /** The audit log gets the names of the fields only, because company admins read it. */
  private async saveContact(actor: UserActor, id: string, contact: ContactDetails) {
    const { companyId } = actor;
    const { phone, personalEmail, address } = contact;
    const where = { companyId_id: { companyId, id } };
    await this.prisma.transaction(async (tx) => {
      // The person and HR may save at once, and each entry has to say what that change did.
      await tx.$queryRaw`
        SELECT 1 FROM employees
        WHERE company_id = ${companyId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
      const before = await tx.employee.findUniqueOrThrow({
        where,
        select: { id: true, phone: true, personalEmail: true, address: true },
      });
      const fields = contactFields.filter(
        (field) => contact[field] !== undefined && contact[field] !== before[field],
      );
      if (fields.length === 0) return;
      await tx.employee.update({ where, data: { phone, personalEmail, address } });
      const target = { type: 'employee', id: before.id, companyId };
      await this.audit.record(tx, actor, 'employee.contact_updated', target, { fields });
    });
    return this.profile(actor, id);
  }

  /**
   * The days someone is employed. Nobody else can change them, or the job, until the transaction
   * is over. Does not check who is asking.
   */
  lockEmployment(tx: Db, companyId: string, employeeId: string): Promise<DayRange> {
    return lockEmployment(tx, { companyId, employeeId });
  }

  /** Someone's job on a day, or null when they were not employed. Does not check who is asking. */
  async jobOn(companyId: string, employeeId: string, day: Day): Promise<JobFact | null> {
    return this.prisma.client.jobAssignment.findFirst({
      where: {
        companyId,
        employeeId,
        supersededAt: null,
        effectiveFrom: { lte: toDate(day) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(day) } }],
        employee: employedOn(day),
      },
      orderBy: { effectiveFrom: 'asc' },
      select: { departmentId: true, positionId: true, employmentType: true, weeklyMinutes: true },
    });
  }

  /**
   * The hours of people on the days in [from, to), oldest first. Days that are missing are days
   * without a job. Does not check who is asking.
   */
  async hoursBetween(
    companyId: string,
    employeeIds: string[],
    from: Day,
    to: Day,
    db: Db = this.prisma.client,
  ): Promise<JobHours[]> {
    const rows = await db.jobAssignment.findMany({
      where: {
        companyId,
        employeeId: { in: employeeIds },
        supersededAt: null,
        effectiveFrom: { lt: toDate(to) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: toDate(from) } }],
      },
      orderBy: { effectiveFrom: 'asc' },
      select: {
        employeeId: true,
        weeklyMinutes: true,
        effectiveFrom: true,
        effectiveTo: true,
        employee: { select: { startDate: true, endDate: true } },
      },
    });
    return rows.flatMap(({ employee: { startDate, endDate }, ...job }) => {
      const employment = { from: toDay(startDate), to: endDate && toDay(endDate) };
      const employed = intersect(daysOf(job), employment);
      const days = employed && intersect(employed, { from, to });
      const { employeeId, weeklyMinutes } = job;
      return days ? [{ employeeId, weeklyMinutes, ...days }] : [];
    });
  }

  /**
   * The people someone works with directly on a day: their manager, everyone else who reports
   * to that manager, and everyone who reports to them.
   */
  async teamOf(companyId: string, employeeId: string, day: Day): Promise<string[]> {
    const db = this.prisma.client;
    const own = await db.managerAssignment.findFirst({
      where: { companyId, employeeId, ...inForceOn(day) },
      select: { managerId: true },
    });
    const managers = own ? [own.managerId] : [];
    const reports = await db.managerAssignment.findMany({
      where: {
        companyId,
        managerId: { in: [employeeId, ...managers] },
        employee: employedOn(day),
        ...inForceOn(day),
      },
      select: { employeeId: true },
    });
    const team = new Set([...managers, ...reports.map((row) => row.employeeId)]);
    team.delete(employeeId);
    return [...team];
  }

  /** The days on which someone works here. Does not check who is asking. */
  async employment(
    companyId: string,
    employeeId: string,
    db: Db = this.prisma.client,
  ): Promise<DayRange> {
    const employment = (await this.employments(companyId, [employeeId], db)).get(employeeId);
    if (!employment) throw AppError.notFound('The employee');
    return employment;
  }

  /** The same for several people. Someone from another company is not in it. */
  async employments(
    companyId: string,
    employeeIds: string[],
    db: Db = this.prisma.client,
  ): Promise<Map<string, DayRange>> {
    const rows = await db.employee.findMany({
      where: { companyId, id: { in: employeeIds } },
      select: { id: true, startDate: true, endDate: true },
    });
    return new Map(
      rows.map(({ id, startDate, endDate }) => [
        id,
        { from: toDay(startDate), to: endDate && toDay(endDate) },
      ]),
    );
  }

  /** For other modules that show who something is about. Everyone may know these. */
  async names(
    companyId: string,
    employeeIds: string[],
    db: Db = this.prisma.client,
  ): Promise<Map<string, string>> {
    const rows = await db.employee.findMany({
      where: { companyId, id: { in: [...new Set(employeeIds)] } },
      select: { id: true, firstName: true, lastName: true },
    });
    return new Map(rows.map(({ id, firstName, lastName }) => [id, `${firstName} ${lastName}`]));
  }

  /** The rows after the last one of the previous page, in the order of the list. */
  private async after(companyId: string, id: string): Promise<Prisma.EmployeeWhereInput> {
    const last = await this.prisma.client.employee.findUnique({
      where: { companyId_id: { companyId, id } },
      select: { lastName: true, firstName: true },
    });
    if (!last) throw AppError.invalid('invalid_cursor', 'This page does not exist any more');
    const { lastName, firstName } = last;
    return {
      OR: [
        { lastName: { gt: lastName } },
        { lastName, firstName: { gt: firstName } },
        { lastName, firstName, id: { gt: id } },
      ],
    };
  }

  private async summaries(
    actor: UserActor,
    people: Pick<Employee, keyof typeof summaryFields>[],
    placements: Placement[],
  ): Promise<EmployeeSummary[]> {
    const byEmployee = new Map(placements.map((row) => [row.employeeId, row]));
    const labels = await this.org.labels(actor.companyId, {
      departmentIds: placements.map((row) => row.departmentId),
      positionIds: placements.map((row) => row.positionId),
    });
    return people.map((person) => {
      const placement = byEmployee.get(person.id);
      return {
        id: person.id,
        number: person.number,
        firstName: person.firstName,
        lastName: person.lastName,
        workEmail: person.workEmail,
        status: statusOf(person, actor.today),
        positionTitle: (placement && labels.get(placement.positionId)) ?? null,
        departmentName: (placement && labels.get(placement.departmentId)) ?? null,
      };
    });
  }

  /**
   * The job and the manager of today. Someone who has not started yet has their first ones,
   * and someone who left has their last.
   */
  private placements(actor: UserActor, who: Prisma.Sql): Promise<Placement[]> {
    return this.prisma.client.$queryRaw<Placement[]>`
      SELECT e.id AS "employeeId", j.department_id AS "departmentId",
        j.position_id AS "positionId", m.manager_id AS "managerId"
      FROM employees e
      CROSS JOIN LATERAL (
        SELECT ${describingDay(actor.today)} AS day
      ) AS relevant
      JOIN job_assignments j ON j.company_id = e.company_id AND j.employee_id = e.id
        AND j.superseded_at IS NULL AND j.effective_from <= relevant.day
        AND (j.effective_to IS NULL OR j.effective_to > relevant.day)
      LEFT JOIN manager_assignments m ON m.company_id = e.company_id AND m.employee_id = e.id
        AND m.superseded_at IS NULL AND m.effective_from <= relevant.day
        AND (m.effective_to IS NULL OR m.effective_to > relevant.day)
      WHERE e.company_id = ${actor.companyId}::uuid AND ${who}`;
  }
}

/** One word of a search. Never looks at private fields, because the answer would give them away. */
function matching(word: string): Prisma.EmployeeWhereInput {
  // Prisma passes % and _ on to LIKE, where they would match anything.
  const contains = word.replace(/[\\%_]/g, '\\$&');
  const like = { contains, mode: 'insensitive' as const };
  return {
    OR: [{ firstName: like }, { lastName: like }, { number: like }, { workEmail: like }],
  };
}

function withStatus(status: EmploymentStatus, today: Day): Prisma.EmployeeWhereInput {
  if (status === 'active') return employedOn(today);
  if (status === 'starting') return { startDate: { gt: toDate(today) } };
  return { endDate: { lte: toDate(today) } };
}

function statusOf(person: Pick<Employee, 'startDate' | 'endDate'>, today: Day): EmploymentStatus {
  if (person.endDate && toDay(person.endDate) <= today) return 'left';
  return toDay(person.startDate) > today ? 'starting' : 'active';
}

function privatePart(employee: Employee, wholeNationalId: boolean): EmployeePrivate {
  const { phone, personalEmail, address, birthDate, nationalId, endDate } = employee;
  return {
    phone,
    personalEmail,
    address,
    birthDate: birthDate && toDay(birthDate),
    nationalId: nationalId && !wholeNationalId ? lastFour(nationalId) : nationalId,
    endDate: endDate && toDay(endDate),
  };
}
