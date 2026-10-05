import { Injectable } from '@nestjs/common';
import type {
  EmployeeListQuery,
  EmployeePage,
  EmployeeSummary,
  EmploymentStatus,
} from '@crewledger/contracts';
import { toDate, toDay, type Day } from '@crewledger/dates';
import { Prisma, type Employee } from '@crewledger/db';
import { AccessService } from '../../platform/access.service';
import type { UserActor } from '../../platform/actor';
import { employedOn } from '../../platform/history';
import { PrismaService } from '../../platform/prisma.service';
import { AppError } from '../../platform/problem';
import { OrgService } from '../org';

interface Placement {
  employeeId: string;
  departmentId: string;
  positionId: string;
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

@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: AccessService,
    private readonly org: OrgService,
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
   * The job of today. Someone who has not started yet has their first one, and someone who
   * left has their last. AccessService uses the same rule for HR partners.
   */
  private placements(actor: UserActor, who: Prisma.Sql): Promise<Placement[]> {
    return this.prisma.client.$queryRaw<Placement[]>`
      SELECT e.id AS "employeeId", j.department_id AS "departmentId",
        j.position_id AS "positionId"
      FROM employees e
      CROSS JOIN LATERAL (
        SELECT GREATEST(LEAST(${actor.today}::date, e.end_date - 1), e.start_date) AS day
      ) AS relevant
      JOIN job_assignments j ON j.company_id = e.company_id AND j.employee_id = e.id
        AND j.superseded_at IS NULL AND j.effective_from <= relevant.day
        AND (j.effective_to IS NULL OR j.effective_to > relevant.day)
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
