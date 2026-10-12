import { Injectable } from '@nestjs/common';
import type { Day } from '@crewledger/dates';
import { Prisma, type AssignedRole, type Db } from '@crewledger/db';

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
  lineAbove(db: Db, companyId: string, employeeId: string, day: Day): Promise<Superior[]> {
    return db.$queryRaw<Superior[]>`
      WITH RECURSIVE line AS (
        SELECT ${employeeId}::uuid AS id, 0 AS level, ARRAY[${employeeId}::uuid] AS seen
        UNION ALL
        SELECT m.manager_id, line.level + 1, line.seen || m.manager_id
        FROM line
        JOIN employees subject ON subject.company_id = ${companyId}::uuid AND subject.id = line.id
        CROSS JOIN LATERAL (${relevantDay(day)}) AS relevant
        JOIN manager_assignments m
          ON m.company_id = subject.company_id AND m.employee_id = subject.id
        WHERE m.superseded_at IS NULL AND m.effective_from <= relevant.day
          AND (m.effective_to IS NULL OR m.effective_to > relevant.day)
          AND m.manager_id <> ALL(line.seen)
      )
      SELECT u.id AS "userId", u.employee_id AS "employeeId", line.level
      FROM line
      JOIN users u ON u.company_id = ${companyId}::uuid AND u.employee_id = line.id
      JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE line.level > 0 AND ${usable(day)}
      ORDER BY line.level`;
  }

  /** The HR partners of an employee's department, or of one that it is part of. */
  hrPartnersOf(db: Db, companyId: string, employeeId: string, day: Day): Promise<Colleague[]> {
    return db.$queryRaw<Colleague[]>`
      WITH RECURSIVE above AS (
        SELECT d.id, d.parent_id
        FROM employees subject
        CROSS JOIN LATERAL (${relevantDay(day)}) AS relevant
        JOIN job_assignments j ON j.company_id = subject.company_id AND j.employee_id = subject.id
        JOIN departments d ON d.company_id = j.company_id AND d.id = j.department_id
        WHERE subject.company_id = ${companyId}::uuid AND subject.id = ${employeeId}::uuid
          AND j.superseded_at IS NULL AND j.effective_from <= relevant.day
          AND (j.effective_to IS NULL OR j.effective_to > relevant.day)
        UNION
        SELECT d.id, d.parent_id
        FROM above JOIN departments d ON d.id = above.parent_id
        WHERE d.company_id = ${companyId}::uuid
      )
      SELECT DISTINCT u.id AS "userId", u.employee_id AS "employeeId"
      FROM above
      JOIN hr_partner_departments h
        ON h.company_id = ${companyId}::uuid AND h.department_id = above.id
      JOIN users u ON u.company_id = h.company_id AND u.id = h.user_id
      JOIN user_roles r ON r.user_id = u.id AND r.role = 'hr_partner'
      LEFT JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE ${usable(day)}
      ORDER BY u.id`;
  }

  holdersOf(db: Db, companyId: string, role: AssignedRole, day: Day): Promise<Colleague[]> {
    return db.$queryRaw<Colleague[]>`
      SELECT u.id AS "userId", u.employee_id AS "employeeId"
      FROM user_roles r
      JOIN users u ON u.id = r.user_id
      LEFT JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE u.company_id = ${companyId}::uuid AND r.role = ${role}::assigned_role
        AND ${usable(day)}
      ORDER BY u.id`;
  }

  /** False once someone has left. Their session keeps working, for their own payslips. */
  async isUsable(db: Db, companyId: string, userId: string, day: Day): Promise<boolean> {
    const rows = await db.$queryRaw<unknown[]>`
      SELECT 1
      FROM users u
      LEFT JOIN employees e ON e.company_id = u.company_id AND e.id = u.employee_id
      WHERE u.company_id = ${companyId}::uuid AND u.id = ${userId}::uuid AND ${usable(day)}`;
    return rows.length > 0;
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
}

/** For a query that has `users` as `u` and their employee record, if any, as `e`. */
const usable = (day: Day) => Prisma.sql`
  (u.disabled_at IS NULL AND (u.employee_id IS NULL OR (
    e.start_date <= ${day}::date AND (e.end_date IS NULL OR e.end_date > ${day}::date))))`;

/** The day itself while `subject` is employed, and otherwise their first or their last day. */
const relevantDay = (day: Day) => Prisma.sql`
  SELECT GREATEST(LEAST(${day}::date, subject.end_date - 1), subject.start_date) AS day`;
