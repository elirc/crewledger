import { Injectable } from '@nestjs/common';
import { toDate } from '@crewledger/dates';
import type { Prisma } from '@crewledger/db';
import { scopesFor, type Permission } from '@crewledger/permissions';
import type { SystemActor, UserActor } from './actor';
import { describingDay } from './history';
import { AppError } from './problem';
import { PrismaService } from './prisma.service';

/**
 * The one place that decides whose records someone may act on. See docs/permissions.md.
 * A list and its detail page must use the same permission, so that they cannot disagree.
 */
@Injectable()
export class AccessService {
  /** Answers are remembered per actor object, which lives as long as one request. */
  private readonly lines = new WeakMap<UserActor, Promise<string[]>>();
  private readonly departments = new WeakMap<UserActor, Promise<string[]>>();
  private readonly members = new WeakMap<UserActor, Promise<string[]>>();

  constructor(private readonly prisma: PrismaService) {}

  /** For things that are not about one employee, such as company settings. */
  assertCompany(actor: UserActor, permission: Permission): void {
    if (!this.coversCompany(actor, permission)) throw AppError.forbidden();
  }

  /** True when the permission is for everyone in the company, and not for some of them only. */
  coversCompany(actor: UserActor, permission: Permission): boolean {
    return scopesFor(actor.roles, permission).has('company');
  }

  /** For what a system administrator does to a company from outside it. See ADR 2. */
  assertPlatform(actor: SystemActor, permission: Permission): void {
    if (!scopesFor(actor.roles, permission).has('all')) throw AppError.forbidden();
  }

  /**
   * For things that belong to a department, such as its name. Null means the top of the
   * company, which an HR partner does not reach through any department.
   *
   * Load the department with the company's ID first. The `company` scope says yes to any ID,
   * also to one from another company.
   */
  async assertDepartment(
    actor: UserActor,
    permission: Permission,
    departmentId: string | null,
  ): Promise<void> {
    const covers = await this.departmentCheck(actor, permission);
    if (!covers(departmentId)) throw AppError.forbidden();
  }

  /** The same question for many departments, with one query for all of them. */
  async departmentCheck(
    actor: UserActor,
    permission: Permission,
  ): Promise<(departmentId: string | null) => boolean> {
    const scopes = scopesFor(actor.roles, permission);
    if (scopes.has('company')) return () => true;
    const covered = new Set(scopes.has('dept') ? await this.assignedDepartments(actor) : []);
    return (departmentId) => departmentId !== null && covered.has(departmentId);
  }

  /** True when the actor holds the permission for at least one person. */
  hasAny(actor: UserActor, permission: Permission): boolean {
    return scopesFor(actor.roles, permission).size > 0;
  }

  async can(actor: UserActor, permission: Permission, employeeId: string): Promise<boolean> {
    const count = await this.prisma.client.employee.count({
      where: { AND: [{ id: employeeId }, await this.employeeFilter(actor, permission)] },
    });
    return count === 1;
  }

