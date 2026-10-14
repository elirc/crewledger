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
