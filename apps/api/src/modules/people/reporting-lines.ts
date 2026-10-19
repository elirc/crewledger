import { intersect, toDay, type DayRange } from '@crewledger/dates';
import type { Db } from '@crewledger/db';
import { AppError } from '../../platform/problem';
import type { Whose } from './dated-change';

/**
 * Lets one change to a company's reporting lines happen at a time. Two changes that are each
 * fine could form a circle together, and a line consists of rows about many people. Take this
 * before the lock on an employee.
 */
export async function lockReportingLines(tx: Db, companyId: string): Promise<void> {
  const name = `reporting-lines:${companyId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${name}::text, 0))`;
}

/**
 * Everything is decided for each of the days, because the people above a manager change as
 * well. Needs the lock on the reporting lines.
 *
 * A manager sees the pay of everyone below them. So nobody puts someone into their own line,
 * but they may give someone who is in it already another place there. `askedBy` is the employee
 * who makes the change. Leave it out when the change only brings back what was there.
 */
export async function assertCanReportTo(
  tx: Db,
  { companyId, employeeId }: Whose,
  managerId: string,
  days: DayRange,
  askedBy?: string,
): Promise<void> {
  const manager = await tx.employee.findUnique({
    where: { companyId_id: { companyId, id: managerId } },
    select: { startDate: true, endDate: true },
  });
  if (!manager) throw AppError.notFound('The manager');
  const employed = intersect(
    { from: toDay(manager.startDate), to: manager.endDate && toDay(manager.endDate) },
    days,
  );
  if (employed?.from !== days.from || employed.to !== days.to) {
    throw AppError.invalid(
      'manager_not_employed',
      'The manager is not employed on all of these days',
    );
  }

  // Two walks up: from the new manager, and from the person along the line they have now.
  const [found] = await tx.$queryRaw<{ circle: boolean; intoOwnLine: boolean }[]>`
    WITH RECURSIVE above AS (
      SELECT walk, id, daterange(${days.from}::date, ${days.to}::date) AS days
      FROM (VALUES ('new', ${managerId}::uuid), ('old', ${employeeId}::uuid)) AS first (walk, id)
      UNION
      SELECT above.walk, m.manager_id, above.days * daterange(m.effective_from, m.effective_to)
      FROM above JOIN manager_assignments m ON m.employee_id = above.id
      WHERE m.company_id = ${companyId}::uuid AND m.superseded_at IS NULL
        AND daterange(m.effective_from, m.effective_to) && above.days
        AND (above.walk = 'old' OR above.id <> ${employeeId}::uuid)
    ), below_actor AS (
      SELECT coalesce(range_agg(days) FILTER (WHERE walk = 'new'), '{}') AS new_days,
        coalesce(range_agg(days) FILTER (WHERE walk = 'old'), '{}') AS old_days
      FROM above WHERE id = ${askedBy ?? null}::uuid
    )
    SELECT
      EXISTS (SELECT 1 FROM above WHERE walk = 'new' AND id = ${employeeId}::uuid) AS circle,
      NOT isempty(new_days - old_days) AS "intoOwnLine"
    FROM below_actor`;
  if (found!.circle) {
    throw AppError.conflict(
      'reporting_cycle',
      'The new manager reports to this person on at least one of these days',
    );
  }
  if (found!.intoOwnLine) {
    throw new AppError(
      403,
      'own_reporting_line',
      'Someone else has to put a person into your own reporting line',
    );
  }
}
