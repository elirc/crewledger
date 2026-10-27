import type { Prisma } from '@crewledger/db';
import type { Colleague } from '../../platform/directory.service';

/** The people a request belongs to. */
export interface Parties {
  requestedBy: string;
  aboutEmployeeId: string | null;
}

/** Nobody decides on a request that they made or that is about them. See docs/permissions.md. */
export const isOwn = (request: Parties, person: Colleague): boolean =>
  person.userId === request.requestedBy ||
  (person.employeeId !== null && person.employeeId === request.aboutEmployeeId);

/** The same rule for a query: the requests that are not someone's own. */
export const notOwnedBy = ({
  userId,
  employeeId,
}: Colleague): Prisma.ApprovalRequestWhereInput => ({
  requestedBy: { not: userId },
  // Not every request is about somebody, and in SQL a missing value is not different from an ID.
  ...(employeeId !== null && {
    OR: [{ aboutEmployeeId: null }, { aboutEmployeeId: { not: employeeId } }],
  }),
});
