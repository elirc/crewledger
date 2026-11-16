import { Injectable } from '@nestjs/common';
import { toDate, type Day } from '@crewledger/dates';
import type { AssignedRole, Db, Prisma } from '@crewledger/db';
import { describingDay, employedOn } from './history';

/** Someone who can sign in. `employeeId` is null for an account without an employee record. */
export interface Colleague {
  userId: string;
  employeeId: string | null;
}

/** Someone above an employee. Their own manager is at level 1. */
export interface Superior extends Colleague {
  level: number;
}

/**
 * Finds the people around an employee, for code that may not depend on Employee records or
 * Identity. It only reads. See docs/domain-map.md.
 *
 * It answers with accounts that can be used on the given day: open, and not of someone who
 * has left or has yet to start.
 */
@Injectable()
export class DirectoryService {
  /**
   * The people above an employee, nearest first. A manager without a usable account is left
   * out, and the ones above keep their level. Anyone who has not started or has left counts
   * with their first or their last manager, so the line does not break off at them.
   */
  async lineAbove(db: Db, companyId: string, employeeId: string, day: Day): Promise<Superior[]> {
    const line = await db.$queryRaw<{ id: string; level: number }[]>`
      WITH RECURSIVE line AS (
        SELECT ${employeeId}::uuid AS id, 0 AS level, ARRAY[${employeeId}::uuid] AS seen
        UNION ALL
        SELECT m.manager_id, line.level + 1, line.seen || m.manager_id
        FROM line
        JOIN employees e ON e.company_id = ${companyId}::uuid AND e.id = line.id
        CROSS JOIN LATERAL (SELECT ${describingDay(day)} AS day) AS relevant
        JOIN manager_assignments m ON m.company_id = e.company_id AND m.employee_id = e.id
        WHERE m.superseded_at IS NULL AND m.effective_from <= relevant.day
          AND (m.effective_to IS NULL OR m.effective_to > relevant.day)
          AND m.manager_id <> ALL(line.seen)
      )
      SELECT id, level FROM line WHERE level > 0 ORDER BY level`;
    const accounts = await this.usable(db, companyId, day, {
      employeeId: { in: line.map(({ id }) => id) },
    });
    return line.flatMap(({ id, level }) => {
      const account = accounts.find((one) => one.employeeId === id);
      return account ? { ...account, level } : [];
    });
  }

  /** The HR partners of an employee's department, or of one that it is part of. */
  async hrPartnersOf(
    db: Db,
    companyId: string,
    employeeId: string,
    day: Day,
  ): Promise<Colleague[]> {
    const departments = await db.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE above AS (
        SELECT d.id, d.parent_id
        FROM employees e
        CROSS JOIN LATERAL (SELECT ${describingDay(day)} AS day) AS relevant
        JOIN job_assignments j ON j.company_id = e.company_id AND j.employee_id = e.id
        JOIN departments d ON d.company_id = j.company_id AND d.id = j.department_id
        WHERE e.company_id = ${companyId}::uuid AND e.id = ${employeeId}::uuid
          AND j.superseded_at IS NULL AND j.effective_from <= relevant.day
          AND (j.effective_to IS NULL OR j.effective_to > relevant.day)
        UNION
        SELECT d.id, d.parent_id
        FROM above JOIN departments d ON d.id = above.parent_id
        WHERE d.company_id = ${companyId}::uuid
      )
      SELECT id FROM above`;
    return this.usable(db, companyId, day, {
      roles: { some: { role: 'hr_partner' } },
      hrDepartments: { some: { departmentId: { in: departments.map(({ id }) => id) } } },
    });
  }

  holdersOf(db: Db, companyId: string, role: AssignedRole, day: Day): Promise<Colleague[]> {
    return this.usable(db, companyId, day, { roles: { some: { role } } });
  }

  async accountOf(
    db: Db,
    companyId: string,
    employeeId: string,
    day: Day,
  ): Promise<Colleague | null> {
    return (await this.usable(db, companyId, day, { employeeId }))[0] ?? null;
  }

  /**
   * The accounts in every company that are still open although the person has left. Each company
   * has its own current day.
   */
  openAccountsOfLeavers(db: Db, now: Date): Promise<{ companyId: string; employeeId: string }[]> {
    return db.$queryRaw`
      SELECT u.company_id AS "companyId", u.employee_id AS "employeeId"
      FROM users u
      JOIN companies c ON c.id = u.company_id
      JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE u.disabled_at IS NULL
        AND e.end_date <= (${now}::timestamptz AT TIME ZONE c.time_zone)::date`;
  }

  /** Whether someone has left. Nobody can change that until the transaction is over. */
  async hasLeft(tx: Db, companyId: string, employeeId: string, now: Date): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT e.id
      FROM employees e JOIN companies c ON c.id = e.company_id
      WHERE e.company_id = ${companyId}::uuid AND e.id = ${employeeId}::uuid
        AND e.end_date <= (${now}::timestamptz AT TIME ZONE c.time_zone)::date
      FOR SHARE OF e`;
    return rows.length === 1;
  }