  /** The ones of these employees that the permission covers. For a list, instead of `can`. */
  async covered(
    actor: UserActor,
    permission: Permission,
    employeeIds: string[],
  ): Promise<Set<string>> {
    const rows = await this.prisma.client.employee.findMany({
      where: { AND: [{ id: { in: employeeIds } }, await this.employeeFilter(actor, permission)] },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  }

  /** Someone in another company does not exist as far as the caller can tell. */
  async assert(actor: UserActor, permission: Permission, employeeId: string): Promise<void> {
    if (await this.can(actor, permission, employeeId)) return;
    const known = await this.prisma.client.employee.count({
      where: { companyId: actor.companyId, id: employeeId },
    });
    throw known === 1 ? AppError.forbidden() : AppError.notFound('The employee');
  }

  /**
   * The employees the permission covers, as a condition for a query. Always has the company.
   * Combine it with your own conditions as `AND: [filter, { ... }]`, do not spread it.
   */
  async employeeFilter(
    actor: UserActor,
    permission: Permission,
  ): Promise<Prisma.EmployeeWhereInput> {
    const { companyId } = actor;
    const scopes = scopesFor(actor.roles, permission);
    if (scopes.has('company')) {
      // What every employee may see of the others starts on someone's first day.
      const isPublic = scopesFor(['employee'], permission).has('company');
      return isPublic ? this.startedOrExpected(actor) : { companyId };
    }

    const any: Prisma.EmployeeWhereInput[] = [];
    if (scopes.has('self') && actor.employeeId) any.push({ id: actor.employeeId });
    if (scopes.has('line')) any.push({ id: { in: await this.reportingLine(actor) } });
    if (scopes.has('dept')) any.push({ id: { in: await this.departmentMembers(actor) } });
    // Prisma ignores an empty OR inside an AND, which would mean everybody.
    if (any.length === 0) any.push({ id: { in: [] } });
    return { companyId, AND: [{ OR: any }] };
  }

  /**
   * Everyone who has started, and those the actor has to know about before that: HR and payroll
   * their own people, and a manager the person who is going to report to them.
   */
  private async startedOrExpected(actor: UserActor): Promise<Prisma.EmployeeWhereInput> {
    const { companyId, employeeId, today } = actor;
    if (scopesFor(actor.roles, 'employee.read_private').has('company')) return { companyId };
    const any: Prisma.EmployeeWhereInput[] = [
      { startDate: { lte: toDate(today) } },
      await this.employeeFilter(actor, 'employee.read_private'),
      ...(employeeId
        ? [{ managers: { some: { managerId: employeeId, supersededAt: null } } }]
        : []),
    ];
    return { companyId, AND: [{ OR: any }] };
  }

  /** Everyone below the actor today, directly or through other managers. Not the actor. */
  reportingLine(actor: UserActor): Promise<string[]> {
    return remember(this.lines, actor, async () => {
      if (!actor.employeeId) return [];
      const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE line AS (
          SELECT ${actor.employeeId}::uuid AS id
          UNION
          SELECT m.employee_id
          FROM line JOIN manager_assignments m ON m.manager_id = line.id
          WHERE m.company_id = ${actor.companyId}::uuid AND m.superseded_at IS NULL
            AND m.effective_from <= ${actor.today}::date
            AND (m.effective_to IS NULL OR m.effective_to > ${actor.today}::date)
        )
        SELECT id FROM line WHERE id <> ${actor.employeeId}::uuid`;
      return rows.map((row) => row.id);
    });
  }

  /** The departments an HR partner looks after, and everything below them. */
  assignedDepartments(actor: UserActor): Promise<string[]> {
    return remember(this.departments, actor, async () => {
      const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
        WITH RECURSIVE tree AS (
          SELECT department_id AS id FROM hr_partner_departments
          WHERE company_id = ${actor.companyId}::uuid AND user_id = ${actor.userId}::uuid
          UNION
          SELECT d.id FROM tree JOIN departments d ON d.parent_id = tree.id
          WHERE d.company_id = ${actor.companyId}::uuid
        )
        SELECT id FROM tree`;
      return rows.map((row) => row.id);
    });
  }

  /**
   * The people an HR partner looks after, without themself. Someone who has not started
   * counts in their first department, and someone who left counts in their last.
   */
  private departmentMembers(actor: UserActor): Promise<string[]> {
    return remember(this.members, actor, async () => {
      const departments = await this.assignedDepartments(actor);
      if (departments.length === 0) return [];
      const rows = await this.prisma.client.$queryRaw<{ id: string }[]>`
        SELECT e.id
        FROM job_assignments j
        JOIN employees e ON e.company_id = j.company_id AND e.id = j.employee_id
        CROSS JOIN LATERAL (
          SELECT ${describingDay(actor.today)} AS day
        ) AS relevant
        WHERE j.company_id = ${actor.companyId}::uuid
          AND j.department_id = ANY(${departments}::uuid[])
          AND j.superseded_at IS NULL
          AND j.effective_from <= relevant.day
          AND (j.effective_to IS NULL OR j.effective_to > relevant.day)
          AND e.id IS DISTINCT FROM ${actor.employeeId ?? null}::uuid`;
      return rows.map((row) => row.id);
    });
  }
}

function remember<K extends object, V>(
  cache: WeakMap<K, Promise<V>>,
  key: K,
  load: () => Promise<V>,
): Promise<V> {
  const known = cache.get(key);
  if (known) return known;
  const fresh = load();
  cache.set(key, fresh);
  return fresh;
}