  /** False once someone has left. Their session keeps working until the account is closed. */
  async isUsable(db: Db, companyId: string, userId: string, day: Day): Promise<boolean> {
    return (await this.usableAmong(db, companyId, [userId], day)).has(userId);
  }

  async usableAmong(db: Db, companyId: string, userIds: string[], day: Day): Promise<Set<string>> {
    const people = await this.usable(db, companyId, day, { id: { in: userIds } });
    return new Set(people.map(({ userId }) => userId));
  }

  /**
   * The account of an employee, whatever its state, or null when they have none. For telling
   * someone about their own things, also before their first day.
   */
  async ownAccountOf(db: Db, companyId: string, employeeId: string): Promise<string | null> {
    const row = await db.user.findUnique({
      where: { companyId_employeeId: { companyId, employeeId } },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  /**
   * The email addresses of the accounts that can still be used, by account ID. Unlike the others
   * here, this includes people who have yet to start, because their account works from the
   * beginning. It leaves out everyone in a company that is suspended.
   */
  async addressesOf(
    db: Db,
    companyId: string,
    userIds: string[],
    day: Day,
  ): Promise<Map<string, string>> {
    const hasNotLeft: Prisma.EmployeeWhereInput = {
      OR: [{ endDate: null }, { endDate: { gt: toDate(day) } }],
    };
    const rows = await db.user.findMany({
      where: {
        companyId,
        id: { in: userIds },
        disabledAt: null,
        company: { status: 'active' },
        OR: [{ employeeId: null }, { employee: hasNotLeft }],
      },
      select: { id: true, email: true },
    });
    return new Map(rows.map(({ id, email }) => [id, email]));
  }

  /** Accounts by ID with their names, whether or not they can still be used. */
  async accounts(
    db: Db,
    companyId: string,
    userIds: Iterable<string>,
  ): Promise<Map<string, Colleague & { name: string }>> {
    const rows = await db.user.findMany({
      where: { companyId, id: { in: [...new Set(userIds)] } },
      select: { id: true, employeeId: true, displayName: true },
    });
    return new Map(
      rows.map(({ id, employeeId, displayName }) => [
        id,
        { userId: id, employeeId, name: displayName },
      ]),
    );
  }

  private async usable(
    db: Db,
    companyId: string,
    day: Day,
    where: Prisma.UserWhereInput,
  ): Promise<Colleague[]> {
    const rows = await db.user.findMany({
      where: {
        companyId,
        disabledAt: null,
        AND: [{ OR: [{ employeeId: null }, { employee: employedOn(day) }] }, where],
      },
      select: { id: true, employeeId: true },
      orderBy: { id: 'asc' },
    });
    return rows.map(({ id, employeeId }) => ({ userId: id, employeeId }));
  }
}
